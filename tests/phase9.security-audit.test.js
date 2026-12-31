import test from 'node:test'
import assert from 'node:assert/strict'
import mongoose from 'mongoose'

import User from '../models/user.model.js'
import { requireLegalNotRejected } from '../middlewares/legal.middleware.js'
import { buildLegalAcceptanceRecord } from '../utils/legal.util.js'
import { PERMISSIONS, hasPermission } from '../utils/permissions.util.js'
import { register as registerController } from '../controllers/auth.controller.js'
import auth_service from '../services/auth.services.js'

test('Legal bypass prevention: requireLegalNotRejected bloquea con 403 a usuario que rechazo, tiene pendiente o desactualizado y permite vigente', async () => {
    const origFindById = User.findById
    try {
        User.findById = () => ({
            select: () => ({
                lean: async () => ({ legal_status: { state: 'rejected' } })
            })
        })
        let errRejected = null
        await requireLegalNotRejected({ user: { id: new mongoose.Types.ObjectId().toString() } }, {}, (e) => { errRejected = e })
        assert.ok(errRejected)
        assert.equal(errRejected.status, 403)
        assert.equal(errRejected.code, 'LEGAL_TERMS_REJECTED')

        User.findById = () => ({
            select: () => ({
                lean: async () => ({ legal_status: { state: 'pending' }, legal_acceptance: null })
            })
        })
        let errPending = null
        await requireLegalNotRejected({ user: { id: new mongoose.Types.ObjectId().toString() } }, {}, (e) => { errPending = e })
        assert.ok(errPending)
        assert.equal(errPending.status, 403)
        assert.equal(errPending.code, 'LEGAL_ACCEPTANCE_REQUIRED')

        User.findById = () => ({
            select: () => ({
                lean: async () => ({
                    legal_status: { state: 'accepted' },
                    legal_acceptance: buildLegalAcceptanceRecord()
                })
            })
        })
        let errAccepted = null
        await requireLegalNotRejected({ user: { id: new mongoose.Types.ObjectId().toString() } }, {}, (e) => { errAccepted = e })
        assert.equal(errAccepted, undefined)
    } finally {
        User.findById = origFindById
    }
})

test('Anti-bot honeypot: registro rechaza silenciosamente con 400 cuando se completa campo oculto website', async () => {
    let statusCode = 200
    let body = null
    const res = {
        status(c) { statusCode = c; return this },
        send(p) { body = p; return this }
    }
    await registerController({ body: { username: 'bot', email: 'bot@gmail.com', password: 'Password123', website: 'http://spam.example' } }, res)
    assert.equal(statusCode, 400)
    assert.equal(body.ok, false)
})

test('NoSQL Injection: auth_service.register rechaza payload con operadores MongoDB en email o username', async () => {
    await assert.rejects(
        () => auth_service.register({ $ne: '' }, { $gt: '' }, 'Password123'),
        (err) => err.status === 400
    )
})

test('Matriz de autorizacion: verifica permisos exactos por rol sin escalamiento', () => {
    assert.equal(hasPermission('user', PERMISSIONS.VIEW_REPORTS), false)
    assert.equal(hasPermission('community_moderator', PERMISSIONS.MODERATE_COMMUNITIES), true)
    assert.equal(hasPermission('community_moderator', PERMISSIONS.VIEW_USER_DOSSIER), false)
    assert.equal(hasPermission('analyst', PERMISSIONS.EXPORT_REPORTS_CSV), true)
    assert.equal(hasPermission('analyst', PERMISSIONS.ISSUE_WARNING), false)
    assert.equal(hasPermission('moderator', PERMISSIONS.INSPECT_REPORTED_MESSAGE), true)
    assert.equal(hasPermission('moderator', PERMISSIONS.ISSUE_PERM_SUSPENSION), false)
    assert.equal(hasPermission('admin', PERMISSIONS.ISSUE_PERM_SUSPENSION), true)
    assert.equal(hasPermission('admin', PERMISSIONS.MANAGE_SUPERADMIN), false)
    assert.equal(hasPermission('superadmin', PERMISSIONS.MANAGE_SUPERADMIN), true)
})
