import crypto from 'node:crypto'
import ServerError from '../../utils/error.util.js'
import media_upload_intent_repository from '../../repositories/mediaUploadIntent.repository.js'
import media_usage_budget_repository from '../../repositories/mediaUsageBudget.repository.js'
import {
    validateMediaIntentInput,
    getMediaLimits,
    estimateVideoTransformations,
    estimateTotalCredits
} from './mediaProvider.interface.js'
import vercel_blob_provider from './vercelBlob.provider.js'
import cloudinary_provider from './cloudinary.provider.js'

const PROVIDERS = {
    vercel_blob: vercel_blob_provider,
    cloudinary: cloudinary_provider
}

const ALLOWED_POSTER_HOST_SUFFIXES = [
    '.public.blob.vercel-storage.com',
    '.blob.vercel-storage.com'
]
const ALLOWED_POSTER_EXACT_HOSTS = new Set(['res.cloudinary.com'])

export function isTrustedMediaPosterUrl(rawUrl) {
    if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false
    let parsed
    try {
        parsed = new URL(rawUrl.trim())
    } catch {
        return false
    }
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return false
    const host = parsed.hostname.toLowerCase()
    if (ALLOWED_POSTER_EXACT_HOSTS.has(host)) return true
    return ALLOWED_POSTER_HOST_SUFFIXES.some(
        (suffix) => host.endsWith(suffix) && host.length > suffix.length
    )
}

const ALERT_THRESHOLDS = [70, 85, 95]
const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000

async function evaluateBudgetAlerts(budgetDoc, limits) {
    if (!budgetDoc || !limits?.videoGlobalStorageBytes) return
    const storageRatio = ((budgetDoc.stored_bytes + budgetDoc.reserved_bytes) / limits.videoGlobalStorageBytes) * 100
    const credits = estimateTotalCredits(budgetDoc)
    const creditsRatio = limits.videoEstimatedCreditsLimit > 0
        ? (credits.total_estimated_credits / limits.videoEstimatedCreditsLimit) * 100
        : 0
    const maxRatio = Math.max(storageRatio, creditsRatio)

    for (const threshold of ALERT_THRESHOLDS) {
        if (maxRatio >= threshold && !(budgetDoc.alerts_triggered || []).includes(threshold)) {
            console.warn(
                `[MediaBudget] Alerta Cloudinary: storage=${storageRatio.toFixed(1)}%, creditos_est=${credits.total_estimated_credits}/${limits.videoEstimatedCreditsLimit} (${creditsRatio.toFixed(1)}%, umbral ${threshold}%)`
            )
            await media_usage_budget_repository.recordAlertThreshold(threshold)
        }
    }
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

async function createUploadIntent(user_id, { media_type, mime_type, size_bytes, trim_start, trim_end, mute } = {}) {
    const { media_type: validType, mime_type: validMime, size_bytes: validSize, rule } =
        validateMediaIntentInput({ media_type, mime_type, size_bytes })

    const provider = getProviderByName(rule.provider)
    const limits = getMediaLimits()
    let reservedVideoBytes = 0
    let reservedTransformations = 0

    if (validType === 'video') {
        // 1. Cuota por usuario (max 5 videos activos/completados cada 30 dias)
        const since30d = new Date(Date.now() - THIRTY_DAYS_MS)
        const recentCount = await media_upload_intent_repository.countRecentVideoIntentsByUser(user_id, since30d)
        if (recentCount >= limits.videoMaxPerUser30d) {
            await media_usage_budget_repository.recordBlockedEvent(`user_30d_quota:${user_id}`)
            throw new ServerError(
                `Alcanzaste el limite de ${limits.videoMaxPerUser30d} videos nuevos cada 30 dias`,
                429
            )
        }

        // 2. Reserva atomica de almacenamiento + transformaciones estimadas (peor caso: duracion maxima)
        const worstCaseTransf = estimateVideoTransformations(limits.videoMaxDurationSeconds, limits)
        const reserved = await media_usage_budget_repository.reserveCapacityAtomically(
            validSize,
            limits.videoGlobalStorageBytes,
            {
                transformationsToReserve: worstCaseTransf,
                maxEstimatedCredits: limits.videoEstimatedCreditsLimit
            }
        )
        if (!reserved) {
            await media_usage_budget_repository.recordBlockedEvent('global_budget_or_credits_reached')
            throw new ServerError(
                'Se alcanzo el limite global preventivo de videos de la beta. Intenta mas tarde.',
                503
            )
        }
        reservedVideoBytes = validSize
        reservedTransformations = worstCaseTransf
        await evaluateBudgetAlerts(reserved, limits)
    }

    const upload_id = crypto.randomUUID()
    const expires_at = new Date(Date.now() + rule.intentTtlMs)

    let authorization
    try {
        authorization = await provider.createUploadAuthorization({
            upload_id,
            user_id,
            media_type: validType,
            mime_type: validMime,
            max_size_bytes: rule.maxSizeBytes,
            expires_at,
            trim_start,
            trim_end,
            mute
        })
    } catch (error) {
        if (reservedVideoBytes > 0) {
            await media_usage_budget_repository.releaseReservation(reservedVideoBytes, {
                transformationsToRelease: reservedTransformations,
                failed: true
            })
        }
        throw error
    }

    const intent = await media_upload_intent_repository.create({
        upload_id,
        fk_id_usuario: user_id,
        provider: rule.provider,
        media_type: validType,
        mime_type: validMime,
        max_size_bytes: rule.maxSizeBytes,
        declared_size_bytes: validSize,
        reserved_transformations: reservedTransformations,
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
            if (intent.media_type === 'video') {
                await media_usage_budget_repository.releaseReservation(intent.declared_size_bytes, { failed: false })
            }
        }
        throw new ServerError('La autorizacion de subida vencio', 410)
    }

    const provider = getProviderByName(intent.provider)
    const verified = await provider.verifyUploadedAsset(intent, confirmationPayload)

    const width = verified.width ?? (Number.isFinite(Number(confirmationPayload.width)) ? Number(confirmationPayload.width) : null)
    const height = verified.height ?? (Number.isFinite(Number(confirmationPayload.height)) ? Number(confirmationPayload.height) : null)
    const aspect_ratio = verified.aspect_ratio ?? (width && height ? Number((width / height).toFixed(4)) : null)

    const customPosterUrl =
        typeof confirmationPayload.poster_url === 'string' &&
        isTrustedMediaPosterUrl(confirmationPayload.poster_url)
            ? confirmationPayload.poster_url.trim()
            : null

    const updated = await media_upload_intent_repository.updateByUploadId(upload_id, {
        estado: verified.estado,
        url: verified.url || intent.url,
        poster_url: customPosterUrl || verified.poster_url || intent.poster_url,
        playback_hls_url: verified.playback_hls_url || intent.playback_hls_url,
        width,
        height,
        aspect_ratio,
        duration: verified.duration ?? intent.duration,
        size_bytes: verified.size_bytes ?? intent.declared_size_bytes,
        provider_asset_id: verified.provider_asset_id || intent.provider_asset_id
    })

    if (intent.media_type === 'video' && intent.estado === 'authorized') {
        const limits = getMediaLimits()
        const actualTransf = estimateVideoTransformations(verified.duration ?? limits.videoMaxDurationSeconds, limits)
        await media_usage_budget_repository.commitReservation(
            intent.declared_size_bytes,
            verified.size_bytes ?? intent.declared_size_bytes,
            verified.duration ?? 0,
            {
                reservedTransformations: intent.reserved_transformations || 0,
                actualTransformations: actualTransf
            }
        )
    }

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
                poster_url: intent.poster_url || verified.poster_url,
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
    const limits = getMediaLimits()
    let videoCount = 0
    const orderedMedia = []

    for (let i = 0; i < uniqueIds.length; i++) {
        const intent = byId.get(uniqueIds[i])
        if (intent.media_type === 'video') {
            videoCount += 1
            if (videoCount > limits.videoMaxPerPost) {
                throw new ServerError(`Solo se permite hasta ${limits.videoMaxPerPost} video por publicacion`, 400)
            }
        }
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

/**
 * Limpieza idempotente de intenciones de video vencidas (solo `authorized` sin publicacion).
 * Orden seguro: primero intenta eliminar huerfano en proveedor; si el proveedor falla,
 * NO marca expirada ni libera la reserva para permitir reintento posterior.
 */
async function cleanupExpiredVideoIntents({ limit = 50 } = {}) {
    const expiredCandidates = await media_upload_intent_repository.findExpiredAuthorizedVideoIntents(limit)
    let cleaned = 0
    let failed = 0

    for (const candidate of expiredCandidates) {
        if (candidate.fk_id_publicacion) continue

        if (candidate.provider_asset_id) {
            const provider = getProviderByName(candidate.provider)
            try {
                await provider.deleteAsset(candidate.provider_asset_id)
            } catch (err) {
                failed += 1
                console.error('[MediaService.cleanupExpiredVideoIntents] Error eliminando huerfano en proveedor, se reintentara:', err?.message || err)
                continue
            }
        }

        const claimed = await media_upload_intent_repository.claimExpiredIntentAtomically(candidate.upload_id)
        if (!claimed) continue

        await media_usage_budget_repository.releaseReservation(claimed.declared_size_bytes, {
            transformationsToRelease: claimed.reserved_transformations || 0,
            failed: false
        })
        cleaned += 1
    }

    return { scanned: expiredCandidates.length, cleaned, failed }
}

/**
 * Elimina un video del proveedor y libera el presupuesto UNA SOLA VEZ (idempotente).
 * Orden seguro:
 * 1. Verifica que exista y no haya sido liberado.
 * 2. Elimina primero en el proveedor; si falla, NO marca budget_released ni libera presupuesto.
 * 3. Reclama atomicamente budget_released: true (evita dobles liberaciones concurrentes).
 * 4. Actualiza presupuesto en MongoDB; si falla, revierte budget_released: false para reintento.
 */
async function deleteVideoAssetAndReleaseBudget(upload_id) {
    const intent = await media_upload_intent_repository.findByUploadId(upload_id)
    if (!intent || intent.budget_released) {
        return { released: false }
    }

    if (intent.provider_asset_id) {
        const provider = getProviderByName(intent.provider)
        await provider.deleteAsset(intent.provider_asset_id)
    }

    const claimed = await media_upload_intent_repository.claimBudgetReleaseAtomically(upload_id)
    if (!claimed) {
        return { released: false }
    }

    try {
        await media_usage_budget_repository.recordDeletion(
            claimed.size_bytes ?? claimed.declared_size_bytes ?? 0,
            claimed.duration ?? 0
        )
    } catch (err) {
        await media_upload_intent_repository.updateByUploadId(upload_id, { budget_released: false }).catch(() => {})
        throw err
    }

    return { released: true, upload_id }
}

/**
 * Cancela una intencion de subida autorizada por el propio usuario, liberando la reserva
 * y limpiando cualquier archivo subido parcialmente en Cloudinary.
 */
async function cancelUploadIntent(user_id, upload_id) {
    if (!upload_id || typeof upload_id !== 'string') {
        throw new ServerError('upload_id invalido', 400)
    }

    const intent = await media_upload_intent_repository.findByUploadId(upload_id)
    if (!intent) {
        return { cancelled: false }
    }
    if (String(intent.fk_id_usuario) !== String(user_id)) {
        throw new ServerError('No tienes permisos para cancelar esta subida', 403)
    }
    if (intent.estado === 'attached' || intent.fk_id_publicacion) {
        throw new ServerError('No se puede cancelar un recurso ya publicado', 409)
    }
    if (intent.estado === 'expired' || intent.budget_released) {
        return { cancelled: true, already_released: true }
    }

    if (intent.provider_asset_id) {
        const provider = getProviderByName(intent.provider)
        await provider.deleteAsset(intent.provider_asset_id).catch(() => {})
    }

    const claimed = await media_upload_intent_repository.claimBudgetReleaseAtomically(upload_id)
    if (claimed) {
        await media_upload_intent_repository.updateByUploadId(upload_id, { estado: 'expired' })
        if (intent.media_type === 'video') {
            if (intent.estado === 'authorized') {
                await media_usage_budget_repository.releaseReservation(intent.declared_size_bytes, {
                    transformationsToRelease: intent.reserved_transformations || 0,
                    failed: false
                })
            } else {
                await media_usage_budget_repository.recordDeletion(
                    intent.size_bytes ?? intent.declared_size_bytes ?? 0,
                    intent.duration ?? 0
                )
            }
        }
    }

    return { cancelled: true }
}

const media_service = {
    createUploadIntent,
    confirmUploadIntent,
    cancelUploadIntent,
    getUploadIntentStatus,
    validateIntentsForPostAttachment,
    cleanupExpiredVideoIntents,
    deleteVideoAssetAndReleaseBudget,
    normalizePostMedia
}

export default media_service
