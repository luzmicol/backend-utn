import { createHash } from 'node:crypto'
import redisClient from '../config/redis.config.js'
import ServerError from './error.util.js'

export const REGISTER_COOLDOWN_WINDOW_MS = 15 * 60 * 1000
export const REGISTER_IP_UNDERAGE_THRESHOLD = 2

const LOCAL_MAX_KEYS = 5000
const localCooldownStore = new Map()

export function resetRegisterCooldownStoreForTests() {
    localCooldownStore.clear()
}

function hashValue(value) {
    return createHash('sha256').update(String(value)).digest('hex').slice(0, 32)
}

function buildEmailKey(normalizedEmail) {
    return `loop:reg:cool:e:${hashValue(normalizedEmail)}`
}

function buildIpKey(remoteIp) {
    return `loop:reg:cool:ip:${hashValue(String(remoteIp).trim())}`
}

function pruneLocalIfNeeded(now) {
    if (localCooldownStore.size < LOCAL_MAX_KEYS) return
    for (const [k, v] of localCooldownStore.entries()) {
        if (now >= v.resetAt) localCooldownStore.delete(k)
    }
    if (localCooldownStore.size >= LOCAL_MAX_KEYS) {
        const oldest = localCooldownStore.keys().next().value
        if (oldest !== undefined) localCooldownStore.delete(oldest)
    }
}

async function getCounter(key) {
    if (redisClient.isAvailable()) {
        const pipe = await redisClient.pipeline([
            ['GET', key],
            ['PTTL', key]
        ])
        if (pipe.ok && pipe.results.length >= 2) {
            const count = Number(pipe.results[0] ?? 0)
            const ttlMs = Number(pipe.results[1] ?? 0)
            return { count: Number.isFinite(count) ? count : 0, ttlMs: Math.max(0, ttlMs) }
        }
    }

    const now = Date.now()
    const entry = localCooldownStore.get(key)
    if (!entry || now >= entry.resetAt) {
        localCooldownStore.delete(key)
        return { count: 0, ttlMs: 0 }
    }
    return { count: entry.count, ttlMs: Math.max(0, entry.resetAt - now) }
}

async function incrementCounter(key, windowMs) {
    if (redisClient.isAvailable()) {
        const pipe = await redisClient.pipeline([
            ['INCR', key],
            ['PTTL', key]
        ])
        if (pipe.ok && pipe.results.length >= 2) {
            const count = Number(pipe.results[0] ?? 1)
            const ttlMs = Number(pipe.results[1] ?? -1)
            if (count === 1 || ttlMs < 0) {
                await redisClient.pipeline([['PEXPIRE', key, String(windowMs)]])
            }
            return count
        }
    }

    const now = Date.now()
    pruneLocalIfNeeded(now)
    const existing = localCooldownStore.get(key)
    if (!existing || now >= existing.resetAt) {
        localCooldownStore.set(key, { count: 1, resetAt: now + windowMs })
        return 1
    }
    existing.count += 1
    return existing.count
}

/**
 * Verifica si existe un enfriamiento temporal activo para el correo o la IP
 * tras intentos rechazados por edad minima.
 */
export async function checkRegisterCooldown({ email = null, remoteIp = null } = {}) {
    if (email) {
        const emailState = await getCounter(buildEmailKey(email))
        if (emailState.count >= 1) {
            const waitMinutes = Math.max(1, Math.ceil(emailState.ttlMs / 60000))
            throw new ServerError(
                `Debes esperar ${waitMinutes} minuto(s) antes de volver a intentar el registro con este correo.`,
                429,
                'REGISTER_COOLDOWN'
            )
        }
    }

    if (remoteIp && String(remoteIp).trim() && remoteIp !== 'unknown') {
        const ipState = await getCounter(buildIpKey(remoteIp))
        if (ipState.count >= REGISTER_IP_UNDERAGE_THRESHOLD) {
            const waitMinutes = Math.max(1, Math.ceil(ipState.ttlMs / 60000))
            throw new ServerError(
                `Demasiados intentos de registro rechazados. Intenta nuevamente en ${waitMinutes} minuto(s).`,
                429,
                'REGISTER_COOLDOWN'
            )
        }
    }
}

/**
 * Registra un rechazo por edad minima sin almacenar la fecha de nacimiento
 * ni huellas digitales invasivas.
 */
export async function recordUnderageRejection({ email = null, remoteIp = null, windowMs = REGISTER_COOLDOWN_WINDOW_MS } = {}) {
    if (email) {
        await incrementCounter(buildEmailKey(email), windowMs)
    }
    if (remoteIp && String(remoteIp).trim() && remoteIp !== 'unknown') {
        await incrementCounter(buildIpKey(remoteIp), windowMs)
    }
}
