import test from 'node:test'
import assert from 'node:assert/strict'
import jwt from 'jsonwebtoken'
import ENVIRONMENT from '../config/environment.config.js'
import authMiddleware from '../middlewares/auth.middleware.js'
import { requireLegalNotRejected } from '../middlewares/legal.middleware.js'
import user_repository from '../repositories/user.repository.js'
import User from '../models/user.model.js'
import { CURRENT_LEGAL_VERSIONS } from '../utils/legal.util.js'

const VALID_USER_ID = '507f1f77bcf86cd799439011'

test('Optimizacion auth + legal: requireLegalNotRejected reutiliza datos de authMiddleware sin segunda query a MongoDB', async () => {
    const origGetAuthStatus = user_repository.getAuthStatusById
    const origUserFindById = User.findById

    let authQueries = 0
    let legalExtraQueries = 0

    user_repository.getAuthStatusById = async () => {
        authQueries += 1
        return {
            _id: VALID_USER_ID,
            nombre: 'Luz Test',
            email: 'luz@test.dev',
            rol: 'user',
            activo: true,
            email_verificado: true,
            token_version: 1,
            legal_status: { state: 'accepted' },
            legal_acceptance: {
                terms_version: CURRENT_LEGAL_VERSIONS.terms,
                privacy_version: CURRENT_LEGAL_VERSIONS.privacy,
                guidelines_version: CURRENT_LEGAL_VERSIONS.guidelines,
                accepted_at: new Date()
            }
        }
    }

    User.findById = () => {
        legalExtraQueries += 1
        throw new Error('No deberia ejecutar una segunda consulta a User.findById')
    }

    try {
        const token = jwt.sign(
            { id: VALID_USER_ID, name: 'Luz Test', email: 'luz@test.dev', tv: 1 },
            ENVIRONMENT.JWT_SECRET_KEY,
            { expiresIn: '1h' }
        )

        const req = { headers: { authorization: `Bearer ${token}` } }
        const res = {
            statusCode: 200,
            status(c) { this.statusCode = c; return this },
            send(b) { this.body = b; return this }
        }

        let authErr = null
        await authMiddleware(req, res, (err) => { authErr = err || null })
        assert.equal(authErr, null)
        assert.equal(authQueries, 1)
        assert.equal(req.user.auth_legal_loaded, true)

        let legalErr = null
        await requireLegalNotRejected(req, res, (err) => { legalErr = err || null })
        assert.equal(legalErr, null)
        assert.equal(legalExtraQueries, 0)
    } finally {
        user_repository.getAuthStatusById = origGetAuthStatus
        User.findById = origUserFindById
    }
})

test('Optimizacion auth + legal: sigue bloqueando con 403 si legal_status es rejected o version desactualizada (sin query extra)', async () => {
    const origGetAuthStatus = user_repository.getAuthStatusById
    const origUserFindById = User.findById

    let legalExtraQueries = 0
    User.findById = () => {
        legalExtraQueries += 1
        throw new Error('No deberia ejecutar query extra')
    }

    try {
        const token = jwt.sign(
            { id: VALID_USER_ID, name: 'Luz Test', email: 'luz@test.dev', tv: 0 },
            ENVIRONMENT.JWT_SECRET_KEY,
            { expiresIn: '1h' }
        )

        // Caso 1: rejected
        user_repository.getAuthStatusById = async () => ({
            _id: VALID_USER_ID,
            nombre: 'Luz Test',
            email: 'luz@test.dev',
            rol: 'user',
            activo: true,
            email_verificado: true,
            token_version: 0,
            legal_status: { state: 'rejected' },
            legal_acceptance: null
        })

        const req1 = { headers: { authorization: `Bearer ${token}` } }
        const res1 = { status() { return this }, send() { return this } }
        await authMiddleware(req1, res1, () => {})

        let err1 = null
        await requireLegalNotRejected(req1, res1, (err) => { err1 = err })
        assert.equal(err1?.status, 403)
        assert.equal(err1?.code, 'LEGAL_TERMS_REJECTED')
        assert.equal(legalExtraQueries, 0)

        // Caso 2: version desactualizada
        user_repository.getAuthStatusById = async () => ({
            _id: VALID_USER_ID,
            nombre: 'Luz Test',
            email: 'luz@test.dev',
            rol: 'user',
            activo: true,
            email_verificado: true,
            token_version: 0,
            legal_status: { state: 'accepted' },
            legal_acceptance: { terms_version: '0.9.0', privacy_version: '1.0.0', accepted_at: new Date() }
        })

        const req2 = { headers: { authorization: `Bearer ${token}` } }
        await authMiddleware(req2, res1, () => {})

        let err2 = null
        await requireLegalNotRejected(req2, res1, (err) => { err2 = err })
        assert.equal(err2?.status, 403)
        assert.equal(err2?.code, 'LEGAL_ACCEPTANCE_REQUIRED')
        assert.equal(legalExtraQueries, 0)
    } finally {
        user_repository.getAuthStatusById = origGetAuthStatus
        User.findById = origUserFindById
    }
})
