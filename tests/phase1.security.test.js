import test from 'node:test'
import assert from 'node:assert/strict'
import jwt from 'jsonwebtoken'
import mongoose from 'mongoose'

import redisClient, {
    setRedisFetchForTests,
    resetRedisCircuitForTests
} from '../config/redis.config.js'
import {
    createDistributedRateLimiter,
    resetLocalRateLimitStoreForTests
} from '../middlewares/rateLimit.middleware.js'
import { requireRole } from '../middlewares/role.middleware.js'
import { ipWhitelistMiddleware } from '../middlewares/ipAccess.middleware.js'
import authMiddleware from '../middlewares/auth.middleware.js'
import user_repository from '../repositories/user.repository.js'
import block_service from '../services/block.services.js'
import report_service from '../services/report.services.js'
import ENVIRONMENT from '../config/environment.config.js'

function createMockRes() {
    const headers = {}
    let statusCode = 200
    let body = null
    return {
        headers,
        get statusCode() { return statusCode },
        get body() { return body },
        setHeader(k, v) { headers[k] = v },
        status(code) {
            statusCode = code
            return this
        },
        send(payload) {
            body = payload
            return this
        }
    }
}

test('Redis client: opera con fetch mockeado y degrada con circuit breaker ante fallo', async () => {
    const prevUrl = process.env.UPSTASH_REDIS_REST_URL
    const prevToken = process.env.UPSTASH_REDIS_REST_TOKEN
    process.env.UPSTASH_REDIS_REST_URL = 'https://mock-upstash.example.com'
    process.env.UPSTASH_REDIS_REST_TOKEN = 'mock-token'
    resetRedisCircuitForTests()

    try {
        setRedisFetchForTests(async () => ({
            ok: true,
            status: 200,
            async json() { return { result: 'cached-value' } }
        }))

        const okRes = await redisClient.get('test:key')
        assert.equal(okRes.ok, true)
        assert.equal(okRes.value, 'cached-value')

        // Simular caida de Redis
        setRedisFetchForTests(async () => {
            throw new Error('ECONNREFUSED')
        })
        const failRes = await redisClient.get('test:key')
        assert.equal(failRes.ok, false)
        assert.equal(redisClient.isAvailable(), false)
    } finally {
        setRedisFetchForTests(null)
        resetRedisCircuitForTests()
        if (prevUrl === undefined) delete process.env.UPSTASH_REDIS_REST_URL
        else process.env.UPSTASH_REDIS_REST_URL = prevUrl
        if (prevToken === undefined) delete process.env.UPSTASH_REDIS_REST_TOKEN
        else process.env.UPSTASH_REDIS_REST_TOKEN = prevToken
    }
})

test('Rate limiting: bloquea con 429 y headers tras superar max en modo fallback local y protege por userId', async () => {
    const prevUrl = process.env.UPSTASH_REDIS_REST_URL
    const prevToken = process.env.UPSTASH_REDIS_REST_TOKEN
    const prevKvUrl = process.env.KV_REST_API_URL
    const prevKvToken = process.env.KV_REST_API_TOKEN
    delete process.env.UPSTASH_REDIS_REST_URL
    delete process.env.UPSTASH_REDIS_REST_TOKEN
    delete process.env.KV_REST_API_URL
    delete process.env.KV_REST_API_TOKEN
    resetLocalRateLimitStoreForTests()

    try {
        const limiter = createDistributedRateLimiter({
            prefix: 'test-rl',
            windowMs: 60_000,
            max: 2,
            keyBy: 'userOrIp'
        })

        // Mismo usuario cambiando de IP no puede evadir el limite
        for (let i = 1; i <= 2; i++) {
            let nextCalled = false
            const res = createMockRes()
            await limiter({ ip: `10.0.0.${i}`, user: { id: 'user-123' } }, res, () => { nextCalled = true })
            assert.equal(nextCalled, true)
            assert.equal(res.headers['RateLimit-Limit'], '2')
            assert.equal(res.headers['RateLimit-Remaining'], String(2 - i))
        }

        let nextCalled3 = false
        const res3 = createMockRes()
        await limiter({ ip: '10.0.0.99', user: { id: 'user-123' } }, res3, () => { nextCalled3 = true })
        assert.equal(nextCalled3, false)
        assert.equal(res3.statusCode, 429)
        assert.equal(res3.body.ok, false)
        assert.ok(res3.headers['Retry-After'])
    } finally {
        if (prevUrl !== undefined) process.env.UPSTASH_REDIS_REST_URL = prevUrl
        if (prevToken !== undefined) process.env.UPSTASH_REDIS_REST_TOKEN = prevToken
        if (prevKvUrl !== undefined) process.env.KV_REST_API_URL = prevKvUrl
        if (prevKvToken !== undefined) process.env.KV_REST_API_TOKEN = prevKvToken
    }
})

test('Rate limiting distribuido con Redis mockeado devuelve 429 al superar max', async () => {
    const prevUrl = process.env.UPSTASH_REDIS_REST_URL
    const prevToken = process.env.UPSTASH_REDIS_REST_TOKEN
    process.env.UPSTASH_REDIS_REST_URL = 'https://mock-upstash.example.com'
    process.env.UPSTASH_REDIS_REST_TOKEN = 'mock-token'
    resetRedisCircuitForTests()

    let counter = 0
    setRedisFetchForTests(async () => {
        counter += 1
        return {
            ok: true,
            status: 200,
            async json() {
                return [{ result: counter }, { result: 50000 }]
            }
        }
    })

    try {
        const limiter = createDistributedRateLimiter({
            prefix: 'test-redis-rl',
            windowMs: 60_000,
            max: 1,
            keyBy: 'ip'
        })

        let next1 = false
        await limiter({ ip: '1.2.3.4' }, createMockRes(), () => { next1 = true })
        assert.equal(next1, true)

        let next2 = false
        const res2 = createMockRes()
        await limiter({ ip: '1.2.3.4' }, res2, () => { next2 = true })
        assert.equal(next2, false)
        assert.equal(res2.statusCode, 429)
    } finally {
        setRedisFetchForTests(null)
        resetRedisCircuitForTests()
        if (prevUrl === undefined) delete process.env.UPSTASH_REDIS_REST_URL
        else process.env.UPSTASH_REDIS_REST_URL = prevUrl
        if (prevToken === undefined) delete process.env.UPSTASH_REDIS_REST_TOKEN
        else process.env.UPSTASH_REDIS_REST_TOKEN = prevToken
    }
})

test('JWT revocation: authMiddleware rechaza token con tv desactualizado y carga rol desde DB', async () => {
    const origGetAuthStatus = user_repository.getAuthStatusById
    const origSecret = ENVIRONMENT.JWT_SECRET_KEY
    ENVIRONMENT.JWT_SECRET_KEY = ENVIRONMENT.JWT_SECRET_KEY || 'test-secret-key-for-unit-test'

    const validId = new mongoose.Types.ObjectId().toString()
    const tokenV0 = jwt.sign(
        { id: validId, name: 'Test', email: 'test@example.com', tv: 0 },
        ENVIRONMENT.JWT_SECRET_KEY,
        { expiresIn: '1h' }
    )

    try {
        // Caso 1: token_version en DB incremento a 1 -> sesion revocada (401)
        user_repository.getAuthStatusById = async () => ({
            _id: validId,
            nombre: 'Test',
            email: 'test@example.com',
            activo: true,
            email_verificado: true,
            rol: 'user',
            token_version: 1
        })

        const resRevoked = createMockRes()
        let nextRevoked = false
        await authMiddleware(
            { headers: { authorization: `Bearer ${tokenV0}` } },
            resRevoked,
            () => { nextRevoked = true }
        )
        assert.equal(nextRevoked, false)
        assert.equal(resRevoked.statusCode, 401)

        // Caso 2: token_version coincide -> permitido y rol cargado desde DB
        user_repository.getAuthStatusById = async () => ({
            _id: validId,
            nombre: 'Mod',
            email: 'mod@example.com',
            activo: true,
            email_verificado: true,
            rol: 'moderator',
            token_version: 0
        })

        const reqOk = { headers: { authorization: `Bearer ${tokenV0}` } }
        let nextOk = false
        await authMiddleware(reqOk, createMockRes(), () => { nextOk = true })
        assert.equal(nextOk, true)
        assert.equal(reqOk.user.rol, 'moderator')
    } finally {
        user_repository.getAuthStatusById = origGetAuthStatus
        ENVIRONMENT.JWT_SECRET_KEY = origSecret
    }
})

test('requireRole: bloquea usuarios comunes con 403 y permite moderator/admin', () => {
    const mw = requireRole('moderator', 'admin')

    let errUser = null
    mw({ user: { id: '1', rol: 'user' } }, createMockRes(), (err) => { errUser = err })
    assert.ok(errUser)
    assert.equal(errUser.status, 403)

    let errMod = 'not-called'
    mw({ user: { id: '2', rol: 'moderator' } }, createMockRes(), (err) => { errMod = err ?? null })
    assert.equal(errMod, null)
})

test('ipWhitelistMiddleware: fail-closed en production cuando IP_WHITELIST esta vacia', () => {
    const prevEnv = process.env.NODE_ENV
    const prevWl = process.env.IP_WHITELIST
    process.env.NODE_ENV = 'production'
    process.env.IP_WHITELIST = ''

    try {
        let err = null
        ipWhitelistMiddleware({ ip: '1.2.3.4' }, createMockRes(), (e) => { err = e })
        assert.ok(err)
        assert.equal(err.status, 403)
    } finally {
        if (prevEnv === undefined) delete process.env.NODE_ENV
        else process.env.NODE_ENV = prevEnv
        if (prevWl === undefined) delete process.env.IP_WHITELIST
        else process.env.IP_WHITELIST = prevWl
    }
})

test('Bloqueos y denuncias: validan autobloqueo, autodenuncia y parametros invalidos', async () => {
    const id = new mongoose.Types.ObjectId().toString()
    await assert.rejects(() => block_service.blockUser(id, id), { status: 400 })
    await assert.rejects(() => report_service.createReport(id, {
        tipo_recurso: 'user',
        recurso_id: id,
        motivo: 'spam'
    }), { status: 400 })
    await assert.rejects(() => report_service.createReport(id, {
        tipo_recurso: 'invalid_type',
        recurso_id: id,
        motivo: 'spam'
    }), { status: 400 })
})

test('Matriz de permisos y jerarquia: moderador no puede desactivar ni revocar sesiones de admin, y admin no puede degradar al ultimo admin', async () => {
    const origGetAuthStatus = user_repository.getAuthStatusById
    const origCountAdmins = user_repository.countActiveAdmins

    const modId = new mongoose.Types.ObjectId().toString()
    const adminId = new mongoose.Types.ObjectId().toString()
    const otherAdminId = new mongoose.Types.ObjectId().toString()

    try {
        user_repository.getAuthStatusById = async () => ({
            _id: adminId,
            nombre: 'Root Admin',
            rol: 'admin',
            activo: true
        })

        // Moderador intenta desactivar a un admin -> 403
        await assert.rejects(
            () => report_service.deactivateUser(adminId, { id: modId, rol: 'moderator' }, 'test'),
            { status: 403 }
        )

        // Moderador intenta revocar sesiones de un admin -> 403
        await assert.rejects(
            () => report_service.revokeUserSessions(adminId, { id: modId, rol: 'moderator' }, 'test'),
            { status: 403 }
        )

        // Admin intenta degradar a otro admin -> 403 (jerarquia canActOnRole)
        user_repository.countActiveAdmins = async () => 1
        await assert.rejects(
            () => report_service.updateUserRole(adminId, { id: otherAdminId, rol: 'admin' }, 'user', 'test'),
            { status: 403 }
        )

        // Superadmin intenta degradar al ultimo admin activo -> 400
        await assert.rejects(
            () => report_service.updateUserRole(adminId, { id: otherAdminId, rol: 'superadmin' }, 'user', 'test'),
            { status: 400 }
        )

        // Solo admin puede pasar requireRole('admin')
        const adminOnly = requireRole('admin')
        let errMod = null
        adminOnly({ user: { id: modId, rol: 'moderator' } }, createMockRes(), (e) => { errMod = e })
        assert.ok(errMod)
        assert.equal(errMod.status, 403)

        let errAdmin = 'not-called'
        adminOnly({ user: { id: adminId, rol: 'admin' } }, createMockRes(), (e) => { errAdmin = e ?? null })
        assert.equal(errAdmin, null)
    } finally {
        user_repository.getAuthStatusById = origGetAuthStatus
        user_repository.countActiveAdmins = origCountAdmins
    }
})
