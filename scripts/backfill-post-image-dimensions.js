/*
Script independiente de backfill para completar `imagen_width` e `imagen_height`
en publicaciones historicas de LOOP que ya tienen `imagen_url`.

Uso:
  DRY RUN (por defecto, NO escribe en MongoDB):
    node scripts/backfill-post-image-dimensions.js --dry-run

  APPLY (escribe en MongoDB unicamente si se indica explicitamente):
    node scripts/backfill-post-image-dimensions.js --apply

Opciones opcionales:
  --limit=<N>   Limita la cantidad maxima de documentos a procesar en esta corrida.
*/

import { fileURLToPath } from 'url'
import path from 'path'
import mongoose from 'mongoose'
import sharp from 'sharp'
import connectMongoDB from '../config/mongo.config.js'
import Post from '../models/post.model.js'

const FETCH_TIMEOUT_MS = 10000
const MAX_IMAGE_BYTES = 10 * 1024 * 1024 // 10 MB

const ALLOWED_BLOB_HOST_SUFFIXES = [
    '.public.blob.vercel-storage.com',
    '.blob.vercel-storage.com'
]

export function buildBackfillFilter() {
    return {
        imagen_url: { $type: 'string', $ne: '' },
        $or: [
            { imagen_width: null },
            { imagen_width: { $exists: false } },
            { imagen_width: { $lte: 0 } },
            { imagen_height: null },
            { imagen_height: { $exists: false } },
            { imagen_height: { $lte: 0 } }
        ]
    }
}

export function isAllowedStorageUrl(rawUrl) {
    if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false
    let parsed
    try {
        parsed = new URL(rawUrl.trim())
    } catch {
        return false
    }

    if (parsed.protocol !== 'https:') return false
    if (parsed.username || parsed.password) return false

    const host = parsed.hostname.toLowerCase()
    return ALLOWED_BLOB_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix) && host.length > suffix.length)
}

export async function extractImageDimensions(buffer) {
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
        throw new Error('Buffer de imagen vacio')
    }

    const meta = await sharp(buffer).metadata()
    let width = meta?.width
    let height = meta?.height

    if (meta?.orientation && meta.orientation >= 5 && meta.orientation <= 8) {
        ;[width, height] = [height, width]
    }

    if (!Number.isInteger(width) || width <= 0 || !Number.isInteger(height) || height <= 0) {
        throw new Error('No se pudieron determinar dimensiones validas con Sharp')
    }

    return { width, height }
}

async function fetchImageBuffer(url) {
    if (!isAllowedStorageUrl(url)) {
        throw new Error(`URL fuera de los dominios permitidos de almacenamiento: ${url}`)
    }

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)

    try {
        const res = await fetch(url, {
            method: 'GET',
            redirect: 'error',
            signal: controller.signal
        })

        if (!res.ok) {
            throw new Error(`HTTP ${res.status} al descargar la imagen`)
        }

        const contentLengthHeader = res.headers.get('content-length')
        if (contentLengthHeader) {
            const declaredBytes = Number.parseInt(contentLengthHeader, 10)
            if (Number.isFinite(declaredBytes) && declaredBytes > MAX_IMAGE_BYTES) {
                throw new Error(`Archivo excede el limite permitido (${declaredBytes} bytes)`)
            }
        }

        const arrayBuffer = await res.arrayBuffer()
        const buffer = Buffer.from(arrayBuffer)

        if (buffer.length === 0) {
            throw new Error('Respuesta vacia al descargar la imagen')
        }
        if (buffer.length > MAX_IMAGE_BYTES) {
            throw new Error(`Archivo excede el limite permitido (${buffer.length} bytes)`)
        }

        return buffer
    } finally {
        clearTimeout(timer)
    }
}

function parseCliArgs(argv) {
    const hasDryRun = argv.includes('--dry-run')
    const hasApply = argv.includes('--apply')

    if (hasDryRun && hasApply) {
        throw new Error('No se pueden combinar --dry-run y --apply al mismo tiempo.')
    }

    const limitArg = argv.find((arg) => arg.startsWith('--limit='))
    let limit = null
    if (limitArg) {
        const parsed = Number.parseInt(limitArg.split('=')[1], 10)
        if (!Number.isFinite(parsed) || parsed < 1) {
            throw new Error('El parametro --limit debe ser un entero positivo.')
        }
        limit = parsed
    }

    return {
        mode: hasApply ? 'APPLY' : 'DRY_RUN',
        limit
    }
}

async function run() {
    const { mode, limit } = parseCliArgs(process.argv.slice(2))
    console.log(`[backfill-post-image-dimensions] Modo: ${mode}${limit ? ` | limit=${limit}` : ''}`)

    await connectMongoDB()

    const filter = buildBackfillFilter()
    const query = Post.find(filter)
        .select('_id imagen_url imagen_width imagen_height')
        .sort({ fecha_creacion: -1 })
    if (limit) {
        query.limit(limit)
    }

    const stats = {
        revisados: 0,
        actualizados: 0,
        omitidos: 0,
        fallidos: 0
    }

    const cursor = query.cursor()

    for await (const doc of cursor) {
        stats.revisados += 1
        const postId = String(doc._id)

        if (
            Number.isInteger(doc.imagen_width) &&
            doc.imagen_width > 0 &&
            Number.isInteger(doc.imagen_height) &&
            doc.imagen_height > 0
        ) {
            stats.omitidos += 1
            continue
        }

        if (!isAllowedStorageUrl(doc.imagen_url)) {
            stats.omitidos += 1
            console.warn(`[OMITIDO] Post ${postId}: URL no permitida o invalida`)
            continue
        }

        try {
            const buffer = await fetchImageBuffer(doc.imagen_url)
            const { width, height } = await extractImageDimensions(buffer)

            if (mode === 'DRY_RUN') {
                stats.actualizados += 1
                console.log(`[DRY_RUN] Post ${postId}: actualizaria imagen_width=${width}, imagen_height=${height}`)
                continue
            }

            const result = await Post.updateOne(
                { _id: doc._id, ...filter },
                { $set: { imagen_width: width, imagen_height: height } }
            )

            if (result.modifiedCount === 1) {
                stats.actualizados += 1
                console.log(`[APPLY] Post ${postId}: actualizado (${width}x${height})`)
            } else {
                stats.omitidos += 1
                console.log(`[OMITIDO] Post ${postId}: ya poseia dimensiones validas`)
            }
        } catch (error) {
            stats.fallidos += 1
            console.error(`[ERROR] Post ${postId}: ${error?.message || error}`)
        }
    }

    console.log('\n[backfill-post-image-dimensions] Resumen final:')
    console.log(JSON.stringify({ mode, ...stats }, null, 2))
}

const isDirectExecution =
    process.argv[1] &&
    path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))

if (isDirectExecution) {
    run()
        .catch((error) => {
            console.error('[backfill-post-image-dimensions] Error fatal:', error?.message || error)
            process.exitCode = 1
        })
        .finally(async () => {
            if (mongoose.connection.readyState !== 0) {
                await mongoose.disconnect()
            }
        })
}
