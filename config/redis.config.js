/**
 * Cliente Redis HTTP (Upstash REST API) compatible con Vercel Functions (Fluid Compute) y local.
 * No requiere pools TCP persistentes y degrada de forma segura si Redis no esta configurado o cae.
 *
 * Variables soportadas:
 * - UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN
 * - KV_REST_API_URL / KV_REST_API_TOKEN (alias de Vercel Marketplace)
 */

const REQUEST_TIMEOUT_MS = 2500
const CIRCUIT_BREAKER_BASE_COOLDOWN_MS = 5000
const CIRCUIT_BREAKER_MAX_COOLDOWN_MS = 30000

let circuitOpenUntil = 0
let consecutiveFailures = 0
let customFetch = null

function openCircuitBreaker() {
    consecutiveFailures += 1
    const backoffMs = Math.min(
        CIRCUIT_BREAKER_BASE_COOLDOWN_MS * Math.pow(2, consecutiveFailures - 1),
        CIRCUIT_BREAKER_MAX_COOLDOWN_MS
    )
    circuitOpenUntil = Date.now() + backoffMs
}

export function setRedisFetchForTests(fetchImpl) {
    customFetch = fetchImpl
    circuitOpenUntil = 0
    consecutiveFailures = 0
}

export function resetRedisCircuitForTests() {
    circuitOpenUntil = 0
    consecutiveFailures = 0
}

export function getRedisCircuitStateForTests() {
    return {
        circuitOpenUntil,
        consecutiveFailures,
        remainingMs: Math.max(0, circuitOpenUntil - Date.now())
    }
}

function getCredentials() {
    const url = (
        process.env.UPSTASH_REDIS_REST_URL ||
        process.env.KV_REST_API_URL ||
        ''
    ).trim().replace(/\/+$/, '')

    const token = (
        process.env.UPSTASH_REDIS_REST_TOKEN ||
        process.env.KV_REST_API_TOKEN ||
        ''
    ).trim()

    return { url, token }
}

export function isRedisConfigured() {
    const { url, token } = getCredentials()
    return Boolean(url && token)
}

export function isRedisAvailable() {
    return isRedisConfigured() && Date.now() >= circuitOpenUntil
}

async function execute(path, body) {
    if (!isRedisAvailable()) {
        return { ok: false, data: null, unavailable: true }
    }

    const { url, token } = getCredentials()
    const fetchFn = customFetch || globalThis.fetch

    try {
        const response = await fetchFn(`${url}${path}`, {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${token}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(body),
            signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout
                ? AbortSignal.timeout(REQUEST_TIMEOUT_MS)
                : undefined
        })

        if (!response.ok) {
            openCircuitBreaker()
            console.error(`[Redis] Respuesta HTTP ${response.status} en ${path}`)
            return { ok: false, data: null, unavailable: true }
        }

        const payload = await response.json()

        if (payload && typeof payload === 'object' && !Array.isArray(payload) && payload.error) {
            openCircuitBreaker()
            console.error(`[Redis] Error de comando en ${path || '/'}: ${payload.error}`)
            return { ok: false, data: null, unavailable: true }
        }

        if (Array.isArray(payload) && payload.some((item) => item && item.error)) {
            openCircuitBreaker()
            console.error(`[Redis] Error en comando de pipeline en ${path || '/'}`)
            return { ok: false, data: null, unavailable: true }
        }

        circuitOpenUntil = 0
        consecutiveFailures = 0
        return { ok: true, data: payload, unavailable: false }
    } catch (error) {
        openCircuitBreaker()
        console.error('[Redis] Error de conexion (fallback activo):', error?.message || error)
        return { ok: false, data: null, unavailable: true }
    }
}

const redisClient = {
    isConfigured: isRedisConfigured,
    isAvailable: isRedisAvailable,

    async ping() {
        const res = await execute('', ['PING'])
        if (!res.ok) return { ok: false, value: null }
        return { ok: true, value: res.data?.result ?? null }
    },

    async get(key) {
        const res = await execute('', ['GET', key])
        if (!res.ok) return { ok: false, value: null }
        return { ok: true, value: res.data?.result ?? null }
    },

    async set(key, value, ttlSeconds = null) {
        const serialized = typeof value === 'string' ? value : JSON.stringify(value)
        const command = ttlSeconds && ttlSeconds > 0
            ? ['SET', key, serialized, 'EX', String(Math.ceil(ttlSeconds))]
            : ['SET', key, serialized]
        const res = await execute('', command)
        return { ok: res.ok }
    },

    async del(...keys) {
        if (!keys.length) return { ok: true }
        const res = await execute('', ['DEL', ...keys])
        return { ok: res.ok }
    },

    async incr(key) {
        const res = await execute('', ['INCR', key])
        if (!res.ok) return { ok: false, value: null }
        return { ok: true, value: Number(res.data?.result ?? 0) }
    },

    async pipeline(commands) {
        if (!Array.isArray(commands) || commands.length === 0) {
            return { ok: true, results: [] }
        }
        const res = await execute('/pipeline', commands)
        if (!res.ok || !Array.isArray(res.data)) {
            return { ok: false, results: [] }
        }
        return {
            ok: true,
            results: res.data.map((item) => item?.result ?? null)
        }
    }
}

export default redisClient
