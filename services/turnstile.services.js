import ENVIRONMENT from '../config/environment.config.js'
import ServerError from '../utils/error.util.js'

const TURNSTILE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify'
const TURNSTILE_TIMEOUT_MS = 5000

let customFetch = null

export function setTurnstileFetchForTests(fetchImpl) {
    customFetch = fetchImpl
}

export function isTurnstileEnabled() {
    const secret = String(process.env.TURNSTILE_SECRET_KEY ?? ENVIRONMENT.TURNSTILE_SECRET_KEY ?? '').trim()
    return secret.length > 0
}

function getFailMode() {
    const raw = String(process.env.TURNSTILE_FAIL_MODE ?? ENVIRONMENT.TURNSTILE_FAIL_MODE ?? 'open')
        .trim()
        .toLowerCase()
    return raw === 'closed' ? 'closed' : 'open'
}

export async function verifyTurnstileToken({ token, remoteIp } = {}) {
    const secret = String(process.env.TURNSTILE_SECRET_KEY ?? ENVIRONMENT.TURNSTILE_SECRET_KEY ?? '').trim()
    if (!secret) {
        return { verified: true, skipped: true }
    }

    if (!token || typeof token !== 'string' || !token.trim()) {
        throw new ServerError(
            'Verificacion anti-bot requerida',
            400,
            'TURNSTILE_REQUIRED'
        )
    }

    const fetchFn = customFetch || globalThis.fetch
    const formData = new URLSearchParams({
        secret,
        response: token.trim(),
        ...(remoteIp ? { remoteip: String(remoteIp) } : {})
    })

    let response
    try {
        response = await fetchFn(TURNSTILE_VERIFY_URL, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/x-www-form-urlencoded'
            },
            body: formData.toString(),
            signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout
                ? AbortSignal.timeout(TURNSTILE_TIMEOUT_MS)
                : undefined
        })
    } catch (error) {
        const failMode = getFailMode()
        console.error(`[Turnstile] Error de red al verificar token (failMode=${failMode}):`, error?.message || error)
        if (failMode === 'closed') {
            throw new ServerError(
                'No se pudo completar la verificacion anti-bot. Intenta nuevamente.',
                503,
                'TURNSTILE_UNAVAILABLE'
            )
        }
        return { verified: true, degraded: true }
    }

    if (!response.ok) {
        const failMode = getFailMode()
        console.error(`[Turnstile] Respuesta HTTP ${response.status} (failMode=${failMode})`)
        if (failMode === 'closed') {
            throw new ServerError(
                'No se pudo completar la verificacion anti-bot. Intenta nuevamente.',
                503,
                'TURNSTILE_UNAVAILABLE'
            )
        }
        return { verified: true, degraded: true }
    }

    const data = await response.json()
    if (!data?.success) {
        throw new ServerError(
            'Verificacion anti-bot invalida o expirada',
            400,
            'TURNSTILE_VERIFICATION_FAILED'
        )
    }

    return { verified: true, skipped: false }
}

export default {
    isTurnstileEnabled,
    verifyTurnstileToken
}
