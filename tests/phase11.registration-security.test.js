import test from 'node:test'
import assert from 'node:assert/strict'

import auth_service from '../services/auth.services.js'
import user_repository from '../repositories/user.repository.js'
import User from '../models/user.model.js'
import redisClient from '../config/redis.config.js'
import mailer_transporter from '../config/mailer.config.js'
import { resetRegisterCooldownStoreForTests } from '../utils/registerCooldown.util.js'

function mockExternalDeps() {
    const origRedis = redisClient.isAvailable
    const origSendMail = mailer_transporter.sendMail
    const origExists = User.exists
    redisClient.isAvailable = () => false
    mailer_transporter.sendMail = async () => ({ accepted: ['ok@gmail.com'], rejected: [] })
    User.exists = async () => null
    return () => {
        redisClient.isAvailable = origRedis
        mailer_transporter.sendMail = origSendMail
        User.exists = origExists
    }
}

test('1. Registro con edad permitida (>= 16) crea la cuenta y normaliza email sin quitar puntos ni +', async () => {
    const restoreDeps = mockExternalDeps()
    resetRegisterCooldownStoreForTests()

    const origGetByEmail = user_repository.getByEmail
    const origGetByUsername = user_repository.getByUsername
    const origCreate = user_repository.create

    let createdArgs = null
    user_repository.getByEmail = async () => null
    user_repository.getByUsername = async () => null
    user_repository.create = async (nombre, email, password, username, extra) => {
        createdArgs = { nombre, email, username, extra }
        return { _id: '507f1f77bcf86cd799439011', nombre, email, username, email_verificado: false }
    }

    try {
        const res = await auth_service.register(
            'Luz Test',
            '  Luz.Test+Loop@GMAIL.com  ',
            'Password123',
            { fechaNacimiento: '2005-06-15', acceptedTerms: true, remoteIp: '10.0.0.1' }
        )
        assert.ok(res.user)
        assert.equal(createdArgs.email, 'luz.test+loop@gmail.com')
    } finally {
        user_repository.getByEmail = origGetByEmail
        user_repository.getByUsername = origGetByUsername
        user_repository.create = origCreate
        restoreDeps()
    }
})

test('2 y 3. Registro con edad < 16 se rechaza y cambiar la fecha inmediatamente con el mismo email activa enfriamiento temporal', async () => {
    const restoreDeps = mockExternalDeps()
    resetRegisterCooldownStoreForTests()

    await assert.rejects(
        () => auth_service.register('Menor', 'menor.retry@gmail.com', 'Password123', {
            fechaNacimiento: '2015-03-10',
            acceptedTerms: true,
            remoteIp: '10.0.0.2'
        }),
        (err) => err.status === 403 && err.code === 'UNDERAGE_16'
    )

    // Intento inmediato cambiando la fecha a adulto (>= 16) con el mismo email
    await assert.rejects(
        () => auth_service.register('Menor', '  MENOR.RETRY@gmail.com ', 'Password123', {
            fechaNacimiento: '2000-03-10',
            acceptedTerms: true,
            remoteIp: '10.0.0.2'
        }),
        (err) => err.status === 429 && err.code === 'REGISTER_COOLDOWN'
    )

    restoreDeps()
})

test('4. Reintentos repetidos por IP: un unico error no bloquea a otro email en la misma IP, pero 2 rechazos activan cooldown por IP', async () => {
    const restoreDeps = mockExternalDeps()
    resetRegisterCooldownStoreForTests()

    const sharedIp = '10.0.0.99'

    // Primer rechazo por edad en la IP compartida
    await assert.rejects(
        () => auth_service.register('User A', 'user.a@gmail.com', 'Password123', {
            fechaNacimiento: '2015-01-01',
            acceptedTerms: true,
            remoteIp: sharedIp
        }),
        (err) => err.status === 403 && err.code === 'UNDERAGE_16'
    )

    // Otro email en la misma IP NO queda bloqueado por un unico error (pero si tambien falla por edad, llega al umbral de 2)
    await assert.rejects(
        () => auth_service.register('User B', 'user.b@gmail.com', 'Password123', {
            fechaNacimiento: '2016-01-01',
            acceptedTerms: true,
            remoteIp: sharedIp
        }),
        (err) => err.status === 403 && err.code === 'UNDERAGE_16'
    )

    // Tercer intento desde la misma IP (incluso con email nuevo y fecha adulta) -> bloqueado por enfriamiento temporal
    await assert.rejects(
        () => auth_service.register('User C', 'user.c@gmail.com', 'Password123', {
            fechaNacimiento: '1999-01-01',
            acceptedTerms: true,
            remoteIp: sharedIp
        }),
        (err) => err.status === 429 && err.code === 'REGISTER_COOLDOWN'
    )

    restoreDeps()
})

test('5 y 6. Email duplicado (incluyendo mayusculas y espacios) devuelve 409 EMAIL_ALREADY_USED', async () => {
    const restoreDeps = mockExternalDeps()
    resetRegisterCooldownStoreForTests()

    const origGetByEmail = user_repository.getByEmail
    let queriedEmail = null
    user_repository.getByEmail = async (email) => {
        queriedEmail = email
        return { _id: '507f1f77bcf86cd799439012', email: 'duplicado@gmail.com', email_verificado: true }
    }

    try {
        await assert.rejects(
            () => auth_service.register('Duplicado', '  DUPLICADO@Gmail.COM  ', 'Password123', {
                fechaNacimiento: '2000-01-01',
                acceptedTerms: true,
                remoteIp: '10.0.0.5'
            }),
            (err) => err.status === 409 && err.code === 'EMAIL_ALREADY_USED'
        )
        assert.equal(queriedEmail, 'duplicado@gmail.com')
    } finally {
        user_repository.getByEmail = origGetByEmail
        restoreDeps()
    }
})

test('7. Email perteneciente a cuenta no verificada devuelve 409 EMAIL_PENDING_VERIFICATION sin crear segunda cuenta', async () => {
    const restoreDeps = mockExternalDeps()
    resetRegisterCooldownStoreForTests()

    const origGetByEmail = user_repository.getByEmail
    const origCreate = user_repository.create
    let createCalled = false

    user_repository.getByEmail = async () => ({
        _id: '507f1f77bcf86cd799439013',
        email: 'pendiente@gmail.com',
        email_verificado: false
    })
    user_repository.create = async () => {
        createCalled = true
        throw new Error('No deberia llamarse create')
    }

    try {
        await assert.rejects(
            () => auth_service.register('Pendiente', 'pendiente@gmail.com', 'Password123', {
                fechaNacimiento: '2000-01-01',
                acceptedTerms: true,
                remoteIp: '10.0.0.6'
            }),
            (err) => err.status === 409 && err.code === 'EMAIL_PENDING_VERIFICATION'
        )
        assert.equal(createCalled, false)
    } finally {
        user_repository.getByEmail = origGetByEmail
        user_repository.create = origCreate
        restoreDeps()
    }
})

test('8. Dos registros simultaneos con el mismo email: el segundo recibe 409 EMAIL_ALREADY_USED por error 11000 de MongoDB', async () => {
    const restoreDeps = mockExternalDeps()
    resetRegisterCooldownStoreForTests()

    const origGetByEmail = user_repository.getByEmail
    const origGetByUsername = user_repository.getByUsername
    const origCreate = user_repository.create

    const insertedEmails = new Set()
    user_repository.getByEmail = async () => null // Simula condicion de carrera donde ambos leen null
    user_repository.getByUsername = async () => null
    user_repository.create = async (nombre, email, _password, username) => {
        if (insertedEmails.has(email)) {
            const dupErr = new Error('E11000 duplicate key error collection: Usuario index: email_1')
            dupErr.code = 11000
            dupErr.keyPattern = { email: 1 }
            throw dupErr
        }
        insertedEmails.add(email)
        return { _id: '507f1f77bcf86cd799439014', nombre, email, username, email_verificado: false }
    }

    try {
        const results = await Promise.allSettled([
            auth_service.register('Race One', 'race@gmail.com', 'Password123', {
                fechaNacimiento: '2000-01-01',
                acceptedTerms: true,
                remoteIp: '10.0.0.7'
            }),
            auth_service.register('Race Two', '  RACE@gmail.com ', 'Password123', {
                fechaNacimiento: '2000-01-01',
                acceptedTerms: true,
                remoteIp: '10.0.0.8'
            })
        ])

        const fulfilled = results.filter((r) => r.status === 'fulfilled')
        const rejected = results.filter((r) => r.status === 'rejected')

        assert.equal(fulfilled.length, 1)
        assert.equal(rejected.length, 1)
        assert.equal(rejected[0].reason.status, 409)
        assert.equal(rejected[0].reason.code, 'EMAIL_ALREADY_USED')
        assert.equal(insertedEmails.size, 1)
    } finally {
        user_repository.getByEmail = origGetByEmail
        user_repository.getByUsername = origGetByUsername
        user_repository.create = origCreate
        restoreDeps()
    }
})

test('9. Esquema de MongoDB: email define indice unico real, trim y lowercase', () => {
    const emailPath = User.schema.path('email')
    assert.ok(emailPath)
    assert.equal(emailPath.options.required, true)
    assert.equal(emailPath.options.unique, true)
    assert.equal(emailPath.options.trim, true)
    assert.equal(emailPath.options.lowercase, true)

    const indexes = User.schema.indexes()
    const emailUniqueIndex = indexes.find(([fields, opts]) => fields?.email === 1 && opts?.unique === true)
    assert.ok(emailUniqueIndex, 'Debe existir un indice unico sobre email en User.schema')
})
