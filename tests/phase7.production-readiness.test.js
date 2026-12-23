import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import express from 'express'
import errorHandlerMiddleware from '../middlewares/error.middleware.js'

function createMockResponse() {
    return {
        statusCode: 200,
        body: null,
        status(code) { this.statusCode = code; return this },
        send(payload) { this.body = payload; return this }
    }
}

test('errorHandlerMiddleware: nunca expone stack traces en errores 500 y maneja 413/400 limpiamente', () => {
    const res500 = createMockResponse()
    errorHandlerMiddleware(new Error('Sensitive DB error with secret path'), {}, res500, () => {})
    assert.equal(res500.statusCode, 500)
    assert.equal(res500.body.message, 'Internal server error')
    assert.equal(res500.body.stack, undefined)

    const res413 = createMockResponse()
    const tooLargeErr = Object.assign(new Error('request entity too large'), { type: 'entity.too.large', status: 413 })
    errorHandlerMiddleware(tooLargeErr, {}, res413, () => {})
    assert.equal(res413.statusCode, 413)
    assert.equal(res413.body.ok, false)

    const res400 = createMockResponse()
    const syntaxErr = Object.assign(new SyntaxError('Unexpected token'), { status: 400, body: '{bad' })
    errorHandlerMiddleware(syntaxErr, {}, res400, () => {})
    assert.equal(res400.statusCode, 400)
    assert.equal(res400.body.ok, false)
})

test('Prueba de carga local aislada (10, 25 y 50 requests concurrentes): p50/p95/p99, throughput y 0% errores', async () => {
    const app = express()
    app.use(express.json({ limit: '256kb' }))
    app.get('/health', (_req, res) => res.status(200).json({ ok: true, ts: Date.now() }))
    app.use(errorHandlerMiddleware)

    const server = http.createServer(app)
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    const { port } = server.address()

    const levels = [10, 25, 50]
    const metrics = []

    try {
        for (const concurrency of levels) {
            const memBefore = process.memoryUsage().heapUsed
            const t0 = performance.now()
            const latencies = []
            let errors = 0

            await Promise.all(
                Array.from({ length: concurrency }, async () => {
                    const reqStart = performance.now()
                    try {
                        const res = await fetch(`http://127.0.0.1:${port}/health`)
                        if (res.status !== 200) errors += 1
                        await res.json()
                    } catch {
                        errors += 1
                    }
                    latencies.push(performance.now() - reqStart)
                })
            )

            const totalMs = performance.now() - t0
            latencies.sort((a, b) => a - b)
            const p50 = latencies[Math.floor(latencies.length * 0.5)] || 0
            const p95 = latencies[Math.floor(latencies.length * 0.95)] || 0
            const p99 = latencies[Math.floor(latencies.length * 0.99)] || 0
            const rps = Number(((concurrency / totalMs) * 1000).toFixed(1))
            const memDeltaKb = Number(((process.memoryUsage().heapUsed - memBefore) / 1024).toFixed(1))

            metrics.push({ concurrency, p50: Number(p50.toFixed(2)), p95: Number(p95.toFixed(2)), p99: Number(p99.toFixed(2)), rps, errors, memDeltaKb })
            assert.equal(errors, 0)
        }
        console.log('[LocalLoadBenchmark]', JSON.stringify(metrics))
    } finally {
        await new Promise((resolve) => server.close(resolve))
    }
})

import { CURRENT_LEGAL_VERSIONS, buildLegalAcceptanceRecord, hasAcceptedCurrentLegal } from '../utils/legal.util.js'

test('Legal acceptance: registra versiones vigentes y detecta usuarios sin aceptacion actualizada', () => {
    const record = buildLegalAcceptanceRecord()
    assert.equal(record.terms_version, CURRENT_LEGAL_VERSIONS.terms)
    assert.equal(record.privacy_version, CURRENT_LEGAL_VERSIONS.privacy)
    assert.ok(record.accepted_at instanceof Date)

    assert.equal(hasAcceptedCurrentLegal({ legal_acceptance: record }), true)
    assert.equal(hasAcceptedCurrentLegal({ legal_acceptance: { terms_version: '0.9.0', privacy_version: '1.0.0', accepted_at: new Date() } }), false)
    assert.equal(hasAcceptedCurrentLegal({}), false)
})
