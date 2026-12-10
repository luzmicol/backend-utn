import crypto from 'node:crypto'
import ServerError from '../../utils/error.util.js'
import media_upload_intent_repository from '../../repositories/mediaUploadIntent.repository.js'
import { validateMediaIntentInput } from './mediaProvider.interface.js'
import vercel_blob_provider from './vercelBlob.provider.js'
import cloudflare_stream_provider from './cloudflareStream.provider.js'

const PROVIDERS = {
    vercel_blob: vercel_blob_provider,
    cloudflare_stream: cloudflare_stream_provider
}

export function getProviderByName(name) {
    const provider = PROVIDERS[name]
    if (!provider) {
        throw new ServerError(`Proveedor multimedia desconocido: ${name}`, 500)
    }
    return provider
}

/**
 * Lectura retrocompatible de medios de una publicacion:
 * - Si el post ya tiene `media[]`, lo devuelve ordenado por `order`.
 * - Si es un post anterior con `imagenes[]` o `imagen_url`, los mapea sin alterar la DB.
 */
export function normalizePostMedia(post) {
    if (!post) return []

    if (Array.isArray(post.media) && post.media.length > 0) {
        return [...post.media].sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
    }

    if (Array.isArray(post.imagenes) && post.imagenes.length > 0) {
        return post.imagenes
            .filter((img) => img && img.url)
            .map((img, index) => ({
                type: 'image',
                mime_type: 'image/webp',
                url: img.url,
                poster_url: img.url,
                playback_hls_url: '',
                width: img.width ?? null,
                height: img.height ?? null,
                aspect_ratio: img.width && img.height ? Number((img.width / img.height).toFixed(4)) : null,
                duration: null,
                size_bytes: null,
                status: 'ready',
                order: index,
                provider: 'vercel_blob',
                provider_asset_id: img.url
            }))
    }

    if (post.imagen_url) {
        const w = post.imagen_width ?? null
        const h = post.imagen_height ?? null
        return [{
            type: 'image',
            mime_type: 'image/webp',
            url: post.imagen_url,
            poster_url: post.imagen_url,
            playback_hls_url: '',
            width: w,
            height: h,
            aspect_ratio: w && h ? Number((w / h).toFixed(4)) : null,
            duration: null,
            size_bytes: null,
            status: 'ready',
            order: 0,
            provider: 'vercel_blob',
            provider_asset_id: post.imagen_url
        }]
    }

    return []
}

async function createUploadIntent(user_id, { media_type, mime_type, size_bytes } = {}) {
    const { media_type: validType, mime_type: validMime, size_bytes: validSize, rule } =
        validateMediaIntentInput({ media_type, mime_type, size_bytes })

    const provider = getProviderByName(rule.provider)
    const upload_id = crypto.randomUUID()
    const expires_at = new Date(Date.now() + rule.intentTtlMs)

    const authorization = await provider.createUploadAuthorization({
        upload_id,
        user_id,
        media_type: validType,
        mime_type: validMime,
        max_size_bytes: rule.maxSizeBytes,
        expires_at
    })

    const intent = await media_upload_intent_repository.create({
        upload_id,
        fk_id_usuario: user_id,
        provider: rule.provider,
        media_type: validType,
        mime_type: validMime,
        max_size_bytes: rule.maxSizeBytes,
        declared_size_bytes: validSize,
        estado: 'authorized',
        provider_asset_id: authorization.provider_asset_id || '',
        expires_at
    })

    return {
        upload_id: intent.upload_id,
        provider: intent.provider,
        media_type: intent.media_type,
        estado: intent.estado,
        expires_at: intent.expires_at,
        authorization
    }
}

async function confirmUploadIntent(user_id, upload_id, confirmationPayload = {}) {
    if (!upload_id || typeof upload_id !== 'string') {
        throw new ServerError('upload_id invalido', 400)
    }

    const intent = await media_upload_intent_repository.findByUploadId(upload_id)
    if (!intent) {
        throw new ServerError('Intencion de subida no encontrada', 404)
    }

    if (String(intent.fk_id_usuario) !== String(user_id)) {
        throw new ServerError('No tienes permisos para confirmar esta subida', 403)
    }

    if (intent.estado === 'attached') {
        throw new ServerError('Esta carga ya fue asociada a una publicacion', 409)
    }

    if (intent.estado === 'expired' || Date.now() > new Date(intent.expires_at).getTime()) {
        if (intent.estado !== 'expired') {
            await media_upload_intent_repository.updateByUploadId(upload_id, { estado: 'expired' })
        }
        throw new ServerError('La autorizacion de subida vencio', 410)
    }

    const provider = getProviderByName(intent.provider)
    const verified = await provider.verifyUploadedAsset(intent, confirmationPayload)

    const width = verified.width ?? (Number.isFinite(Number(confirmationPayload.width)) ? Number(confirmationPayload.width) : null)
    const height = verified.height ?? (Number.isFinite(Number(confirmationPayload.height)) ? Number(confirmationPayload.height) : null)
    const aspect_ratio = verified.aspect_ratio ?? (width && height ? Number((width / height).toFixed(4)) : null)

    const updated = await media_upload_intent_repository.updateByUploadId(upload_id, {
        estado: verified.estado,
        url: verified.url || intent.url,
        poster_url: verified.poster_url || intent.poster_url,
        playback_hls_url: verified.playback_hls_url || intent.playback_hls_url,
        width,
        height,
        aspect_ratio,
        duration: verified.duration ?? intent.duration,
        size_bytes: verified.size_bytes ?? intent.declared_size_bytes,
        provider_asset_id: verified.provider_asset_id || intent.provider_asset_id
    })

    return updated
}

async function getUploadIntentStatus(user_id, upload_id) {
    const intent = await media_upload_intent_repository.findByUploadId(upload_id)
    if (!intent) {
        throw new ServerError('Intencion de subida no encontrada', 404)
    }
    if (String(intent.fk_id_usuario) !== String(user_id)) {
        throw new ServerError('No tienes permisos para consultar esta subida', 403)
    }

    if (intent.estado === 'processing') {
        const provider = getProviderByName(intent.provider)
        const verified = await provider.verifyUploadedAsset(intent)
        if (verified.estado !== intent.estado) {
            return await media_upload_intent_repository.updateByUploadId(upload_id, {
                estado: verified.estado,
                url: verified.url || intent.url,
                poster_url: verified.poster_url || intent.poster_url,
                playback_hls_url: verified.playback_hls_url || intent.playback_hls_url,
                width: verified.width ?? intent.width,
                height: verified.height ?? intent.height,
                aspect_ratio: verified.aspect_ratio ?? intent.aspect_ratio,
                duration: verified.duration ?? intent.duration,
                size_bytes: verified.size_bytes ?? intent.size_bytes
            })
        }
    }

    return intent
}

/**
 * Valida que una lista de upload_ids pertenezca al usuario, no haya vencido,
 * este confirmada (ready/processing) y NO haya sido reutilizada en otro post.
 */
async function validateIntentsForPostAttachment(user_id, uploadIds) {
    const uniqueIds = [...new Set((uploadIds || []).filter((id) => typeof id === 'string' && id.trim()))]
    if (uniqueIds.length === 0) return []

    const intents = await media_upload_intent_repository.findByUploadIds(uniqueIds)
    if (intents.length !== uniqueIds.length) {
        throw new ServerError('Una o mas cargas multimedia no existen', 404)
    }

    const byId = new Map(intents.map((item) => [item.upload_id, item]))
    const orderedMedia = []

    for (let i = 0; i < uniqueIds.length; i++) {
        const intent = byId.get(uniqueIds[i])
        if (String(intent.fk_id_usuario) !== String(user_id)) {
            throw new ServerError('No tienes permisos para adjuntar este recurso multimedia', 403)
        }
        if (intent.estado === 'attached' || intent.fk_id_publicacion) {
            throw new ServerError('No se puede reutilizar un recurso multimedia ya asociado a otra publicacion', 409)
        }
        if (intent.estado === 'expired' || Date.now() > new Date(intent.expires_at).getTime()) {
            throw new ServerError('Una carga multimedia vencio antes de asociarse', 410)
        }
        if (intent.estado !== 'ready' && intent.estado !== 'processing') {
            throw new ServerError(`La carga multimedia debe confirmarse antes de publicarse (estado: ${intent.estado})`, 400)
        }

        orderedMedia.push({
            type: intent.media_type,
            mime_type: intent.mime_type,
            url: intent.url,
            poster_url: intent.poster_url || '',
            playback_hls_url: intent.playback_hls_url || '',
            width: intent.width ?? null,
            height: intent.height ?? null,
            aspect_ratio: intent.aspect_ratio ?? null,
            duration: intent.duration ?? null,
            size_bytes: intent.size_bytes ?? intent.declared_size_bytes,
            status: intent.estado === 'ready' ? 'ready' : 'processing',
            order: i,
            provider: intent.provider,
            provider_asset_id: intent.provider_asset_id || '',
            upload_id: intent.upload_id
        })
    }

    return orderedMedia
}

const media_service = {
    createUploadIntent,
    confirmUploadIntent,
    getUploadIntentStatus,
    validateIntentsForPostAttachment,
    normalizePostMedia
}

export default media_service
