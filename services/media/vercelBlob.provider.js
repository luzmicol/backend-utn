import { del } from '@vercel/blob'
import ENVIRONMENT from '../../config/environment.config.js'
import ServerError from '../../utils/error.util.js'
import { MediaProvider } from './mediaProvider.interface.js'

const TRUSTED_BLOB_HOST_REGEX = /^https:\/\/[a-z0-9-]+\.(public\.)?blob\.vercel-storage\.com\//i

let customHeadFetch = null

export function setVercelBlobFetchForTests(fetchImpl) {
    customHeadFetch = fetchImpl
}

export class VercelBlobProvider extends MediaProvider {
    constructor() {
        super('vercel_blob')
    }

    getToken() {
        return (process.env.BLOB_READ_WRITE_TOKEN || ENVIRONMENT.BLOB_READ_WRITE_TOKEN || '').trim()
    }

    isConfigured() {
        return Boolean(this.getToken())
    }

    async createUploadAuthorization({ upload_id, media_type, mime_type, max_size_bytes, expires_at }) {
        if (!this.isConfigured()) {
            throw new ServerError('Vercel Blob no esta configurado en el servidor', 503)
        }

        const ext = mime_type.split('/')[1] || 'bin'
        const pathname = `media/${media_type}/${upload_id}.${ext}`

        return {
            provider: this.name,
            upload_method: 'vercel_blob_client',
            pathname,
            provider_asset_id: pathname,
            max_size_bytes,
            allowed_content_types: [mime_type],
            expires_at: expires_at.toISOString()
        }
    }

    async verifyUploadedAsset(intent, { url } = {}) {
        const candidateUrl = typeof url === 'string' ? url.trim() : ''
        if (!candidateUrl || !TRUSTED_BLOB_HOST_REGEX.test(candidateUrl)) {
            throw new ServerError('La URL del archivo no pertenece a un dominio de Vercel Blob autorizado', 400)
        }

        const fetchFn = customHeadFetch || globalThis.fetch
        let res
        try {
            res = await fetchFn(candidateUrl, {
                method: 'HEAD',
                signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout
                    ? AbortSignal.timeout(5000)
                    : undefined
            })
        } catch (error) {
            throw new ServerError(`No se pudo verificar el archivo en Vercel Blob: ${error?.message || 'error de red'}`, 502)
        }

        if (!res.ok) {
            throw new ServerError('El archivo no fue encontrado o no es accesible en Vercel Blob', 400)
        }

        const remoteType = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase()
        const remoteSize = Number(res.headers.get('content-length') || 0)

        if (remoteType && remoteType !== intent.mime_type) {
            throw new ServerError(`El tipo de archivo real (${remoteType}) no coincide con el autorizado (${intent.mime_type})`, 400)
        }

        if (remoteSize > intent.max_size_bytes) {
            throw new ServerError('El archivo subido supera el tamano maximo autorizado', 400)
        }

        return {
            estado: 'ready',
            url: candidateUrl,
            poster_url: intent.media_type === 'image' ? candidateUrl : '',
            playback_hls_url: '',
            size_bytes: remoteSize || intent.declared_size_bytes,
            provider_asset_id: intent.provider_asset_id || candidateUrl
        }
    }

    async deleteAsset(url) {
        const token = this.getToken()
        if (!token || !url || !TRUSTED_BLOB_HOST_REGEX.test(url)) return
        await del(url, { token })
    }
}

const vercel_blob_provider = new VercelBlobProvider()
export default vercel_blob_provider
