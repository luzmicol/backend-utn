import ServerError from '../../utils/error.util.js'

/**
 * Reglas estrictas por tipo de medio y ruteo de proveedor hibrido:
 * - image / gif -> vercel_blob
 * - video       -> cloudflare_stream
 */
export const MEDIA_RULES = {
    image: {
        provider: 'vercel_blob',
        allowedMimeTypes: ['image/jpeg', 'image/png', 'image/webp'],
        maxSizeBytes: 10 * 1024 * 1024, // 10 MB
        intentTtlMs: 15 * 60 * 1000 // 15 min
    },
    gif: {
        provider: 'vercel_blob',
        allowedMimeTypes: ['image/gif'],
        maxSizeBytes: 8 * 1024 * 1024, // 8 MB
        intentTtlMs: 15 * 60 * 1000
    },
    video: {
        provider: 'cloudflare_stream',
        allowedMimeTypes: ['video/mp4', 'video/webm', 'video/quicktime'],
        maxSizeBytes: 150 * 1024 * 1024, // 150 MB
        maxDurationSeconds: 180, // 3 min
        intentTtlMs: 30 * 60 * 1000 // 30 min
    }
}

export function validateMediaIntentInput({ media_type, mime_type, size_bytes } = {}) {
    const rule = MEDIA_RULES[media_type]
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

/**
 * Interfaz base MediaProvider.
 * Todo adaptador debe implementar:
 * - isConfigured()
 * - createUploadAuthorization(intentContext)
 * - verifyUploadedAsset(intent, confirmationPayload)
 * - deleteAsset(assetIdOrUrl)
 */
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
