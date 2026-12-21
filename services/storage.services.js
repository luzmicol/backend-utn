import { del, put } from '@vercel/blob'
import sharp from 'sharp'
import ENVIRONMENT from '../config/environment.config.js'
import ServerError from '../utils/error.util.js'

const ALLOWED_IMAGE_FORMATS = ['jpeg', 'png', 'webp']
const TARGET_MAX_DIMENSION = 512
const TARGET_SOFT_BYTES = 150 * 1024
const MAX_GIF_BYTES = 8 * 1024 * 1024 // 8 MB
const MAX_GIF_DIMENSION = 2048

function getBlobToken() {
    return process.env.BLOB_READ_WRITE_TOKEN || ENVIRONMENT.BLOB_READ_WRITE_TOKEN || ''
}

export function isGifMagicBytes(buffer) {
    if (!Buffer.isBuffer(buffer) || buffer.length < 6) return false
    const header = buffer.subarray(0, 6).toString('ascii')
    return header === 'GIF87a' || header === 'GIF89a'
}

async function validateAndOptimizeImage(buffer, { maxDimension = TARGET_MAX_DIMENSION, allowGif = false } = {}) {
    if (!buffer || !Buffer.isBuffer(buffer) || buffer.length === 0) {
        throw new ServerError('El archivo de imagen es requerido', 400)
    }

    let metadata
    try {
        metadata = await sharp(buffer, { animated: true }).metadata()
    } catch {
        throw new ServerError('El archivo no es una imagen valida', 400)
    }

    // Ruta diferenciada para GIF animado: preserva todos los fotogramas originales sin aplanar a WebP estatico
    if (metadata?.format === 'gif') {
        if (!allowGif) {
            throw new ServerError('Formato de imagen no permitido. Solo JPG, PNG o WebP', 400)
        }
        if (!isGifMagicBytes(buffer)) {
            throw new ServerError('El archivo GIF no tiene una firma valida', 400)
        }
        if (buffer.length > MAX_GIF_BYTES) {
            throw new ServerError('El GIF supera el tamano maximo permitido (8 MB)', 400)
        }
        const width = metadata.width ?? null
        const height = metadata.pageHeight ?? metadata.height ?? null
        if (!width || !height || width > MAX_GIF_DIMENSION || height > MAX_GIF_DIMENSION) {
            throw new ServerError(`Las dimensiones del GIF no pueden superar ${MAX_GIF_DIMENSION}x${MAX_GIF_DIMENSION}px`, 400)
        }

        return {
            data: buffer,
            info: { width, height },
            type: 'gif',
            mime_type: 'image/gif',
            ext: 'gif',
            animated: (metadata.pages || 1) > 1
        }
    }

    if (!metadata?.format || !ALLOWED_IMAGE_FORMATS.includes(metadata.format)) {
        throw new ServerError(
            allowGif
                ? 'Formato de imagen no permitido. Solo JPG, PNG, WebP o GIF'
                : 'Formato de imagen no permitido. Solo JPG, PNG o WebP',
            400
        )
    }

    const basePipeline = () =>
        sharp(buffer)
            .rotate()
            .resize(maxDimension, maxDimension, {
                fit: 'inside',
                withoutEnlargement: true
            })

    let optimized = await basePipeline().webp({ quality: 82 }).toBuffer({ resolveWithObject: true })

    if (optimized.data.length > TARGET_SOFT_BYTES) {
        optimized = await basePipeline().webp({ quality: 72 }).toBuffer({ resolveWithObject: true })
    }

    return {
        data: optimized.data,
        info: optimized.info,
        type: 'image',
        mime_type: 'image/webp',
        ext: 'webp',
        animated: false
    }
}

async function uploadImage(
    buffer,
    { folder = 'uploads', filenamePrefix = 'img', maxDimension = TARGET_MAX_DIMENSION, allowGif = false } = {}
) {
    const token = getBlobToken()
    if (!token) {
        throw new ServerError('El almacenamiento de imagenes no esta configurado', 503)
    }

    const optimized = await validateAndOptimizeImage(buffer, { maxDimension, allowGif })
    const finalBuffer = optimized.data
    const safePrefix = String(filenamePrefix).replace(/[^a-zA-Z0-9_-]/g, '')
    const pathname = `${folder}/${safePrefix}-${Date.now()}.${optimized.ext}`

    try {
        const blob = await put(pathname, finalBuffer, {
            access: 'public',
            contentType: optimized.mime_type,
            addRandomSuffix: true,
            token
        })

        return {
            url: blob.url,
            size: finalBuffer.length,
            width: optimized.info?.width ?? null,
            height: optimized.info?.height ?? null,
            type: optimized.type,
            mime_type: optimized.mime_type,
            animated: optimized.animated
        }
    } catch (error) {
        console.error('[Storage] Error subiendo imagen a Vercel Blob:', error?.message || 'unknown')
        throw new ServerError('No se pudo almacenar la imagen', 502)
    }
}

async function deleteImageByUrl(url) {
    if (!url || typeof url !== 'string') {
        return false
    }

    const token = getBlobToken()
    if (!token) {
        return false
    }

    try {
        await del(url, { token })
        return true
    } catch (error) {
        console.error('[Storage] Error eliminando imagen previa de Vercel Blob:', error?.message || 'unknown')
        return false
    }
}

const storage_service = {
    validateAndOptimizeImage,
    uploadImage,
    deleteImageByUrl,
    isGifMagicBytes
}

export default storage_service
