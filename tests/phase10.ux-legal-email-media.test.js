import test from 'node:test'
import assert from 'node:assert/strict'

import auth_service from '../services/auth.services.js'
import User from '../models/user.model.js'
import redisClient from '../config/redis.config.js'
import { resetRegisterCooldownStoreForTests } from '../utils/registerCooldown.util.js'
import {
    CURRENT_LEGAL_VERSIONS,
    buildLegalAcceptanceRecord,
    hasAcceptedCurrentLegal
} from '../utils/legal.util.js'
import verificationEmail, { verificationEmailText } from '../utils/email-templates/verification-email.js'

test('Registro: rechaza si falta fecha_nacimiento o si acceptedTerms no es true', async () => {
    const origRedis = redisClient.isAvailable
    redisClient.isAvailable = () => false
    resetRegisterCooldownStoreForTests()
    try {
    await assert.rejects(
        () => auth_service.register('Usuario Test', 'nuevo@gmail.com', 'Password123', {
            fechaNacimiento: null,
            acceptedTerms: true
        }),
        (err) => err.status === 400 && err.code === 'BIRTHDATE_REQUIRED'
    )

    await assert.rejects(
        () => auth_service.register('Usuario Test', 'nuevo@gmail.com', 'Password123', {
            fechaNacimiento: '2000-05-15',
            acceptedTerms: undefined
        }),
        (err) => err.status === 400 && err.code === 'LEGAL_ACCEPTANCE_REQUIRED'
    )

    await assert.rejects(
        () => auth_service.register('Usuario Test', 'nuevo@gmail.com', 'Password123', {
            fechaNacimiento: '2000-05-15',
            acceptedTerms: false
        }),
        (err) => err.status === 400 && err.code === 'LEGAL_ACCEPTANCE_REQUIRED'
    )

    await assert.rejects(
        () => auth_service.register('Usuario Menor', 'menor@gmail.com', 'Password123', {
            fechaNacimiento: '2015-01-01',
            acceptedTerms: true
        }),
        (err) => err.status === 403 && err.code === 'UNDERAGE_16'
    )
    } finally {
        redisClient.isAvailable = origRedis
    }
})

test('Versionado legal: primera publicacion oficial 1.0.0 aceptada no requiere re-aceptacion; borrador interno 1.1.0 o sin aceptacion si', () => {
    assert.equal(CURRENT_LEGAL_VERSIONS.terms, '1.0.0')
    assert.equal(CURRENT_LEGAL_VERSIONS.privacy, '1.0.0')
    assert.equal(CURRENT_LEGAL_VERSIONS.guidelines, '1.0.0')

    const newUser = { legal_acceptance: buildLegalAcceptanceRecord() }
    assert.equal(hasAcceptedCurrentLegal(newUser), true)

    const internalDraftUser = {
        legal_acceptance: {
            terms_version: '1.1.0',
            privacy_version: '1.1.0',
            guidelines_version: '1.1.0',
            accepted_at: new Date('2026-01-01T00:00:00Z')
        }
    }
    assert.equal(hasAcceptedCurrentLegal(internalDraftUser), false)
    assert.equal(hasAcceptedCurrentLegal({}), false)
})

test('Privacidad fecha_nacimiento: User.toJSON nunca expone fecha_nacimiento', () => {
    const doc = new User({
        nombre: 'Test User',
        email: 'priv@gmail.com',
        password: 'hashed_password',
        fecha_nacimiento: new Date('2009-04-10')
    })
    const serialized = doc.toJSON()
    assert.equal('fecha_nacimiento' in serialized, false)
    assert.equal('password' in serialized, false)
})

test('Email de verificacion: HTML inline OLED sin forzar color-scheme y texto plano valido', () => {
    const link = 'https://loop.example.com/verify-email?verification_token=abc.def.ghi'
    const html = verificationEmail(link, { logoUrl: 'https://loop.example.com/loop-email-logo.png' })
    const text = verificationEmailText(link)

    assert.ok(html.includes(link))
    assert.ok(html.includes('bgcolor="#09090d"'))
    assert.ok(html.includes('background-color:#12121a'))
    assert.ok(html.includes('24 horas'))
    assert.ok(html.includes('ignorar este correo'))
    assert.equal(html.includes('name="color-scheme"'), false)
    assert.equal(html.includes('name="supported-color-schemes"'), false)

    assert.ok(text.includes(link))
    assert.ok(text.includes('24 horas'))
    assert.ok(text.includes('ignorar este correo'))
})
