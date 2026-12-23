import redisClient from '../config/redis.config.js'
import SuspiciousEvent from '../models/suspiciousEvent.model.js'
import TrustAlert from '../models/trustAlert.model.js'

export const SUSPICIOUS_THRESHOLDS = {
    rapid_posting: { limit: 5, windowSeconds: 60, cooldownSeconds: 300, severidad: 'medium' },
    repeated_comments: { limit: 8, windowSeconds: 60, cooldownSeconds: 300, severidad: 'medium' },
    mass_following: { limit: 15, windowSeconds: 60, cooldownSeconds: 300, severidad: 'medium' },
    mass_messaging: { limit: 15, windowSeconds: 60, cooldownSeconds: 300, severidad: 'high' },
    repetitive_communities: { limit: 3, windowSeconds: 300, cooldownSeconds: 600, severidad: 'high' },
    suspicious_links: { limit: 3, windowSeconds: 300, cooldownSeconds: 600, severidad: 'high' }
}

// Fallback local acotado en memoria cuando Redis no esta disponible
const localCounters = new Map()
const localCooldowns = new Map()
const MAX_LOCAL_KEYS = 2000

export function resetSuspiciousActivityMemoryForTests() {
    localCounters.clear()
    localCooldowns.clear()
}

async function incrementCounter(key, windowSeconds) {
    if (redisClient.isAvailable()) {
        const res = await redisClient.pipeline([
            ['INCR', key],
            ['EXPIRE', key, String(windowSeconds), 'NX']
        ])
        if (res.ok && typeof res.results?.[0] === 'number') {
            return res.results[0]
        }
    }

    const now = Date.now()
    if (localCounters.size >= MAX_LOCAL_KEYS) {
        localCounters.clear()
    }
    const existing = localCounters.get(key)
    if (!existing || existing.expiresAt <= now) {
        localCounters.set(key, { count: 1, expiresAt: now + windowSeconds * 1000 })
        return 1
    }
    existing.count += 1
    return existing.count
}

async function isInCooldown(cooldownKey, cooldownSeconds) {
    if (redisClient.isAvailable()) {
        const existing = await redisClient.get(cooldownKey)
        if (existing.ok && existing.value) return true
        await redisClient.set(cooldownKey, '1', cooldownSeconds)
        return false
    }

    const now = Date.now()
    const until = localCooldowns.get(cooldownKey)
    if (until && until > now) return true
    if (localCooldowns.size >= MAX_LOCAL_KEYS) localCooldowns.clear()
    localCooldowns.set(cooldownKey, now + cooldownSeconds * 1000)
    return false
}

/**
 * Evalua una senal preventiva sin suspender automaticamente al usuario.
 * Si supera el umbral y no esta en cooldown, registra EventoSospechoso + AlertaSeguridad deduplicada.
 */
export async function evaluateSuspiciousSignal(userId, pattern, metadata = {}) {
    const rule = SUSPICIOUS_THRESHOLDS[pattern]
    if (!rule || !userId) return { triggered: false }

    const counterKey = `ts:sig:${pattern}:${userId}`
    const count = await incrementCounter(counterKey, rule.windowSeconds)

    if (count < rule.limit) {
        return { triggered: false, count }
    }

    const cooldownKey = `ts:cool:${pattern}:${userId}`
    const inCooldown = await isInCooldown(cooldownKey, rule.cooldownSeconds)
    if (inCooldown) {
        return { triggered: false, count, deduplicated: true }
    }

    const event = await SuspiciousEvent.create({
        fk_id_usuario: userId,
        tipo_patron: pattern,
        severidad: rule.severidad,
        estado: 'open',
        accion_preventiva: 'alert_only',
        descripcion: `Senal preventiva detectada (${pattern}): ${count} acciones en ${rule.windowSeconds}s. Requiere revision humana.`,
        detalles: { count, window_seconds: rule.windowSeconds, ...metadata }
    })

    try {
        await TrustAlert.create({
            tipo: 'suspicious_activity',
            prioridad: rule.severidad === 'high' ? 'high' : 'medium',
            titulo: `Actividad sospechosa: ${pattern}`,
            descripcion: `Usuario ${userId} supero el umbral preventivo (${count}/${rule.windowSeconds}s).`,
            recurso_tipo: 'user',
            recurso_id: userId,
            clave_deduplicacion: `suspicious:${pattern}:${userId}`
        })
    } catch {
        // Deduplicada por indice unico parcial
    }

    return { triggered: true, count, event }
}

/**
 * Middleware Express no bloqueante (fail-open en telemetria) para disparadores preventivos.
 */
export function trackSuspiciousActivity(pattern) {
    return function suspiciousActivityMiddleware(request, _response, next) {
        const userId = request.user?.id
        if (userId) {
            Promise.resolve()
                .then(() => evaluateSuspiciousSignal(userId, pattern, { path: request.originalUrl }))
                .catch(() => {})
        }
        return next()
    }
}

export default {
    SUSPICIOUS_THRESHOLDS,
    evaluateSuspiciousSignal,
    trackSuspiciousActivity,
    resetSuspiciousActivityMemoryForTests
}
