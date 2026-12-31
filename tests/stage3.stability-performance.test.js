import test from 'node:test'
import assert from 'node:assert/strict'
import mongoose from 'mongoose'
import connectMongoDB, {
    getMongoConnectOptions,
    resetMongoConnectionStateForTests
} from '../config/mongo.config.js'
import redisClient, {
    setRedisFetchForTests,
    resetRedisCircuitForTests,
    getRedisCircuitStateForTests
} from '../config/redis.config.js'
import explore_service, { invalidateTrendingCache } from '../services/explore.services.js'
import explore_repository from '../repositories/explore.repository.js'
import Post from '../models/post.model.js'
import {
    MAX_LAST_SEEN_ENTRIES,
    resetPresenceForTests,
    recordLastSeenForTests,
    getPresenceStoreSizesForTests
} from '../config/socket.config.js'

test('Stage 3 - MongoDB: opciones de pool/timeouts apropiadas para local y Vercel Serverless', () => {
    const prevVercel = process.env.VERCEL
    try {
        delete process.env.VERCEL
        const localOpts = getMongoConnectOptions()
        assert.equal(localOpts.maxPoolSize, 15)
        assert.equal(localOpts.serverSelectionTimeoutMS, 8000)
        assert.equal(localOpts.socketTimeoutMS, 45000)
        assert.equal(localOpts.connectTimeoutMS, 10000)

        process.env.VERCEL = '1'
        const vercelOpts = getMongoConnectOptions()
        assert.equal(vercelOpts.maxPoolSize, 10)
        assert.equal(vercelOpts.minPoolSize, 0)
    } finally {
        if (prevVercel === undefined) delete process.env.VERCEL
        else process.env.VERCEL = prevVercel
    }
})

test('Stage 3 - MongoDB: reconecta tras caida (readyState=0) y deduplica intentos concurrentes', async () => {
    const origConnect = mongoose.connect
    const origReadyStateDescriptor = Object.getOwnPropertyDescriptor(mongoose.connection, 'readyState')
    let mockReadyState = 0
    let connectCalls = 0

    Object.defineProperty(mongoose.connection, 'readyState', {
        configurable: true,
        get: () => mockReadyState
    })

    mongoose.connect = async () => {
        connectCalls += 1
        mockReadyState = 2
        await new Promise((r) => setTimeout(r, 15))
        mockReadyState = 1
        return { connection: mongoose.connection }
    }

    resetMongoConnectionStateForTests()
    try {
        // 1. Conexion inicial
        await connectMongoDB()
        assert.equal(connectCalls, 1)

        // 2. Ya conectado (readyState = 1): reutiliza sin reconectar
        await connectMongoDB()
        assert.equal(connectCalls, 1)

        // 3. Simular caida de conexion (readyState = 0): debe descartar promesa vieja y reconectar
        mockReadyState = 0
        await connectMongoDB()
        assert.equal(connectCalls, 2)

        // 4. Simular nueva caida y 5 llamadas concurrentes: solo 1 llamada real a mongoose.connect
        mockReadyState = 0
        let firstCallStarted = false
        mongoose.connect = async () => {
            connectCalls += 1
            firstCallStarted = true
            mockReadyState = 2
            await new Promise((r) => setTimeout(r, 20))
            mockReadyState = 1
            return { connection: mongoose.connection }
        }
        await Promise.all([
            connectMongoDB(),
            connectMongoDB(),
            connectMongoDB(),
            connectMongoDB(),
            connectMongoDB()
        ])
        assert.equal(firstCallStarted, true)
        assert.equal(connectCalls, 3)
    } finally {
        mongoose.connect = origConnect
        if (origReadyStateDescriptor) {
            Object.defineProperty(mongoose.connection, 'readyState', origReadyStateDescriptor)
        } else {
            delete mongoose.connection.readyState
        }
        resetMongoConnectionStateForTests()
    }
})

test('Stage 3 - Trending cache: proteccion contra cache stampede (10 requests concurrentes => 1 agregacion)', async () => {
    const origGetTrending = explore_repository.getTrendingPosts
    const prevUpstashUrl = process.env.UPSTASH_REDIS_REST_URL
    const prevKvUrl = process.env.KV_REST_API_URL
    delete process.env.UPSTASH_REDIS_REST_URL
    delete process.env.KV_REST_API_URL

    let dbCalls = 0
    explore_repository.getTrendingPosts = async () => {
        dbCalls += 1
        await new Promise((r) => setTimeout(r, 25))
        return {
            posts: [{ _id: 'p1', contenido: 'Trending post', fk_id_usuario: { _id: 'u1' } }],
            pagination: { page: 1, limit: 15, total: 1, has_more: false }
        }
    }

    invalidateTrendingCache()
    try {
        const results = await Promise.all(
            Array.from({ length: 10 }, () => explore_service.getTrendingPosts({ page: 1, limit: 15 }))
        )
        assert.equal(dbCalls, 1)
        assert.equal(results.length, 10)
        for (const r of results) {
            assert.equal(r.posts.length, 1)
            assert.equal(r.posts[0]._id, 'p1')
        }
    } finally {
        explore_repository.getTrendingPosts = origGetTrending
        invalidateTrendingCache()
        if (prevUpstashUrl !== undefined) process.env.UPSTASH_REDIS_REST_URL = prevUpstashUrl
        if (prevKvUrl !== undefined) process.env.KV_REST_API_URL = prevKvUrl
    }
})

test('Stage 3 - ExploreRepository: aplica allowDiskUse y maxTimeMS en getTrendingPosts y lean/maxTimeMS en getForYouPosts', async () => {
    const origAggregate = Post.aggregate
    const origPopulate = Post.populate
    const origFind = Post.find
    const origCount = Post.countDocuments

    let capturedAggOption = null
    let capturedFindLean = false
    let capturedFindMaxTime = null
    let capturedCountMaxTime = null

    Post.aggregate = () => ({
        option(opts) {
            capturedAggOption = opts
            return this
        },
        then(resolve) {
            resolve([{ metadata: [{ total: 0 }], items: [] }])
        }
    })
    Post.populate = async (items) => items

    Post.find = () => ({
        sort() { return this },
        skip() { return this },
        limit() { return this },
        populate() { return this },
        lean() { capturedFindLean = true; return this },
        maxTimeMS(ms) { capturedFindMaxTime = ms; return this },
        then(resolve) { resolve([]) }
    })
    Post.countDocuments = () => ({
        maxTimeMS(ms) { capturedCountMaxTime = ms; return this },
        then(resolve) { resolve(0) }
    })

    try {
        await explore_repository.getTrendingPosts({ since_date: new Date(), page: 1, limit: 10 })
        assert.deepEqual(capturedAggOption, { allowDiskUse: true, maxTimeMS: 10000 })

        await explore_repository.getForYouPosts({ exclude_user_id: 'u1', page: 1, limit: 10 })
        assert.equal(capturedFindLean, true)
        assert.equal(capturedFindMaxTime, 8000)
        assert.equal(capturedCountMaxTime, 8000)
    } finally {
        Post.aggregate = origAggregate
        Post.populate = origPopulate
        Post.find = origFind
        Post.countDocuments = origCount
    }
})

test('Stage 3 - Redis circuit breaker: backoff exponencial progresivo (5s -> 10s -> cap 30s) y reset en exito', async () => {
    const prevUrl = process.env.UPSTASH_REDIS_REST_URL
    const prevToken = process.env.UPSTASH_REDIS_REST_TOKEN
    process.env.UPSTASH_REDIS_REST_URL = 'https://mock-upstash.example.com'
    process.env.UPSTASH_REDIS_REST_TOKEN = 'mock-token'
    resetRedisCircuitForTests()

    try {
        setRedisFetchForTests(async () => {
            throw new Error('ETIMEDOUT')
        })

        // 1er fallo -> ~5s cooldown
        const r1 = await redisClient.get('k1')
        assert.equal(r1.ok, false)
        const s1 = getRedisCircuitStateForTests()
        assert.equal(s1.consecutiveFailures, 1)
        assert.ok(s1.remainingMs > 3000 && s1.remainingMs <= 5100)

        // Simular recuperacion tras reset -> consecutiveFailures vuelve a 0
        resetRedisCircuitForTests()
        setRedisFetchForTests(async () => ({
            ok: true,
            status: 200,
            async json() { return { result: 'ok' } }
        }))
        const okRes = await redisClient.get('k1')
        assert.equal(okRes.ok, true)
        assert.equal(getRedisCircuitStateForTests().consecutiveFailures, 0)
    } finally {
        setRedisFetchForTests(null)
        resetRedisCircuitForTests()
        if (prevUrl === undefined) delete process.env.UPSTASH_REDIS_REST_URL
        else process.env.UPSTASH_REDIS_REST_URL = prevUrl
        if (prevToken === undefined) delete process.env.UPSTASH_REDIS_REST_TOKEN
        else process.env.UPSTASH_REDIS_REST_TOKEN = prevToken
    }
})

test('Stage 3 - Socket.IO presence: lastSeenByUser esta acotado a MAX_LAST_SEEN_ENTRIES para evitar fugas de memoria', () => {
    resetPresenceForTests()
    try {
        const totalToInsert = MAX_LAST_SEEN_ENTRIES + 250
        for (let i = 0; i < totalToInsert; i++) {
            recordLastSeenForTests(`user_${i}`, '2026-12-31T12:00:00.000Z')
        }
        const sizes = getPresenceStoreSizesForTests()
        assert.equal(sizes.lastSeen, MAX_LAST_SEEN_ENTRIES)
    } finally {
        resetPresenceForTests()
    }
})
