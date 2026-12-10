import ENVIRONMENT from '../../config/environment.config.js'
import ServerError from '../../utils/error.util.js'
import { MediaProvider, MEDIA_RULES } from './mediaProvider.interface.js'

let customStreamFetch = null

export function setCloudflareStreamFetchForTests(fetchImpl) {
    customStreamFetch = fetchImpl
}

export class CloudflareStreamProvider extends MediaProvider {
    constructor() {
        super('cloudflare_stream')
    }

    getCredentials() {
        const accountId = (process.env.CLOUDFLARE_ACCOUNT_ID || ENVIRONMENT.CLOUDFLARE_ACCOUNT_ID || '').trim()
        const apiToken = (process.env.CLOUDFLARE_STREAM_API_TOKEN || ENVIRONMENT.CLOUDFLARE_STREAM_API_TOKEN || '').trim()
        return { accountId, apiToken }
    }

    isConfigured() {
        const { accountId, apiToken } = this.getCredentials()
        return Boolean(accountId && apiToken)
    }

    async createUploadAuthorization({ upload_id, user_id, expires_at }) {
        if (!this.isConfigured()) {
            throw new ServerError('Cloudflare Stream no esta configurado en el servidor', 503)
        }

        const { accountId, apiToken } = this.getCredentials()
        const fetchFn = customStreamFetch || globalThis.fetch
        const endpoint = `https://api.cloudflare.com/client/v4/accounts/${accountId}/stream/direct_upload`

        let response
        try {
            response = await fetchFn(endpoint, {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${apiToken}`,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    maxDurationSeconds: MEDIA_RULES.video.maxDurationSeconds,
                    expiry: expires_at.toISOString(),
                    meta: {
                        loop_upload_id: upload_id,
                        loop_user_id: String(user_id)
                    }
                }),
                signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout
                    ? AbortSignal.timeout(8000)
                    : undefined
            })
        } catch (error) {
            throw new ServerError(`Error conectando con Cloudflare Stream: ${error?.message || 'error de red'}`, 502)
        }

        const payload = await response.json().catch(() => null)
        if (!response.ok || !payload?.success || !payload?.result?.uploadURL || !payload?.result?.uid) {
            throw new ServerError('Cloudflare Stream rechazo la autorizacion de subida', 502)
        }

        return {
            provider: this.name,
            upload_method: 'cloudflare_direct_upload',
            upload_url: payload.result.uploadURL,
            provider_asset_id: payload.result.uid,
            max_duration_seconds: MEDIA_RULES.video.maxDurationSeconds,
            expires_at: expires_at.toISOString()
        }
    }

    async verifyUploadedAsset(intent) {
        if (!this.isConfigured()) {
            throw new ServerError('Cloudflare Stream no esta configurado en el servidor', 503)
        }
        if (!intent.provider_asset_id) {
            throw new ServerError('La intencion de video no tiene identificador de recurso', 400)
        }

        const { accountId, apiToken } = this.getCredentials()
        const fetchFn = customStreamFetch || globalThis.fetch
        const endpoint = `https://api.cloudflare.com/client/v4/accounts/${accountId}/stream/${intent.provider_asset_id}`

        let response
        try {
            response = await fetchFn(endpoint, {
                method: 'GET',
                headers: { Authorization: `Bearer ${apiToken}` },
                signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout
                    ? AbortSignal.timeout(8000)
                    : undefined
            })
        } catch (error) {
            throw new ServerError(`Error consultando estado en Cloudflare Stream: ${error?.message || 'error de red'}`, 502)
        }

        const payload = await response.json().catch(() => null)
        if (!response.ok || !payload?.success || !payload?.result) {
            throw new ServerError('No se pudo confirmar el video en Cloudflare Stream', 502)
        }

        const video = payload.result
        const state = video.status?.state || ''
        if (state === 'error') {
            return {
                estado: 'failed',
                url: '',
                poster_url: '',
                playback_hls_url: ''
            }
        }

        const width = video.input?.width ?? null
        const height = video.input?.height ?? null
        const aspect_ratio = width && height ? Number((width / height).toFixed(4)) : null
        const isReady = Boolean(video.readyToStream)

        return {
            estado: isReady ? 'ready' : 'processing',
            url: video.playback?.hls || video.preview || '',
            poster_url: video.thumbnail || '',
            playback_hls_url: video.playback?.hls || '',
            width,
            height,
            aspect_ratio,
            duration: typeof video.duration === 'number' ? video.duration : null,
            size_bytes: typeof video.size === 'number' ? video.size : intent.declared_size_bytes,
            provider_asset_id: intent.provider_asset_id
        }
    }

    async deleteAsset(uid) {
        if (!this.isConfigured() || !uid) return
        const { accountId, apiToken } = this.getCredentials()
        const fetchFn = customStreamFetch || globalThis.fetch
        await fetchFn(`https://api.cloudflare.com/client/v4/accounts/${accountId}/stream/${uid}`, {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${apiToken}` }
        })
    }
}

const cloudflare_stream_provider = new CloudflareStreamProvider()
export default cloudflare_stream_provider
