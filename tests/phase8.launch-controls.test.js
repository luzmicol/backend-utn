import test from 'node:test'
import assert from 'node:assert/strict'

import { validateBirthDate, assertMinorMessagingSafety } from '../utils/age.util.js'
import { assertAllowedEmailDomain, isDisposableEmail } from '../utils/emailDomain.util.js'

const FIXED_NOW = new Date('2026-12-23T12:00:00Z')

test('Validacion de edad: bloquea 15 anios, futuras e invalidas; permite 16, 17 (minorTeen) y 18+', () => {
    assert.throws(
        () => validateBirthDate('2011-12-23', FIXED_NOW),
        (err) => err.status === 403 && err.code === 'UNDERAGE_16'
    )
    assert.throws(
        () => validateBirthDate('2028-01-01', FIXED_NOW),
        (err) => err.status === 400 && err.code === 'BIRTHDATE_FUTURE'
    )
    assert.throws(
        () => validateBirthDate('2005-02-30', FIXED_NOW),
        (err) => err.status === 400 && err.code === 'BIRTHDATE_INVALID'
    )

    const age16 = validateBirthDate('2010-12-23', FIXED_NOW)
    assert.equal(age16.age, 16)
    assert.equal(age16.isMinorTeen, true)

    const age17 = validateBirthDate('2009-06-15', FIXED_NOW)
    assert.equal(age17.age, 17)
    assert.equal(age17.isMinorTeen, true)

    const age18 = validateBirthDate('2008-12-23', FIXED_NOW)
    assert.equal(age18.age, 18)
    assert.equal(age18.isMinorTeen, false)
})

test('Proteccion 16-17: adulto no puede iniciar DM no solicitado a menor sin seguimiento previo', () => {
    const adult = { fecha_nacimiento: new Date('1998-05-10') }
    const minor = { fecha_nacimiento: new Date('2010-03-10') }

    assert.throws(
        () => assertMinorMessagingSafety(adult, minor, { recipientFollowsSender: false }, FIXED_NOW),
        (err) => err.status === 403 && err.code === 'MINOR_DM_RESTRICTED'
    )

    assert.equal(
        assertMinorMessagingSafety(adult, minor, { recipientFollowsSender: true }, FIXED_NOW),
        true
    )
})

test('Proveedores de correo: permite proveedores reconocidos y corporativos, bloquea temporales', () => {
    assert.equal(assertAllowedEmailDomain('usuario@gmail.com'), 'gmail.com')
    assert.equal(assertAllowedEmailDomain('usuario@outlook.com'), 'outlook.com')
    assert.equal(assertAllowedEmailDomain('usuario@icloud.com'), 'icloud.com')
    assert.equal(assertAllowedEmailDomain('contacto@miempresa.com.ar'), 'miempresa.com.ar')

    assert.equal(isDisposableEmail('test@mailinator.com'), true)
    assert.equal(isDisposableEmail('test@sub.yopmail.com'), true)

    assert.throws(
        () => assertAllowedEmailDomain('spammer@10minutemail.com'),
        (err) => err.status === 400 && err.code === 'DISPOSABLE_EMAIL_BLOCKED'
    )
})
