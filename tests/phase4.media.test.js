import test from 'node:test'
import assert from 'node:assert/strict'
import mongoose from 'mongoose'

import media_service, { normalizePostMedia } from '../services/media/media.services.js'
import {
    validateMediaIntentInput,
    estimateVideoTransformations,
    estimateTotalCredits
} from '../services/media/mediaProvider.interface.js'
import { setVercelBlobFetchForTests } from '../services/media/vercelBlob.provider.js'
import {
    setCloudinaryFetchForTests,
    generateCloudinarySignature
} from '../services/media/cloudinary.provider.js'
import media_upload_intent_repository from '../repositories/mediaUploadIntent.repository.js'
import media_usage_budget_repository from '../repositories/mediaUsageBudget.repository.js'
import ENVIRONMENT from '../config/environment.config.js'

test('Media validation: rechaza tipos, MIME no autorizados y tamanos > 50 MB para video', () => {
    assert.throws(() => validateMediaIntentInput({ media_type: 'audio', mime_type: 'audio/mp3', size_bytes: 1000 }), { status: 400 })
    assert.throws(() => validateMediaIntentInput({ media_type: 'image', mime_type: 'image/svg+xml', size_bytes: 1000 }), { status: 400 })
    assert.throws(() => validateMediaIntentInput({ media_type: 'gif', mime_type: 'image/gif', size_bytes: 50 * 1024 * 1024 }), { status: 400 })
    assert.throws(() => validateMediaIntentInput({ media_type: 'video', mime_type: 'video/mp4', size_bytes: 51 * 1024 * 1024 }), { status: 400 })

    const okImg = validateMediaIntentInput({ media_type: 'image', mime_type: 'image/webp', size_bytes: 200_000 })
    assert.equal(okImg.rule.provider, 'vercel_blob')

    const okVid = validateMediaIntentInput({ media_type: 'video', mime_type: 'video/mp4', size_bytes: 10 * 1024 * 1024 })
    assert.equal(okVid.rule.provider, 'cloudinary')
})

test('Cloudinary signature: genera firma SHA-1 determinista y nunca expone API_SECRET', () => {
    const sig1 = generateCloudinarySignature({ folder: 'loop/videos', public_id: 'vid_1', timestamp: 1700000000 }, 'my-secret')
    const sig2 = generateCloudinarySignature({ timestamp: 1700000000, public_id: 'vid_1', folder: 'loop/videos' }, 'my-secret')
    assert.equal(sig1, sig2)
    assert.equal(sig1.length, 40)
})

test('Cloudinary intent: autoriza video firmado sin exponer API_SECRET, controla cuota 30d (429) y presupuesto global (503)', async () => {
    const origCreate = media_upload_intent_repository.create
    const origCount30d = media_upload_intent_repository.countRecentVideoIntentsByUser
    const origReserve = media_usage_budget_repository.reserveCapacityAtomically
    const origRelease = media_usage_budget_repository.releaseReservation
    const origBlocked = media_usage_budget_repository.recordBlockedEvent
    const origAlert = media_usage_budget_repository.recordAlertThreshold

    const prevCloud = process.env.CLOUDINARY_CLOUD_NAME
    const prevKey = process.env.CLOUDINARY_API_KEY
    const prevSecret = process.env.CLOUDINARY_API_SECRET
    const prevEnvSecret = ENVIRONMENT.CLOUDINARY_API_SECRET

    process.env.CLOUDINARY_CLOUD_NAME = 'loop-demo'
    process.env.CLOUDINARY_API_KEY = 'key-123'
    process.env.CLOUDINARY_API_SECRET = 'super-secret-do-not-leak'

    const userId = new mongoose.Types.ObjectId().toString()
    let releasedBytes = 0
    const blockedReasons = []

    media_upload_intent_repository.create = async (data) => ({ ...data })
    media_usage_budget_repository.recordBlockedEvent = async (reason) => { blockedReasons.push(reason) }
    media_usage_budget_repository.recordAlertThreshold = async () => {}
    media_usage_budget_repository.releaseReservation = async (b) => { releasedBytes += b }

    try {
        // 1. Autorizacion valida
        media_upload_intent_repository.countRecentVideoIntentsByUser = async () => 0
        media_usage_budget_repository.reserveCapacityAtomically = async (b) => ({ stored_bytes: 0, reserved_bytes: b, alerts_triggered: [] })

        const res = await media_service.createUploadIntent(userId, {
            media_type: 'video',
            mime_type: 'video/mp4',
            size_bytes: 5_000_000
        })

        assert.equal(res.provider, 'cloudinary')
        assert.equal(res.authorization.upload_method, 'cloudinary_signed_upload')
        assert.equal(res.authorization.cloud_name, 'loop-demo')
        assert.equal(res.authorization.api_key, 'key-123')
        assert.ok(res.authorization.signature)
        assert.equal(JSON.stringify(res).includes('super-secret-do-not-leak'), false)

        // 2. Cuota 30 dias alcanzada -> 429
        media_upload_intent_repository.countRecentVideoIntentsByUser = async () => 5
        await assert.rejects(
            () => media_service.createUploadIntent(userId, { media_type: 'video', mime_type: 'video/mp4', size_bytes: 1_000_000 }),
            { status: 429 }
        )

        // 3. Presupuesto global 3 GB alcanzado -> 503
        media_upload_intent_repository.countRecentVideoIntentsByUser = async () => 0
        media_usage_budget_repository.reserveCapacityAtomically = async () => null
        await assert.rejects(
            () => media_service.createUploadIntent(userId, { media_type: 'video', mime_type: 'video/mp4', size_bytes: 1_000_000 }),
            { status: 503 }
        )
        assert.ok(blockedReasons.includes('global_budget_or_credits_reached'))

        // 4. Cloudinary no configurado -> 503 y libera la reserva atomica
        delete process.env.CLOUDINARY_API_SECRET
        ENVIRONMENT.CLOUDINARY_API_SECRET = undefined
        media_usage_budget_repository.reserveCapacityAtomically = async (b) => ({ stored_bytes: 0, reserved_bytes: b, alerts_triggered: [] })
        await assert.rejects(
            () => media_service.createUploadIntent(userId, { media_type: 'video', mime_type: 'video/mp4', size_bytes: 2_000_000 }),
            { status: 503 }
        )
        assert.equal(releasedBytes, 2_000_000)
    } finally {
        media_upload_intent_repository.create = origCreate
        media_upload_intent_repository.countRecentVideoIntentsByUser = origCount30d
        media_usage_budget_repository.reserveCapacityAtomically = origReserve
        media_usage_budget_repository.releaseReservation = origRelease
        media_usage_budget_repository.recordBlockedEvent = origBlocked
        media_usage_budget_repository.recordAlertThreshold = origAlert
        if (prevCloud === undefined) delete process.env.CLOUDINARY_CLOUD_NAME
        else process.env.CLOUDINARY_CLOUD_NAME = prevCloud
        if (prevKey === undefined) delete process.env.CLOUDINARY_API_KEY
        else process.env.CLOUDINARY_API_KEY = prevKey
        if (prevSecret === undefined) delete process.env.CLOUDINARY_API_SECRET
        else process.env.CLOUDINARY_API_SECRET = prevSecret
        ENVIRONMENT.CLOUDINARY_API_SECRET = prevEnvSecret
    }
})

test('Cloudinary confirmacion (mock): verifica recurso real, rechaza duracion > 180s y genera poster + HLS', async () => {
    const origFind = media_upload_intent_repository.findByUploadId
    const origUpdate = media_upload_intent_repository.updateByUploadId
    const origCommit = media_usage_budget_repository.commitReservation

    const prevCloud = process.env.CLOUDINARY_CLOUD_NAME
    const prevKey = process.env.CLOUDINARY_API_KEY
    const prevSecret = process.env.CLOUDINARY_API_SECRET
    const prevEnvSecret = ENVIRONMENT.CLOUDINARY_API_SECRET
    process.env.CLOUDINARY_CLOUD_NAME = 'loop-demo'
    process.env.CLOUDINARY_API_KEY = 'key-123'
    process.env.CLOUDINARY_API_SECRET = 'sec-123'

    const ownerId = new mongoose.Types.ObjectId().toString()
    let committed = false
    media_upload_intent_repository.updateByUploadId = async (_id, update) => ({ ...update })
    media_usage_budget_repository.commitReservation = async () => { committed = true }
    media_upload_intent_repository.findByUploadId = async () => ({
        upload_id: 'v-1',
        fk_id_usuario: ownerId,
        provider: 'cloudinary',
        media_type: 'video',
        mime_type: 'video/mp4',
        max_size_bytes: 50 * 1024 * 1024,
        declared_size_bytes: 4_000_000,
        provider_asset_id: 'loop/videos/vid_v-1',
        estado: 'authorized',
        expires_at: new Date(Date.now() + 60_000)
    })

    try {
        // 1. Duracion > 180s -> 400
        setCloudinaryFetchForTests(async () => ({
            ok: true,
            status: 200,
            async json() {
                return {
                    public_id: 'loop/videos/vid_v-1',
                    resource_type: 'video',
                    secure_url: 'https://res.cloudinary.com/loop-demo/video/upload/loop/videos/vid_v-1.mp4',
                    bytes: 4_000_000,
                    duration: 240,
                    width: 1920,
                    height: 1080
                }
            }
        }))
        await assert.rejects(() => media_service.confirmUploadIntent(ownerId, 'v-1'), { status: 400 })

        // 2. Video valido -> ready + poster + HLS + commitReservation
        setCloudinaryFetchForTests(async () => ({
            ok: true,
            status: 200,
            async json() {
                return {
                    public_id: 'loop/videos/vid_v-1',
                    asset_id: 'asset-xyz',
                    resource_type: 'video',
                    format: 'mp4',
                    secure_url: 'https://res.cloudinary.com/loop-demo/video/upload/loop/videos/vid_v-1.mp4',
                    bytes: 3_800_000,
                    duration: 45,
                    width: 1920,
                    height: 1080
                }
            }
        }))
        const confirmed = await media_service.confirmUploadIntent(ownerId, 'v-1')
        assert.equal(confirmed.estado, 'ready')
        assert.equal(confirmed.duration, 45)
        assert.equal(confirmed.aspect_ratio, 1.7778)
        assert.ok(confirmed.poster_url.includes('/so_0/'))
        assert.ok(confirmed.playback_hls_url.includes('/sp_auto/'))
        assert.equal(committed, true)
    } finally {
        media_upload_intent_repository.findByUploadId = origFind
        media_upload_intent_repository.updateByUploadId = origUpdate
        media_usage_budget_repository.commitReservation = origCommit
        setCloudinaryFetchForTests(null)
        if (prevCloud === undefined) delete process.env.CLOUDINARY_CLOUD_NAME
        else process.env.CLOUDINARY_CLOUD_NAME = prevCloud
        if (prevKey === undefined) delete process.env.CLOUDINARY_API_KEY
        else process.env.CLOUDINARY_API_KEY = prevKey
        if (prevSecret === undefined) delete process.env.CLOUDINARY_API_SECRET
        else process.env.CLOUDINARY_API_SECRET = prevSecret
        ENVIRONMENT.CLOUDINARY_API_SECRET = prevEnvSecret
    }
})

test('Vercel Blob confirmacion + propiedad (403) + vencimiento (410) + prevencion de reutilizacion (409)', async () => {
    const origFind = media_upload_intent_repository.findByUploadId
    const origFindMany = media_upload_intent_repository.findByUploadIds
    const origUpdate = media_upload_intent_repository.updateByUploadId

    const ownerId = new mongoose.Types.ObjectId().toString()
    const otherId = new mongoose.Types.ObjectId().toString()
    media_upload_intent_repository.updateByUploadId = async (_id, update) => ({ ...update })

    try {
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

        setVercelBlobFetchForTests(async () => ({
            ok: true,
            status: 200,
            headers: new Headers({ 'content-type': 'image/webp', 'content-length': '45000' })
        }))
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
        await assert.rejects(() => media_service.validateIntentsForPostAttachment(ownerId, ['u-used']), { status: 409 })
    } finally {
        media_upload_intent_repository.findByUploadId = origFind
        media_upload_intent_repository.findByUploadIds = origFindMany
        media_upload_intent_repository.updateByUploadId = origUpdate
        setVercelBlobFetchForTests(null)
    }
})

test('Compatibilidad retroactiva: normalizePostMedia soporta imagen_url, imagenes[] y media[] con Cloudinary', () => {
    const legacy = normalizePostMedia({ imagen_url: 'https://blob.test/old.webp', imagen_width: 800, imagen_height: 600 })
    assert.equal(legacy.length, 1)
    assert.equal(legacy[0].provider, 'vercel_blob')

    const modern = normalizePostMedia({
        media: [{ type: 'video', url: 'https://res.cloudinary.com/loop/video/upload/v1.mp4', order: 0, provider: 'cloudinary' }]
    })
    assert.equal(modern.length, 1)
    assert.equal(modern[0].provider, 'cloudinary')
})

test('Formula de creditos Cloudinary: estima 30s, 60s y 180s con 8 transf/s + 1 poster', () => {
    assert.equal(estimateVideoTransformations(30), 241)
    assert.equal(estimateVideoTransformations(60), 481)
    assert.equal(estimateVideoTransformations(180), 1441)

    const credits180 = estimateTotalCredits({
        stored_bytes: 50 * 1024 * 1024,
        estimated_transformations: 1441,
        estimated_bandwidth_bytes: 500 * 1024 * 1024
    })
    assert.equal(credits180.transformation_credits, 1.441)
    assert.ok(credits180.total_estimated_credits > 1.9)
})

test('Limpieza idempotente, concurrencia, fallo Cloudinary, fallo MongoDB y reintento (mock)', async () => {
    const origFindById = media_upload_intent_repository.findByUploadId
    const origUpdateById = media_upload_intent_repository.updateByUploadId
    const origFindExp = media_upload_intent_repository.findExpiredAuthorizedVideoIntents
    const origClaimExp = media_upload_intent_repository.claimExpiredIntentAtomically
    const origClaimRel = media_upload_intent_repository.claimBudgetReleaseAtomically
    const origRelease = media_usage_budget_repository.releaseReservation
    const origRecordDel = media_usage_budget_repository.recordDeletion

    const prevCloud = process.env.CLOUDINARY_CLOUD_NAME
    const prevKey = process.env.CLOUDINARY_API_KEY
    const prevSecret = process.env.CLOUDINARY_API_SECRET
    const prevEnvSecret = ENVIRONMENT.CLOUDINARY_API_SECRET
    process.env.CLOUDINARY_CLOUD_NAME = 'loop-demo'
    process.env.CLOUDINARY_API_KEY = 'key-123'
    process.env.CLOUDINARY_API_SECRET = 'sec-123'

    let releaseCalls = 0
    let deletionCalls = 0
    let budgetReleasedFlag = false
    let expClaimed = false
    let cloudDeleteCalls = 0

    media_usage_budget_repository.releaseReservation = async () => { releaseCalls += 1 }
    media_upload_intent_repository.updateByUploadId = async (_id, patch) => {
        if (patch.budget_released === false) budgetReleasedFlag = false
        return { upload_id: 'del-1', budget_released: budgetReleasedFlag }
    }
    media_upload_intent_repository.findByUploadId = async () => ({
        upload_id: 'del-1',
        provider: 'cloudinary',
        provider_asset_id: 'loop/videos/vid_del-1',
        size_bytes: 4_000_000,
        duration: 30,
        budget_released: budgetReleasedFlag
    })
    media_upload_intent_repository.claimBudgetReleaseAtomically = async () => {
        if (budgetReleasedFlag) return null
        budgetReleasedFlag = true
        return { upload_id: 'del-1', provider: 'cloudinary', size_bytes: 4_000_000, duration: 30, provider_asset_id: 'loop/videos/vid_del-1' }
    }

    try {
        // 1. Fallo de Cloudinary -> NO marca budget_released ni llama a recordDeletion
        setCloudinaryFetchForTests(async () => ({ ok: false, status: 500 }))
        media_usage_budget_repository.recordDeletion = async () => { deletionCalls += 1 }
        await assert.rejects(() => media_service.deleteVideoAssetAndReleaseBudget('del-1'), { status: 502 })
        assert.equal(budgetReleasedFlag, false)
        assert.equal(deletionCalls, 0)

        // 2. Cloudinary OK pero MongoDB recordDeletion falla -> revierte budget_released a false y permite reintento
        setCloudinaryFetchForTests(async () => {
            cloudDeleteCalls += 1
            return { ok: true, status: 200 }
        })
        media_usage_budget_repository.recordDeletion = async () => { throw new Error('Mongo write failed') }
        await assert.rejects(() => media_service.deleteVideoAssetAndReleaseBudget('del-1'), { message: 'Mongo write failed' })
        assert.equal(budgetReleasedFlag, false)

        // 3. Reintento exitoso y segunda llamada idempotente (no duplica liberacion)
        media_usage_budget_repository.recordDeletion = async () => { deletionCalls += 1 }
        const retryRes = await media_service.deleteVideoAssetAndReleaseBudget('del-1')
        const duplicateRes = await media_service.deleteVideoAssetAndReleaseBudget('del-1')
        assert.equal(retryRes.released, true)
        assert.equal(duplicateRes.released, false)
        assert.equal(deletionCalls, 1)

        // 4. Dos limpiezas concurrentes sobre la misma intencion vencida + archivo adjunto ignorado
        media_upload_intent_repository.findExpiredAuthorizedVideoIntents = async () => ([
            { upload_id: 'exp-1', provider: 'cloudinary', provider_asset_id: 'loop/videos/vid_exp-1', fk_id_publicacion: null },
            { upload_id: 'attached-1', provider: 'cloudinary', provider_asset_id: 'loop/videos/vid_att', fk_id_publicacion: new mongoose.Types.ObjectId() }
        ])
        media_upload_intent_repository.claimExpiredIntentAtomically = async () => {
            if (expClaimed) return null
            expClaimed = true
            return { upload_id: 'exp-1', provider: 'cloudinary', declared_size_bytes: 5_000_000, reserved_transformations: 1441 }
        }

        const [c1, c2] = await Promise.all([
            media_service.cleanupExpiredVideoIntents(),
            media_service.cleanupExpiredVideoIntents()
        ])
        assert.equal(c1.cleaned + c2.cleaned, 1)
        assert.equal(releaseCalls, 1)
        assert.ok(cloudDeleteCalls >= 1)
    } finally {
        media_upload_intent_repository.findByUploadId = origFindById
        media_upload_intent_repository.updateByUploadId = origUpdateById
        media_upload_intent_repository.findExpiredAuthorizedVideoIntents = origFindExp
        media_upload_intent_repository.claimExpiredIntentAtomically = origClaimExp
        media_upload_intent_repository.claimBudgetReleaseAtomically = origClaimRel
        media_usage_budget_repository.releaseReservation = origRelease
        media_usage_budget_repository.recordDeletion = origRecordDel
        setCloudinaryFetchForTests(null)
        if (prevCloud === undefined) delete process.env.CLOUDINARY_CLOUD_NAME
        else process.env.CLOUDINARY_CLOUD_NAME = prevCloud
        if (prevKey === undefined) delete process.env.CLOUDINARY_API_KEY
        else process.env.CLOUDINARY_API_KEY = prevKey
        if (prevSecret === undefined) delete process.env.CLOUDINARY_API_SECRET
        else process.env.CLOUDINARY_API_SECRET = prevSecret
        ENVIRONMENT.CLOUDINARY_API_SECRET = prevEnvSecret
    }
})

test('Post + Video: rechaza mezclar imagenes y video en una misma publicacion (400)', async () => {
    const { default: post_service } = await import('../services/post.services.js')
    const userId = new mongoose.Types.ObjectId().toString()
    await assert.rejects(
        () => post_service.create(userId, 'hola', null, [{ buffer: Buffer.from('x') }], { mediaUploadIds: ['vid-1'] }),
        { status: 400 }
    )
})
