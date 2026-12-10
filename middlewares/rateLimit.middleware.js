import redisClient from '../config/redis.config.js'

const LOCAL_STORE_MAX_KEYS = 5000
const localStore = new Map()

export function resetLocalRateLimitStoreForTests() {
    localStore.clear()
}

function getClientIp(request) {
    return String(request.ip || request.socket?.remoteAddress || 'unknown').trim()
}

function buildKey(prefix, request, keyBy) {
    if (keyBy === 'user' && request.user?.id) {
        return `loop:rl:${prefix}:u:${request.user.id}`
    }
    if (keyBy === 'userOrIp') {
        if (request.user?.id) {
            return `loop:rl:${prefix}:u:${request.user.id}`
        }
        return `loop:rl:${prefix}:ip:${getClientIp(request)}`
    }
    return `loop:rl:${prefix}:ip:${getClientIp(request)}`
}

function consumeLocal(key, windowMs) {
    const now = Date.now()

    if (localStore.size >= LOCAL_STORE_MAX_KEYS && !localStore.has(key)) {
        for (const [k, v] of localStore.entries()) {
            if (now >= v.resetAt) {
                localStore.delete(k)
            }
        }
        if (localStore.size >= LOCAL_STORE_MAX_KEYS) {
            const oldestKey = localStore.keys().next().value
            if (oldestKey !== undefined) {
                localStore.delete(oldestKey)
            }
        }
    }

    const existing = localStore.get(key)
    if (!existing || now >= existing.resetAt) {
        const entry = { count: 1, resetAt: now + windowMs }
        localStore.set(key, entry)
        return { count: 1, ttlMs: windowMs }
    }

    existing.count += 1
    return { count: existing.count, ttlMs: Math.max(0, existing.resetAt - now) }
}

async function consumeDistributed(key, windowMs) {
    if (!redisClient.isAvailable()) {
        return consumeLocal(key, windowMs)
    }

    const pipe = await redisClient.pipeline([
        ['INCR', key],
        ['PTTL', key]
    ])

    if (!pipe.ok || pipe.results.length < 2) {
        return consumeLocal(key, windowMs)
    }

    const count = Number(pipe.results[0] ?? 1)
    let ttlMs = Number(pipe.results[1] ?? -1)

    if (count === 1 || ttlMs < 0) {
        await redisClient.pipeline([['PEXPIRE', key, String(windowMs)]])
        ttlMs = windowMs
    }

    return { count, ttlMs }
}

export function createDistributedRateLimiter({
    prefix,
    windowMs,
    max,
    keyBy = 'ip',
    message = 'Demasiadas solicitudes. Intenta nuevamente mas tarde.'
}) {
    return async function rateLimitMiddleware(request, response, next) {
        try {
            const key = buildKey(prefix, request, keyBy)
            const { count, ttlMs } = await consumeDistributed(key, windowMs)

            const remaining = Math.max(0, max - count)
            const resetSeconds = Math.max(1, Math.ceil(ttlMs / 1000))

            response.setHeader('RateLimit-Limit', String(max))
            response.setHeader('RateLimit-Remaining', String(remaining))
            response.setHeader('RateLimit-Reset', String(resetSeconds))

            if (count > max) {
                response.setHeader('Retry-After', String(resetSeconds))
                return response.status(429).send({
                    ok: false,
                    status: 429,
                    message
                })
            }

            next()
        } catch (error) {
            console.error('[RateLimit] Error inesperado, continuando:', error?.message || error)
            next()
        }
    }
}

export const authLoginLimiter = createDistributedRateLimiter({
    prefix: 'auth-login',
    windowMs: 15 * 60 * 1000,
    max: 15,
    keyBy: 'ip',
    message: 'Demasiados intentos de inicio de sesion. Intenta nuevamente en 15 minutos.'
})

export const authRegisterLimiter = createDistributedRateLimiter({
    prefix: 'auth-register',
    windowMs: 60 * 60 * 1000,
    max: 5,
    keyBy: 'ip',
    message: 'Demasiados intentos de registro. Intenta nuevamente en 1 hora.'
})

export const authRecoveryLimiter = createDistributedRateLimiter({
    prefix: 'auth-recovery',
    windowMs: 15 * 60 * 1000,
    max: 8,
    keyBy: 'ip',
    message: 'Demasiadas solicitudes de verificacion o recuperacion. Intenta nuevamente en 15 minutos.'
})

export const usernameAvailabilityLimiter = createDistributedRateLimiter({
    prefix: 'username-check',
    windowMs: 60 * 1000,
    max: 30,
    keyBy: 'ip',
    message: 'Demasiadas consultas de disponibilidad de username. Intenta en un minuto.'
})

export const writeContentLimiter = createDistributedRateLimiter({
    prefix: 'write-content',
    windowMs: 5 * 60 * 1000,
    max: 30,
    keyBy: 'userOrIp',
    message: 'Alcanzaste el limite de publicaciones o acciones recientes. Intenta nuevamente en unos minutos.'
})

export const interactionLimiter = createDistributedRateLimiter({
    prefix: 'interactions',
    windowMs: 60 * 1000,
    max: 60,
    keyBy: 'userOrIp',
    message: 'Demasiadas interacciones en poco tiempo. Espera un momento e intenta nuevamente.'
})

export const messageLimiter = createDistributedRateLimiter({
    prefix: 'messages',
    windowMs: 60 * 1000,
    max: 40,
    keyBy: 'userOrIp',
    message: 'Enviaste demasiados mensajes en poco tiempo. Espera un momento.'
})

export const uploadLimiter = createDistributedRateLimiter({
    prefix: 'uploads',
    windowMs: 15 * 60 * 1000,
    max: 15,
    keyBy: 'userOrIp',
    message: 'Alcanzaste el limite temporal de subida de archivos. Intenta nuevamente mas tarde.'
})

export const searchExploreLimiter = createDistributedRateLimiter({
    prefix: 'search-explore',
    windowMs: 60 * 1000,
    max: 60,
    keyBy: 'userOrIp',
    message: 'Demasiadas consultas de busqueda o exploracion. Intenta nuevamente en un minuto.'
})
