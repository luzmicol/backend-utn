import ServerError from './error.util.js'

export const MIN_REGISTRATION_AGE = 16
export const ADULT_AGE = 18
export const MAX_HUMAN_AGE = 120

/**
 * Calcula la edad real en anios cumplidos considerando dia, mes y anio.
 */
export function calculateAge(birthDate, now = new Date()) {
    const birth = birthDate instanceof Date ? birthDate : new Date(birthDate)
    if (Number.isNaN(birth.getTime())) return null

    let age = now.getUTCFullYear() - birth.getUTCFullYear()
    const monthDiff = now.getUTCMonth() - birth.getUTCMonth()
    if (monthDiff < 0 || (monthDiff === 0 && now.getUTCDate() < birth.getUTCDate())) {
        age -= 1
    }
    return age
}

/**
 * Valida la fecha de nacimiento en backend (no confia en el frontend).
 * Rechaza fechas invalidas, futuras, irreales o menores de 16 anios.
 */
export function validateBirthDate(rawBirthDate, now = new Date()) {
    if (!rawBirthDate) {
        throw new ServerError('La fecha de nacimiento es obligatoria', 400, 'BIRTHDATE_REQUIRED')
    }

    const str = String(rawBirthDate).trim()
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str)
    if (!match) {
        throw new ServerError('Formato de fecha de nacimiento invalido (YYYY-MM-DD)', 400, 'BIRTHDATE_INVALID')
    }

    const year = Number(match[1])
    const month = Number(match[2])
    const day = Number(match[3])
    const parsed = new Date(Date.UTC(year, month - 1, day))

    if (
        Number.isNaN(parsed.getTime()) ||
        parsed.getUTCFullYear() !== year ||
        parsed.getUTCMonth() !== month - 1 ||
        parsed.getUTCDate() !== day
    ) {
        throw new ServerError('La fecha de nacimiento no es una fecha valida', 400, 'BIRTHDATE_INVALID')
    }

    if (parsed.getTime() > now.getTime()) {
        throw new ServerError('La fecha de nacimiento no puede ser futura', 400, 'BIRTHDATE_FUTURE')
    }

    const age = calculateAge(parsed, now)
    if (age === null || age > MAX_HUMAN_AGE) {
        throw new ServerError('La fecha de nacimiento ingresada no es valida', 400, 'BIRTHDATE_INVALID')
    }

    if (age < MIN_REGISTRATION_AGE) {
        throw new ServerError(
            'Todavia no tenes 16 anios para entrar a LOOP',
            403,
            'UNDERAGE_16'
        )
    }

    return { date: parsed, age, isMinorTeen: age >= MIN_REGISTRATION_AGE && age < ADULT_AGE }
}

export function isMinorTeenUser(user, now = new Date()) {
    if (!user?.fecha_nacimiento) return false
    const age = calculateAge(user.fecha_nacimiento, now)
    return age !== null && age >= MIN_REGISTRATION_AGE && age < ADULT_AGE
}

/**
 * Proteccion para usuarios de 16 y 17 anios:
 * Un adulto (>=18) no puede iniciar un mensaje privado no solicitado con un menor (16-17)
 * si no existe una relacion previa (seguimiento mutuo / que el menor lo siga).
 */
export function assertMinorMessagingSafety(sender, recipient, { recipientFollowsSender = false } = {}, now = new Date()) {
    if (!isMinorTeenUser(recipient, now)) return true
    const senderAge = sender?.fecha_nacimiento ? calculateAge(sender.fecha_nacimiento, now) : ADULT_AGE
    const senderIsAdult = senderAge === null || senderAge >= ADULT_AGE

    if (senderIsAdult && !recipientFollowsSender) {
        throw new ServerError(
            'Por seguridad de menores (16-17), no podes iniciar mensajes privados con esta cuenta sin que te siga previamente',
            403,
            'MINOR_DM_RESTRICTED'
        )
    }
    return true
}
