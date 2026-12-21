import test from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import storage_service, { isGifMagicBytes } from '../services/storage.services.js'

// GIF89a minimo valido de 1x1 pixel (2 frames animados)
const MINIMAL_GIF89A = Buffer.from(
    '47494638396101000100800000ffffff00000021ff0b4e45545343415045322e30030100000021f90404050000002c000000000100010000020244010021f90404050000002c00000000010001000002024c01003b',
    'hex'
)

test('Etapa 4.2: valida y optimiza JPEG, PNG y WebP reales a WebP con dimensiones reales', async () => {
    const jpegBuf = await sharp({
        create: { width: 80, height: 60, channels: 3, background: { r: 120, g: 50, b: 200 } }
    }).jpeg().toBuffer()

    const pngBuf = await sharp({
        create: { width: 100, height: 50, channels: 4, background: { r: 20, g: 180, b: 90, alpha: 1 } }
    }).png().toBuffer()

    const webpBuf = await sharp({
        create: { width: 64, height: 64, channels: 3, background: { r: 10, g: 10, b: 10 } }
    }).webp().toBuffer()

    for (const buf of [jpegBuf, pngBuf, webpBuf]) {
        const res = await storage_service.validateAndOptimizeImage(buf, { maxDimension: 1200, allowGif: true })
        assert.equal(res.type, 'image')
        assert.equal(res.mime_type, 'image/webp')
        assert.equal(res.ext, 'webp')
        assert.equal(res.animated, false)
        assert.ok(res.info.width > 0 && res.info.height > 0)
    }
})

test('Etapa 4.2: GIF animado real conserva sus bytes originales y animacion cuando allowGif=true, y se rechaza cuando allowGif=false', async () => {
    assert.equal(isGifMagicBytes(MINIMAL_GIF89A), true)

    // Avatares (allowGif: false) -> rechazado con 400
    await assert.rejects(
        () => storage_service.validateAndOptimizeImage(MINIMAL_GIF89A, { allowGif: false }),
        { status: 400 }
    )

    // Posts (allowGif: true) -> conserva buffer original sin convertir a WebP estatico
    const res = await storage_service.validateAndOptimizeImage(MINIMAL_GIF89A, { maxDimension: 1200, allowGif: true })
    assert.equal(res.type, 'gif')
    assert.equal(res.mime_type, 'image/gif')
    assert.equal(res.ext, 'gif')
    assert.equal(res.animated, true)
    assert.equal(Buffer.compare(res.data, MINIMAL_GIF89A), 0)
})

test('Etapa 4.2: rechaza archivos corruptos, vacios o con contenido falsificado', async () => {
    await assert.rejects(() => storage_service.validateAndOptimizeImage(Buffer.alloc(0), { allowGif: true }), { status: 400 })
    await assert.rejects(
        () => storage_service.validateAndOptimizeImage(Buffer.from('<html><script>alert(1)</script></html>'), { allowGif: true }),
        { status: 400 }
    )
    assert.equal(isGifMagicBytes(Buffer.from('not-a-gif')), false)
})
