import ServerError from '../../utils/error.util.js'

function parsePositiveIntEnv(name, fallback) {
    const raw = Number.parseInt(process.env[name] ?? '', 10)
    return Number.isFinite(raw) && raw > 0 ? raw : fallback
}

/**
 * Limites internos conservadores para el plan Cloudinary Free (25 creditos compartidos)
 * y Vercel Blob Hobby, configurables por variables de entorno.
 */
export function getMediaLimits() {
    return {
        videoMaxPerPost: parsePositiveIntEnv('MEDIA_VIDEO_MAX_PER_POST', 1),
        videoMaxDurationSeconds: parsePositiveIntEnv('MEDIA_VIDEO_MAX_DURATION_SECONDS', 180),
        videoMaxSizeBytes: parsePositiveIntEnv('MEDIA_VIDEO_MAX_SIZE_BYTES', 50 * 1024 * 1024), // 50 MB
        videoGlobalStorageBytes: parsePositiveIntEnv('MEDIA_VIDEO_GLOBAL_STORAGE_BYTES', 3 * 1024 * 1024 * 1024), // 3 GB
        videoMaxPerUser30d: parsePositiveIntEnv('MEDIA_VIDEO_MAX_PER_USER_30D', 5),
        videoEstimatedCreditsLimit: parsePositiveIntEnv('MEDIA_VIDEO_ESTIMATED_CREDITS_LIMIT', 20),
        // Cloudinary HLS sp_auto <=1080p: ~8 transformaciones por segundo de video + 1 por poster (so_0)
        videoTransformationsPerSecond: parsePositiveIntEnv('MEDIA_VIDEO_TRANSFORMATIONS_PER_SECOND', 8),
        videoPosterTransformations: parsePositiveIntEnv('MEDIA_VIDEO_POSTER_TRANSFORMATIONS', 1)
    }
}

/**
 * Estima de forma conservadora las transformaciones y creditos de Cloudinary Free
 * para un video segun su duracion y perfil (HLS sp_auto + poster).
 *
 * IMPORTANTE:
 * - En Cloudinary, las transformaciones y el ancho de banda se miden en una ventana movil de 30 dias,
 *   mientras que el almacenamiento mide el total actual (originales + derivados).
 * - El costo de poster (`videoPosterTransformations`, default 1) es una estimacion conservadora interna.
 * - Estos valores NO representan el saldo oficial de Cloudinary; deben contrastarse en su dashboard.
 */
export function estimateVideoTransformations(durationSeconds, limits = getMediaLimits()) {
    const safeDuration = Math.max(1, Math.ceil(Number(durationSeconds) || 0))
    return safeDuration * limits.videoTransformationsPerSecond + limits.videoPosterTransformations
}

export function estimateTotalCredits({
    stored_bytes = 0,
    reserved_bytes = 0,
    estimated_transformations = 0,
    reserved_transformations = 0,
    estimated_bandwidth_bytes = 0
} = {}) {
    const BYTES_PER_GB = 1024 * 1024 * 1024
    const storageCredits = Math.max(0, stored_bytes + reserved_bytes) / BYTES_PER_GB
    const transformationCredits = Math.max(0, estimated_transformations + reserved_transformations) / 1000
    const bandwidthCredits = Math.max(0, estimated_bandwidth_bytes) / BYTES_PER_GB
    return {
        storage_credits: Number(storageCredits.toFixed(4)),
        transformation_credits: Number(transformationCredits.toFixed(4)),
        bandwidth_credits: Number(bandwidthCredits.toFixed(4)),
        total_estimated_credits: Number((storageCredits + transformationCredits + bandwidthCredits).toFixed(4))
    }
}

/**
 * Reglas estrictas por tipo de medio y ruteo de proveedor hibrido:
 * - image / gif -> vercel_blob
 * - video       -> cloudinary (plan Free)
 */
export function getMediaRule(media_type) {
    const limits = getMediaLimits()
    const rules = {
        image: {
            provider: 'vercel_blob',
            allowedMimeTypes: ['image/jpeg', 'image/png', 'image/webp'],
            maxSizeBytes: 10 * 1024 * 1024, // 10 MB
            intentTtlMs: 15 * 60 * 1000
        },
        gif: {
            provider: 'vercel_blob',
            allowedMimeTypes: ['image/gif'],
            maxSizeBytes: 8 * 1024 * 1024, // 8 MB
            intentTtlMs: 15 * 60 * 1000
        },
        video: {
            provider: 'cloudinary',
            allowedMimeTypes: ['video/mp4', 'video/webm', 'video/quicktime'],
            maxSizeBytes: limits.videoMaxSizeBytes,
            maxDurationSeconds: limits.videoMaxDurationSeconds,
            intentTtlMs: 30 * 60 * 1000
        }
    }
    return rules[media_type] || null
}

export function validateMediaIntentInput({ media_type, mime_type, size_bytes } = {}) {
    const rule = getMediaRule(media_type)
    if (!rule) {
        throw new ServerError('Tipo de medio no soportado', 400)
    }

    const normalizedMime = typeof mime_type === 'string' ? mime_type.trim().toLowerCase() : ''
    if (!rule.allowedMimeTypes.includes(normalizedMime)) {
        throw new ServerError(`Formato MIME no permitido para ${media_type}: ${normalizedMime || 'vacio'}`, 400)
    }

    const numericSize = Number(size_bytes)
    if (!Number.isFinite(numericSize) || numericSize <= 0) {
        throw new ServerError('El tamano del archivo debe ser un numero positivo', 400)
    }

    if (numericSize > rule.maxSizeBytes) {
        const maxMb = Math.round(rule.maxSizeBytes / (1024 * 1024))
        throw new ServerError(`El archivo supera el limite maximo permitido (${maxMb} MB) para ${media_type}`, 400)
    }

    return {
        media_type,
        mime_type: normalizedMime,
        size_bytes: Math.floor(numericSize),
        rule
    }
}

export class MediaProvider {
    constructor(name) {
        this.name = name
    }

    isConfigured() {
        throw new Error(`${this.name}: isConfigured() not implemented`)
    }

    async createUploadAuthorization() {
        throw new Error(`${this.name}: createUploadAuthorization() not implemented`)
    }

    async verifyUploadedAsset() {
        throw new Error(`${this.name}: verifyUploadedAsset() not implemented`)
    }

    async deleteAsset() {
        throw new Error(`${this.name}: deleteAsset() not implemented`)
    }
}
