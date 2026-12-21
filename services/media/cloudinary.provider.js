import crypto from 'node:crypto'
import ENVIRONMENT from '../../config/environment.config.js'
import ServerError from '../../utils/error.util.js'
import { MediaProvider, getMediaLimits } from './mediaProvider.interface.js'

let customCloudinaryFetch = null

export function setCloudinaryFetchForTests(fetchImpl) {
    customCloudinaryFetch = fetchImpl
}

/**
 * Genera la firma SHA-1 oficial de Cloudinary ordenando alfabeticamente
 * los parametros firmables y concatenando el API_SECRET al final.
 */
export function generateCloudinarySignature(params, apiSecret) {
    const sorted = Object.keys(params)
        .filter((k) => params[k] !== undefined && params[k] !== null && params[k] !== '')
        .sort()
        .map((k) => `${k}=${params[k]}`)
        .join('&')

    return crypto.createHash('sha1').update(`${sorted}${apiSecret}`).digest('hex')
}

export class CloudinaryProvider extends MediaProvider {
    constructor() {
        super('cloudinary')
    }

    getCredentials() {
        const cloudName = (process.env.CLOUDINARY_CLOUD_NAME || ENVIRONMENT.CLOUDINARY_CLOUD_NAME || '').trim()
        const apiKey = (process.env.CLOUDINARY_API_KEY || ENVIRONMENT.CLOUDINARY_API_KEY || '').trim()
        const apiSecret = (process.env.CLOUDINARY_API_SECRET || ENVIRONMENT.CLOUDINARY_API_SECRET || '').trim()
        return { cloudName, apiKey, apiSecret }
    }

    isConfigured() {
        const { cloudName, apiKey, apiSecret } = this.getCredentials()
        return Boolean(cloudName && apiKey && apiSecret)
    }

    buildBasicAuthHeader(apiKey, apiSecret) {
        return `Basic ${Buffer.from(`${apiKey}:${apiSecret}`).toString('base64')}`
    }

    async createUploadAuthorization({ upload_id, user_id, max_size_bytes, expires_at, trim_start, trim_end, mute }) {
        if (!this.isConfigured()) {
            throw new ServerError('Cloudinary no esta configurado en el servidor', 503)
        }

        const { cloudName, apiKey, apiSecret } = this.getCredentials()
        const limits = getMediaLimits()
        const timestamp = Math.floor(Date.now() / 1000)
        const folder = 'loop/videos'
        const public_id = `vid_${upload_id}`
        const context = `loop_upload_id=${upload_id}|loop_user_id=${String(user_id)}`

        const transformParts = []
        const startNum = Number(trim_start)
        const endNum = Number(trim_end)
        if (Number.isFinite(startNum) && startNum > 0) {
            transformParts.push(`so_${Number(startNum.toFixed(2))}`)
        }
        if (Number.isFinite(endNum) && endNum > 0 && (!Number.isFinite(startNum) || endNum > startNum)) {
            transformParts.push(`eo_${Number(endNum.toFixed(2))}`)
        }
        if (mute === true) {
            transformParts.push('ac_none')
        }
        const transformation = transformParts.length > 0 ? transformParts.join(',') : ''

        const signableParams = {
            context,
            folder,
            public_id,
            timestamp
        }
        if (transformation) {
            signableParams.transformation = transformation
        }

        const signature = generateCloudinarySignature(signableParams, apiSecret)
        const fullPublicId = `${folder}/${public_id}`

        return {
            provider: this.name,
            upload_method: 'cloudinary_signed_upload',
            upload_url: `https://api.cloudinary.com/v1_1/${cloudName}/video/upload`,
            cloud_name: cloudName,
            api_key: apiKey,
            timestamp,
            signature,
            folder,
            public_id,
            context,
            ...(transformation ? { transformation } : {}),
            resource_type: 'video',
            provider_asset_id: fullPublicId,
            max_size_bytes,
            max_duration_seconds: limits.videoMaxDurationSeconds,
            expires_at: expires_at.toISOString()
        }
    }

    async verifyUploadedAsset(intent, confirmationPayload = {}) {
        if (!this.isConfigured()) {
            throw new ServerError('Cloudinary no esta configurado en el servidor', 503)
        }

        const publicId = intent.provider_asset_id
        if (!publicId) {
            throw new ServerError('La intencion de video no tiene public_id de Cloudinary', 400)
        }

        const { cloudName, apiKey, apiSecret } = this.getCredentials()
        const limits = getMediaLimits()
        const fetchFn = customCloudinaryFetch || globalThis.fetch
        const encodedPublicId = publicId.split('/').map(encodeURIComponent).join('/')
        const endpoint = `https://api.cloudinary.com/v1_1/${cloudName}/resources/video/upload/${encodedPublicId}`

        let response
        try {
            response = await fetchFn(endpoint, {
                method: 'GET',
                headers: {
                    Authorization: this.buildBasicAuthHeader(apiKey, apiSecret)
                },
                signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout
                    ? AbortSignal.timeout(8000)
                    : undefined
            })
        } catch (error) {
            throw new ServerError(`Error conectando con Cloudinary: ${error?.message || 'error de red'}`, 502)
        }

        if (response.status === 404) {
            throw new ServerError('El video no fue encontrado en Cloudinary', 400)
        }

        const resource = await response.json().catch(() => null)
        if (!response.ok || !resource || !resource.secure_url) {
            throw new ServerError('Cloudinary rechazo la verificacion del recurso', 502)
        }

        const expectedPrefix = `https://res.cloudinary.com/${cloudName}/`
        if (!String(resource.secure_url).startsWith(expectedPrefix)) {
            throw new ServerError('El recurso no pertenece al entorno Cloudinary configurado para LOOP', 400)
        }

        if (resource.resource_type !== 'video') {
            throw new ServerError('El recurso confirmado en Cloudinary no es un video valido', 400)
        }

        const actualBytes = Number(resource.bytes || 0)
        if (actualBytes > intent.max_size_bytes) {
            await this.deleteAsset(resource.public_id || publicId).catch(() => {})
            throw new ServerError('El video subido supera el tamano maximo autorizado y fue eliminado', 400)
        }

        const duration = typeof resource.duration === 'number' ? resource.duration : null
        if (duration !== null && duration > limits.videoMaxDurationSeconds) {
            await this.deleteAsset(resource.public_id || publicId).catch(() => {})
            throw new ServerError(`El video supera la duracion maxima permitida (${limits.videoMaxDurationSeconds}s) y fue eliminado`, 400)
        }

        const width = typeof resource.width === 'number' ? resource.width : null
        const height = typeof resource.height === 'number' ? resource.height : null
        const aspect_ratio = width && height ? Number((width / height).toFixed(4)) : null

        const rawPosterTime = Number(confirmationPayload?.poster_time)
        const maxPosterTime = duration !== null && duration > 0 ? Math.max(0, duration - 0.1) : Infinity
        const posterOffset = Number.isFinite(rawPosterTime) && rawPosterTime > 0
            ? Number(Math.min(rawPosterTime, maxPosterTime).toFixed(1))
            : 0
        const poster_url = `https://res.cloudinary.com/${cloudName}/video/upload/so_${posterOffset}/${encodedPublicId}.jpg`
        const playback_hls_url = `https://res.cloudinary.com/${cloudName}/video/upload/sp_auto/${encodedPublicId}.m3u8`

        return {
            estado: resource.status === 'pending' ? 'processing' : 'ready',
            url: resource.secure_url,
            poster_url,
            playback_hls_url,
            width,
            height,
            aspect_ratio,
            duration,
            size_bytes: actualBytes || intent.declared_size_bytes,
            provider_asset_id: resource.public_id || publicId,
            asset_id: resource.asset_id || '',
            format: resource.format || ''
        }
    }

    async deleteAsset(publicId) {
        if (!this.isConfigured() || !publicId) return
        const { cloudName, apiKey, apiSecret } = this.getCredentials()
        const fetchFn = customCloudinaryFetch || globalThis.fetch
        const params = new URLSearchParams()
        params.append('public_ids[]', publicId)

        const response = await fetchFn(`https://api.cloudinary.com/v1_1/${cloudName}/resources/video/upload?${params.toString()}`, {
            method: 'DELETE',
            headers: {
                Authorization: this.buildBasicAuthHeader(apiKey, apiSecret)
            },
            signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout
                ? AbortSignal.timeout(8000)
                : undefined
        })

        // 404 significa que el archivo nunca se subio o ya fue eliminado: seguro continuar
        if (!response.ok && response.status !== 404) {
            throw new ServerError(`Cloudinary rechazo la eliminacion del recurso (${response.status})`, 502)
        }
    }
}

const cloudinary_provider = new CloudinaryProvider()
export default cloudinary_provider
