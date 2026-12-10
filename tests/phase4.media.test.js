import test from 'node:test'
import assert from 'node:assert/strict'
import mongoose from 'mongoose'

import media_service, { normalizePostMedia } from '../services/media/media.services.js'
import { validateMediaIntentInput } from '../services/media/mediaProvider.interface.js'
import { setVercelBlobFetchForTests } from '../services/media/vercelBlob.provider.js'
import { setCloudflareStreamFetchForTests } from '../services/media/cloudflareStream.provider.js'
import media_upload_intent_repository from '../repositories/mediaUploadIntent.repository.js'

test('Media validation: rechaza tipos, MIME no autorizados y tamanos excesivos', () => {
    assert.throws(() => validateMediaIntentInput({ media_type: 'audio', mime_type: 'audio/mp3', size_bytes: 1000 }), { status: 400 })
    assert.throws(() => validateMediaIntentInput({ media_type: 'image', mime_type: 'image/svg+xml', size_bytes: 1000 }), { status: 400 })
    assert.throws(() => validateMediaIntentInput({ media_type: 'gif', mime_type: 'image/gif', size_bytes: 50 * 1024 * 1024 }), { status: 400 })
    assert.throws(() => validateMediaIntentInput({ media_type: 'video', mime_type: 'video/mp4', size_bytes: 500 * 1024 * 1024 }), { status: 400 })

    const okImg = validateMediaIntentInput({ media_type: 'image', mime_type: 'image/webp', size_bytes: 200_000 })
    assert.equal(okImg.rule.provider, 'vercel_blob')

    const okVid = validateMediaIntentInput({ media_type: 'video', mime_type: 'video/mp4', size_bytes: 10_000_000 })
    assert.equal(okVid.rule.provider, 'cloudflare_stream')
})

test('Media intent: autoriza video en Cloudflare Stream sin exponer credenciales y maneja fallo del proveedor', async () => {
    const origCreate = media_upload_intent_repository.create
    const prevAcc = process.env.CLOUDFLARE_ACCOUNT_ID
    const prevTok = process.env.CLOUDFLARE_STREAM_API_TOKEN
    process.env.CLOUDFLARE_ACCOUNT_ID = 'acc-test-123'
    process.env.CLOUDFLARE_STREAM_API_TOKEN = 'secret-cf-token'

    const userId = new mongoose.Types.ObjectId().toString()
    media_upload_intent_repository.create = async (data) => ({ ...data })

    try {
        setCloudflareStreamFetchForTests(async () => ({
            ok: true,
            status: 200,
            async json() {
                return {
                    success: true,
                    result: {
                        uid: 'cf-uid-999',
                        uploadURL: 'https://upload.videodelivery.net/direct-test'
                    }
                }
            }
        }))

        const res = await media_service.createUploadIntent(userId, {
            media_type: 'video',
            mime_type: 'video/mp4',
            size_bytes: 5_000_000
        })

        assert.equal(res.provider, 'cloudflare_stream')
        assert.equal(res.authorization.upload_url, 'https://upload.videodelivery.net/direct-test')
        assert.equal(JSON.stringify(res).includes('secret-cf-token'), false)

        // Fallo de red del proveedor -> 502
        setCloudflareStreamFetchForTests(async () => { throw new Error('network down') })
        await assert.rejects(
            () => media_service.createUploadIntent(userId, { media_type: 'video', mime_type: 'video/mp4', size_bytes: 1000 }),
            { status: 502 }
        )
    } finally {
        media_upload_intent_repository.create = origCreate
        setCloudflareStreamFetchForTests(null)
        if (prevAcc === undefined) delete process.env.CLOUDFLARE_ACCOUNT_ID
        else process.env.CLOUDFLARE_ACCOUNT_ID = prevAcc
        if (prevTok === undefined) delete process.env.CLOUDFLARE_STREAM_API_TOKEN
        else process.env.CLOUDFLARE_STREAM_API_TOKEN = prevTok
    }
})

test('Media confirmacion: valida propiedad (403), vencimiento (410), dominio Blob (400) y confirma archivo valido', async () => {
    const origFind = media_upload_intent_repository.findByUploadId
    const origUpdate = media_upload_intent_repository.updateByUploadId

    const ownerId = new mongoose.Types.ObjectId().toString()
    const otherId = new mongoose.Types.ObjectId().toString()

    media_upload_intent_repository.updateByUploadId = async (_id, update) => ({ ...update })

    try {
        // 1. Otro usuario -> 403
        media_upload_intent_repository.findByUploadId = async () => ({
            upload_id: 'u-1',
            fk_id_usuario: ownerId,
            provider: 'vercel_blob',
            media_type: 'image',
            mime_type: 'image/webp',
            max_size_bytes: 10_000_000,
            declared_size_bytes: 50_000,
            estado: 'authorized',
            expires_at: new Date(Date.now() + 60_000)
        })
        await assert.rejects(
            () => media_service.confirmUploadIntent(otherId, 'u-1', { url: 'https://abc.public.blob.vercel-storage.com/a.webp' }),
            { status: 403 }
        )

        // 2. Vencida -> 410
        media_upload_intent_repository.findByUploadId = async () => ({
            upload_id: 'u-exp',
            fk_id_usuario: ownerId,
            provider: 'vercel_blob',
            media_type: 'image',
            mime_type: 'image/webp',
            max_size_bytes: 10_000_000,
            declared_size_bytes: 50_000,
            estado: 'authorized',
            expires_at: new Date(Date.now() - 1000)
        })
        await assert.rejects(
            () => media_service.confirmUploadIntent(ownerId, 'u-exp', { url: 'https://abc.public.blob.vercel-storage.com/a.webp' }),
            { status: 410 }
        )

        // 3. Dominio no confiable -> 400
        media_upload_intent_repository.findByUploadId = async () => ({
            upload_id: 'u-2',
            fk_id_usuario: ownerId,
            provider: 'vercel_blob',
            media_type: 'image',
            mime_type: 'image/webp',
            max_size_bytes: 10_000_000,
            declared_size_bytes: 50_000,
            estado: 'authorized',
            expires_at: new Date(Date.now() + 60_000)
        })
        await assert.rejects(
            () => media_service.confirmUploadIntent(ownerId, 'u-2', { url: 'https://evil.example.com/fake.webp' }),
            { status: 400 }
        )

        // 4. HEAD valido en Blob -> ready
        setVercelBlobFetchForTests(async () => ({
            ok: true,
            status: 200,
            headers: new Headers({ 'content-type': 'image/webp', 'content-length': '45000' })
        }))
        const confirmed = await media_service.confirmUploadIntent(ownerId, 'u-2', {
            url: 'https://abc.public.blob.vercel-storage.com/media/image/u-2.webp',
            width: 1200,
            height: 675
        })
        assert.equal(confirmed.estado, 'ready')
        assert.equal(confirmed.size_bytes, 45000)
        assert.equal(confirmed.aspect_ratio, 1.7778)
    } finally {
        media_upload_intent_repository.findByUploadId = origFind
        media_upload_intent_repository.updateByUploadId = origUpdate
        setVercelBlobFetchForTests(null)
    }
})

test('Media attachment: impide reutilizacion de un upload_id ya adjuntado (409)', async () => {
    const origFindMany = media_upload_intent_repository.findByUploadIds
    const ownerId = new mongoose.Types.ObjectId().toString()

    media_upload_intent_repository.findByUploadIds = async () => ([{
        upload_id: 'u-used',
        fk_id_usuario: ownerId,
        provider: 'vercel_blob',
        media_type: 'image',
        mime_type: 'image/webp',
        estado: 'attached',
        fk_id_publicacion: new mongoose.Types.ObjectId(),
        expires_at: new Date(Date.now() + 60_000)
    }])

    try {
        await assert.rejects(
            () => media_service.validateIntentsForPostAttachment(ownerId, ['u-used']),
            { status: 409 }
        )
    } finally {
        media_upload_intent_repository.findByUploadIds = origFindMany
    }
})

test('Compatibilidad retroactiva: normalizePostMedia soporta imagen_url, imagenes[] y media[]', () => {
    const legacySingle = normalizePostMedia({
        imagen_url: 'https://blob.test/old.webp',
        imagen_width: 800,
        imagen_height: 600
    })
    assert.equal(legacySingle.length, 1)
    assert.equal(legacySingle[0].type, 'image')
    assert.equal(legacySingle[0].url, 'https://blob.test/old.webp')

    const legacyCarousel = normalizePostMedia({
        imagenes: [
            { url: 'https://blob.test/1.webp', width: 1000, height: 1000 },
            { url: 'https://blob.test/2.webp', width: 1200, height: 675 }
        ]
    })
    assert.equal(legacyCarousel.length, 2)
    assert.equal(legacyCarousel[1].order, 1)

    const modern = normalizePostMedia({
        media: [{ type: 'video', url: 'https://stream.test/hls.m3u8', order: 0, provider: 'cloudflare_stream' }]
    })
    assert.equal(modern.length, 1)
    assert.equal(modern[0].type, 'video')
})
