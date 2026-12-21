import test from 'node:test'
import assert from 'node:assert/strict'
import jwt from 'jsonwebtoken'
import mongoose from 'mongoose'

import ENVIRONMENT from '../config/environment.config.js'
import User from '../models/user.model.js'
import user_repository from '../repositories/user.repository.js'
import authMiddleware from '../middlewares/auth.middleware.js'
import { authenticateSocket } from '../config/socket.config.js'
import auth_service from '../services/auth.services.js'
import follow_service from '../services/follow.services.js'
import { resolveMentionsFromContent } from '../utils/mentions.util.js'
import { cleanupExpiredUnverifiedAccounts } from '../services/unverifiedAccountCleanup.services.js'
import { verifyTurnstileToken, setTurnstileFetchForTests } from '../services/turnstile.services.js'
import mailer_transporter from '../config/mailer.config.js'
import redisClient, {
    setRedisFetchForTests,
    resetRedisCircuitForTests
} from '../config/redis.config.js'

function createMockRes() {
    let statusCode = 200
    let body = null
    return {
        get statusCode() { return statusCode },
        get body() { return body },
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

test('Visibilidad publica (unit): user_repository exige activo: true y email_verificado: true en listados, busquedas, perfiles y menciones', async () => {
    const origFind = User.find
    const origFindOne = User.findOne
    const origCount = User.countDocuments
    const capturedQueries = []

    const makeChain = (value) => ({
        select() { return this },
        sort() { return this },
        skip() { return this },
        limit() { return this },
        lean: async () => value
    })

    User.find = (filter) => {
        capturedQueries.push({ op: 'find', filter })
        return makeChain([])
    }
    User.findOne = (filter) => {
        capturedQueries.push({ op: 'findOne', filter })
        return {
            select: async () => null
        }
    }
    User.countDocuments = async (filter) => {
        capturedQueries.push({ op: 'countDocuments', filter })
        return 0
    }

    try {
        await user_repository.get({ q: 'pepe' })
        await user_repository.searchPublicUsers('pepe', 5)
        await user_repository.getBySearchTerm('pepe')
        await user_repository.getPublicProfileById(new mongoose.Types.ObjectId())
        await user_repository.getActiveByUsernames(['pepe'])

        assert.equal(capturedQueries.length, 6)
        for (const q of capturedQueries) {
            assert.equal(q.filter.activo, true)
            assert.equal(q.filter.email_verificado, true)
        }
    } finally {
        User.find = origFind
        User.findOne = origFindOne
        User.countDocuments = origCount
    }
})

test('Menciones y follow (unit): usuario no verificado no puede ser mencionado ni seguido; usuario verificado si', async () => {
    const origGetActiveByUsernames = user_repository.getActiveByUsernames
    const origGetPublicById = user_repository.getPublicById

    const verifiedId = new mongoose.Types.ObjectId()
    const unverifiedId = new mongoose.Types.ObjectId()
    const followerId = new mongoose.Types.ObjectId()

    user_repository.getActiveByUsernames = async (usernames) => {
        // Simula el filtro activo: true, email_verificado: true
        const catalog = [
            { _id: verifiedId, nombre: 'Ana', username: 'ana_ok', activo: true, email_verificado: true },
            { _id: unverifiedId, nombre: 'Pepe', username: 'pepe', activo: true, email_verificado: false }
        ]
        return catalog.filter((u) => usernames.includes(u.username) && u.activo && u.email_verificado)
    }

    user_repository.getPublicById = async (id) => {
        if (String(id) === String(unverifiedId)) {
            return { _id: unverifiedId, nombre: 'Pepe', activo: true, email_verificado: false }
        }
        return { _id: verifiedId, nombre: 'Ana', activo: true, email_verificado: true }
    }

    try {
        const mentions = await resolveMentionsFromContent('Hola @ana_ok y @pepe')
        assert.equal(mentions.length, 1)
        assert.equal(mentions[0].username_al_mencionar, 'ana_ok')

        await assert.rejects(
            () => follow_service.followUser(String(followerId), String(unverifiedId)),
            { status: 404 }
        )
    } finally {
        user_repository.getActiveByUsernames = origGetActiveByUsernames
        user_repository.getPublicById = origGetPublicById
    }
})

test('Defensa en profundidad authMiddleware (unit): rechaza JWT de cuenta no verificada o inactiva y permite verificada', async () => {
    const origGetAuthStatusById = user_repository.getAuthStatusById
    const userId = new mongoose.Types.ObjectId()
    const token = jwt.sign(
        { id: String(userId), name: 'Test', email: 'test@example.com', tv: 0 },
        ENVIRONMENT.JWT_SECRET_KEY,
        { expiresIn: '1h' }
    )

    try {
        // 1. No verificado -> 401
        user_repository.getAuthStatusById = async () => ({
            _id: userId,
            nombre: 'Pepe',
            email: 'pepe@example.com',
            activo: true,
            email_verificado: false,
            rol: 'user',
            token_version: 0
        })

        let nextCalled = false
        const resUnverified = createMockRes()
        await authMiddleware({ headers: { authorization: `Bearer ${token}` } }, resUnverified, () => { nextCalled = true })
        assert.equal(nextCalled, false)
        assert.equal(resUnverified.statusCode, 401)

        // 2. Inactivo -> 401
        user_repository.getAuthStatusById = async () => ({
            _id: userId,
            nombre: 'Pepe',
            email: 'pepe@example.com',
            activo: false,
            email_verificado: true,
            rol: 'user',
            token_version: 0
        })

        const resInactive = createMockRes()
        await authMiddleware({ headers: { authorization: `Bearer ${token}` } }, resInactive, () => { nextCalled = true })
        assert.equal(nextCalled, false)
        assert.equal(resInactive.statusCode, 401)

        // 3. Verificado y activo -> permite acceso
        user_repository.getAuthStatusById = async () => ({
            _id: userId,
            nombre: 'Ana',
            email: 'ana@example.com',
            activo: true,
            email_verificado: true,
            rol: 'user',
            token_version: 0
        })

        const reqOk = { headers: { authorization: `Bearer ${token}` } }
        const resOk = createMockRes()
        await authMiddleware(reqOk, resOk, () => { nextCalled = true })
        assert.equal(nextCalled, true)
        assert.equal(reqOk.user.id, String(userId))
    } finally {
        user_repository.getAuthStatusById = origGetAuthStatusById
    }
})

test('Defensa en profundidad Socket.IO (unit): authenticateSocket rechaza cuenta no verificada y acepta verificada', async () => {
    const origGetAuthStatusById = user_repository.getAuthStatusById
    const userId = new mongoose.Types.ObjectId()
    const token = jwt.sign(
        { id: String(userId), name: 'Test', email: 'test@example.com', tv: 0 },
        ENVIRONMENT.JWT_SECRET_KEY,
        { expiresIn: '1h' }
    )

    try {
        user_repository.getAuthStatusById = async () => ({
            _id: userId,
            nombre: 'Pepe',
            email: 'pepe@example.com',
            activo: true,
            email_verificado: false,
            rol: 'user',
            token_version: 0
        })

        let errUnverified = null
        await authenticateSocket({ handshake: { auth: { token } } }, (err) => { errUnverified = err })
        assert.equal(errUnverified?.message, 'AUTH_INVALID')

        user_repository.getAuthStatusById = async () => ({
            _id: userId,
            nombre: 'Ana',
            email: 'ana@example.com',
            activo: true,
            email_verificado: true,
            rol: 'user',
            token_version: 0
        })

        let errVerified = 'unset'
        const socketOk = { handshake: { auth: { token } } }
        await authenticateSocket(socketOk, (err) => { errVerified = err })
        assert.equal(errVerified, undefined)
        assert.equal(socketOk.user.id, String(userId))
    } finally {
        user_repository.getAuthStatusById = origGetAuthStatusById
    }
})

test('Limpieza de cuentas abandonadas (unit): elimina antiguas sin relaciones, preserva verificadas/recientes/con relaciones y es segura ante concurrencia', async () => {
    const now = new Date('2026-12-21T12:00:00.000Z')
    const oldDate = new Date('2026-12-17T00:00:00.000Z') // > 72h
    const recentDate = new Date('2026-12-20T12:00:00.000Z') // < 72h

    const deletedIds = new Set()
    const fakeCandidates = [
        { _id: 'old-clean', email_verificado: false, fecha_creacion: oldDate },
        { _id: 'old-with-posts', email_verificado: false, fecha_creacion: oldDate },
        { _id: 'verified-old', email_verificado: true, fecha_creacion: oldDate },
        { _id: 'recent-unverified', email_verificado: false, fecha_creacion: recentDate }
    ]

    const mockRepo = {
        async findExpiredUnverifiedCandidates() {
            return fakeCandidates.filter((u) => !deletedIds.has(u._id))
        },
        async deleteUnverifiedByIdIfStillPending(id) {
            await new Promise((r) => setTimeout(r, 15))
            if (deletedIds.has(id)) return null
            deletedIds.add(id)
            return { _id: id }
        }
    }

    const mockHasRelations = async (id) => id === 'old-with-posts'

    // Ejecucion concurrente: la segunda debe salir con skipped_concurrent: true
    const [res1, res2] = await Promise.all([
        cleanupExpiredUnverifiedAccounts({
            retentionHours: 72,
            now,
            repository: mockRepo,
            hasProtectedRelations: mockHasRelations
        }),
        cleanupExpiredUnverifiedAccounts({
            retentionHours: 72,
            now,
            repository: mockRepo,
            hasProtectedRelations: mockHasRelations
        })
    ])

    assert.equal(res1.skipped_concurrent, false)
    assert.equal(res1.deleted, 1)
    assert.equal(res1.skipped_with_relations, 1)
    assert.equal(res1.skipped_verified_or_recent, 2)
    assert.equal(deletedIds.has('old-clean'), true)
    assert.equal(deletedIds.has('old-with-posts'), false)
    assert.equal(deletedIds.has('verified-old'), false)
    assert.equal(res2.skipped_concurrent, true)

    // Idempotencia: segunda ejecucion secuencial no borra nada adicional
    const res3 = await cleanupExpiredUnverifiedAccounts({
        retentionHours: 72,
        now,
        repository: mockRepo,
        hasProtectedRelations: mockHasRelations
    })
    assert.equal(res3.deleted, 0)
})

test('Reenvio de verificacion y errores SMTP (unit): respuesta generica y logs sin correos completos', async () => {
    const origGetByEmail = user_repository.getByEmail
    const origSendMail = mailer_transporter.sendMail
    const origConsoleError = console.error
    const loggedErrors = []

    console.error = (...args) => {
        loggedErrors.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '))
    }

    try {
        // Caso 1: cuenta inexistente
        user_repository.getByEmail = async () => null
        const resMissing = await auth_service.resend('noexiste@example.com')

        // Caso 2: cuenta existente no verificada con fallo SMTP que incluye el correo en el mensaje de error
        user_repository.getByEmail = async () => ({
            _id: new mongoose.Types.ObjectId(),
            email: 'secreto.usuario@example.com',
            activo: true,
            email_verificado: false
        })
        mailer_transporter.sendMail = async () => {
            throw new Error('550 5.1.1 User unknown: secreto.usuario@example.com')
        }

        const resExisting = await auth_service.resend('secreto.usuario@example.com')

        assert.equal(resMissing.message, resExisting.message)
        assert.ok(loggedErrors.length > 0)
        for (const line of loggedErrors) {
            assert.equal(line.includes('secreto.usuario@example.com'), false)
        }
    } finally {
        user_repository.getByEmail = origGetByEmail
        mailer_transporter.sendMail = origSendMail
        console.error = origConsoleError
    }
})

test('logoutAllSessions (unit): valida ObjectId sin ReferenceError e incrementa token_version', async () => {
    const origIncrement = user_repository.incrementTokenVersion
    const validId = new mongoose.Types.ObjectId()
    let calledWith = null

    user_repository.incrementTokenVersion = async (id) => {
        calledWith = id
        return { _id: id, token_version: 2 }
    }

    try {
        await assert.rejects(
            () => auth_service.logoutAllSessions('id-invalido'),
            { status: 400 }
        )

        const result = await auth_service.logoutAllSessions(String(validId))
        assert.equal(calledWith, String(validId))
        assert.equal(result.message, 'All active sessions have been revoked')
    } finally {
        user_repository.incrementTokenVersion = origIncrement
    }
})

test('Cloudflare Turnstile (unit): inactivo sin secret, valida en backend con secret y maneja fail-open/fail-closed', async () => {
    const prevSecret = process.env.TURNSTILE_SECRET_KEY
    const prevFailMode = process.env.TURNSTILE_FAIL_MODE

    try {
        delete process.env.TURNSTILE_SECRET_KEY
        const skipped = await verifyTurnstileToken({ token: null })
        assert.equal(skipped.skipped, true)

        process.env.TURNSTILE_SECRET_KEY = 'test-secret-key'
        await assert.rejects(
            () => verifyTurnstileToken({ token: '' }),
            { status: 400, code: 'TURNSTILE_REQUIRED' }
        )

        setTurnstileFetchForTests(async () => ({
            ok: true,
            async json() { return { success: true } }
        }))
        const okRes = await verifyTurnstileToken({ token: 'valid-token', remoteIp: '127.0.0.1' })
        assert.equal(okRes.verified, true)
        assert.equal(okRes.skipped, false)

        // Fallo de red con fail-open (default)
        process.env.TURNSTILE_FAIL_MODE = 'open'
        setTurnstileFetchForTests(async () => { throw new Error('ETIMEDOUT') })
        const degraded = await verifyTurnstileToken({ token: 'valid-token' })
        assert.equal(degraded.degraded, true)

        // Fallo de red con fail-closed
        process.env.TURNSTILE_FAIL_MODE = 'closed'
        await assert.rejects(
            () => verifyTurnstileToken({ token: 'valid-token' }),
            { status: 503, code: 'TURNSTILE_UNAVAILABLE' }
        )
    } finally {
        setTurnstileFetchForTests(null)
        if (prevSecret === undefined) delete process.env.TURNSTILE_SECRET_KEY
        else process.env.TURNSTILE_SECRET_KEY = prevSecret
        if (prevFailMode === undefined) delete process.env.TURNSTILE_FAIL_MODE
        else process.env.TURNSTILE_FAIL_MODE = prevFailMode
    }
})

test('Redis/Upstash (unit): soporta alias KV_REST_API_*, detecta errores de comando en HTTP 200 y recupera circuit breaker', async () => {
    const prevUpstashUrl = process.env.UPSTASH_REDIS_REST_URL
    const prevUpstashToken = process.env.UPSTASH_REDIS_REST_TOKEN
    const prevKvUrl = process.env.KV_REST_API_URL
    const prevKvToken = process.env.KV_REST_API_TOKEN

    delete process.env.UPSTASH_REDIS_REST_URL
    delete process.env.UPSTASH_REDIS_REST_TOKEN
    process.env.KV_REST_API_URL = 'https://kv-alias.example.com'
    process.env.KV_REST_API_TOKEN = 'kv-write-token'
    resetRedisCircuitForTests()

    try {
        // 1. Ping exitoso usando alias KV_REST_API_*
        setRedisFetchForTests(async () => ({
            ok: true,
            status: 200,
            async json() { return { result: 'PONG' } }
        }))
        const pingRes = await redisClient.ping()
        assert.equal(pingRes.ok, true)
        assert.equal(pingRes.value, 'PONG')

        // 2. Error de comando en HTTP 200 (ej. token read-only en pipeline) abre circuit breaker
        setRedisFetchForTests(async () => ({
            ok: true,
            status: 200,
            async json() { return [{ error: 'NOPERM this user has no permissions to run the incr command' }] }
        }))
        const pipeFail = await redisClient.pipeline([['INCR', 'test:key']])
        assert.equal(pipeFail.ok, false)
        assert.equal(redisClient.isAvailable(), false)

        // 3. Tras reset/expiracion del cooldown, se recupera correctamente
        resetRedisCircuitForTests()
        setRedisFetchForTests(async () => ({
            ok: true,
            status: 200,
            async json() { return { result: 'PONG' } }
        }))
        const recovered = await redisClient.ping()
        assert.equal(recovered.ok, true)
        assert.equal(redisClient.isAvailable(), true)
    } finally {
        setRedisFetchForTests(null)
        resetRedisCircuitForTests()
        if (prevUpstashUrl === undefined) delete process.env.UPSTASH_REDIS_REST_URL
        else process.env.UPSTASH_REDIS_REST_URL = prevUpstashUrl
        if (prevUpstashToken === undefined) delete process.env.UPSTASH_REDIS_REST_TOKEN
        else process.env.UPSTASH_REDIS_REST_TOKEN = prevUpstashToken
        if (prevKvUrl === undefined) delete process.env.KV_REST_API_URL
        else process.env.KV_REST_API_URL = prevKvUrl
        if (prevKvToken === undefined) delete process.env.KV_REST_API_TOKEN
        else process.env.KV_REST_API_TOKEN = prevKvToken
    }
})
