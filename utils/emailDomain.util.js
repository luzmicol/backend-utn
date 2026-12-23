import ServerError from './error.util.js'

/**
 * Lista mantenible de dominios de correo temporal / descartable conocidos.
 * Permite Gmail, Outlook, Hotmail, Live, Yahoo, iCloud y dominios corporativos legitimos.
 */
export const DISPOSABLE_EMAIL_DOMAINS = new Set([
    'mailinator.com',
    '10minutemail.com',
    '10minutemail.net',
    'guerrillamail.com',
    'guerrillamail.org',
    'guerrillamail.net',
    'sharklasers.com',
    'tempmail.com',
    'temp-mail.org',
    'temp-mail.io',
    'yopmail.com',
    'yopmail.fr',
    'trashmail.com',
    'throwawaymail.com',
    'fakeinbox.com',
    'getnada.com',
    'dispostable.com',
    'maildrop.cc',
    'mohmal.com',
    'burnermail.io',
    'minuteinbox.com',
    'emailondeck.com',
    'mintemail.com',
    'mytemp.email',
    'mailnesia.com'
])

export function extractEmailDomain(email) {
    if (typeof email !== 'string') return ''
    const parts = email.trim().toLowerCase().split('@')
    return parts.length === 2 ? parts[1] : ''
}

export function isDisposableEmail(email) {
    const domain = extractEmailDomain(email)
    if (!domain) return true
    if (DISPOSABLE_EMAIL_DOMAINS.has(domain)) return true
    // Tambien bloquea subdominios directos de dominios descartables
    for (const blocked of DISPOSABLE_EMAIL_DOMAINS) {
        if (domain.endsWith(`.${blocked}`)) return true
    }
    return false
}

export function assertAllowedEmailDomain(email) {
    const domain = extractEmailDomain(email)
    if (!domain || !domain.includes('.') || domain.endsWith('.invalid') || domain.endsWith('.local')) {
        throw new ServerError('El dominio del correo electronico no es valido', 400, 'INVALID_EMAIL_DOMAIN')
    }
    if (isDisposableEmail(email)) {
        throw new ServerError(
            'No se permiten direcciones de correo temporal o descartable. Usa un correo personal o corporativo valido.',
            400,
            'DISPOSABLE_EMAIL_BLOCKED'
        )
    }
    return domain
}
