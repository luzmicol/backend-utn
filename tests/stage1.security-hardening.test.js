import test from 'node:test'
import assert from 'node:assert/strict'
import mongoose from 'mongoose'
import jwt from 'jsonwebtoken'

import ENVIRONMENT from '../config/environment.config.js'
import User from '../models/user.model.js'
import Sanction from '../models/sanction.model.js'
import TrustAlert from '../models/trustAlert.model.js'
import SuspiciousEvent from '../models/suspiciousEvent.model.js'
import ModerationLog from '../models/moderationLog.model.js'
import user_repository from '../repositories/user.repository.js'
import conversation_repository from '../repositories/conversation.repository.js'
import message_repository from '../repositories/message.repository.js'
import follow_repository from '../repositories/follow.repository.js'
import post_repository from '../repositories/post.repository.js'
import block_repository from '../repositories/block.repository.js'
import notification_repository from '../repositories/notification.repository.js'
import report_service from '../services/report.services.js'
import conversation_service from '../services/conversation.services.js'
import like_service from '../services/like.services.js'
import repost_service from '../services/repost.services.js'
import comment_service from '../services/comment.services.js'
import notification_service from '../services/notification.services.js'
import sanction_service from '../services/sanction.services.js'
import trust_safety_service from '../services/trustSafety.services.js'
import { isTrustedMediaPosterUrl } from '../services/media/media.services.js'
import { expireUserSanctions } from '../middlewares/sanction.middleware.js'
import authMiddleware, { authMiddlewareAllowSuspended } from '../middlewares/auth.middleware.js'
import { authenticateSocket, revalidateSocketSession } from '../config/socket.config.js'
import { requireLegalNotRejected } from '../middlewares/legal.middleware.js'
import moderation_log_repository from '../repositories/moderationLog.repository.js'

const oid = () => new mongoose.Types.ObjectId().toString()

test('Stage 1A: report_service.updateUserRole impide que admin degrade a superadmin y exige jerarquia canActOnRole', async () => {
    const origGetAuth = user_repository.getAuthStatusById
    try {
        const superId = oid()
        const adminId = oid()
        user_repository.getAuthStatusById = async () => ({
            _id: superId,
            rol: 'superadmin',
            activo: true
        })

        await assert.rejects(
            () => report_service.updateUserRole(superId, { id: adminId, rol: 'admin' }, 'user'),
            (err) => err.status === 403
        )

        await assert.rejects(
            () => report_service.updateUserRole(oid(), { id: adminId, rol: 'admin' }, 'superadmin'),
            (err) => err.status === 403
        )
    } finally {
        user_repository.getAuthStatusById = origGetAuth
    }
})

test('Stage 1A: report_service.revokeUserSessions permite a superadmin sobre admin y bloquea a admin sobre superadmin', async () => {
    const origGetAuth = user_repository.getAuthStatusById
    const origInc = user_repository.incrementTokenVersion
    const origLog = moderation_log_repository.create
    try {
        const superId = oid()
        const adminId = oid()

        user_repository.getAuthStatusById = async (id) => ({
            _id: id,
            rol: id === superId ? 'superadmin' : 'admin',
            activo: true
        })
        user_repository.incrementTokenVersion = async (id) => ({ _id: id, token_version: 2 })
        moderation_log_repository.create = async () => ({})

        // admin NO puede revocar sesiones de superadmin
        await assert.rejects(
            () => report_service.revokeUserSessions(superId, { id: adminId, rol: 'admin' }),
            (err) => err.status === 403
        )

        // superadmin SI puede revocar sesiones de admin
        const res = await report_service.revokeUserSessions(adminId, { id: superId, rol: 'superadmin' })
        assert.equal(res.revoked, true)
    } finally {
        user_repository.getAuthStatusById = origGetAuth
        user_repository.incrementTokenVersion = origInc
        moderation_log_repository.create = origLog
    }
})

test('Stage 1B: expireUserSanctions reactiva automaticamente cuenta cuya suspension temporal vencio', async () => {
    const origUpdateMany = Sanction.updateMany
    const origFindOne = Sanction.findOne
    const origUserUpdateOne = User.updateOne
    let reactivatedFilter = null
    try {
        Sanction.updateMany = async () => ({ modifiedCount: 1 })
        Sanction.findOne = () => ({ select: () => ({ lean: async () => null }) })
        User.updateOne = async (filter) => {
            reactivatedFilter = filter
            return { modifiedCount: 1 }
        }

        const userId = oid()
        const res = await expireUserSanctions(userId)
        assert.equal(res.expiredCount, 1)
        assert.ok(reactivatedFilter)
        assert.equal(reactivatedFilter._id, userId)
        assert.equal(reactivatedFilter.activo, false)
        assert.equal(reactivatedFilter.inactivation_reason, 'temp_suspension')

        // Si existe otra suspension activa restante, NO intenta reactivar la cuenta
        reactivatedFilter = null
        Sanction.findOne = () => ({ select: () => ({ lean: async () => ({ _id: oid() }) }) })
        await expireUserSanctions(userId)
        assert.equal(reactivatedFilter, null)
    } finally {
        Sanction.updateMany = origUpdateMany
        Sanction.findOne = origFindOne
        User.updateOne = origUserUpdateOne
    }
})

test('Stage 1B+: cuenta con admin_deactivation o self_deleted nunca obtiene token appeal_only ni se reactiva', async () => {
    const origGetAuth = user_repository.getAuthStatusById
    try {
        const userId = oid()
        const token = jwt.sign(
            { id: userId, name: 'Admin Disabled', email: 'dis@gmail.com', tv: 1, scope: 'appeal_only' },
            ENVIRONMENT.JWT_SECRET_KEY,
            { expiresIn: '1h' }
        )

        for (const reason of ['admin_deactivation', 'self_deleted']) {
            user_repository.getAuthStatusById = async () => ({
                _id: userId,
                nombre: 'Disabled',
                email: reason === 'self_deleted' ? `deleted_${userId}@deleted.loop.invalid` : 'dis@gmail.com',
                activo: false,
                inactivation_reason: reason,
                email_verificado: true,
                rol: 'user',
                token_version: 1
            })

            let statusCode = null
            await authMiddlewareAllowSuspended(
                { headers: { authorization: `Bearer ${token}` } },
                { status(c) { statusCode = c; return this }, send() { return this } },
                () => { assert.fail(`No deberia permitir ${reason}`) }
            )
            assert.equal(statusCode, 401)
        }
    } finally {
        user_repository.getAuthStatusById = origGetAuth
    }
})

test('Stage 1F+: revalidateSocketSession desconecta y emite session:revoked si token_version cambio en otra instancia', async () => {
    const origGetAuth = user_repository.getAuthStatusById
    try {
        const userId = oid()
        user_repository.getAuthStatusById = async () => ({
            _id: userId,
            activo: true,
            email_verificado: true,
            token_version: 5
        })

        let emittedEvent = null
        let disconnected = false
        const fakeSocket = {
            user: { id: userId },
            tokenVersion: 4,
            emit(evt, payload) { emittedEvent = { evt, payload } },
            disconnect(force) { disconnected = Boolean(force) }
        }

        const ok = await revalidateSocketSession(fakeSocket)
        assert.equal(ok, false)
        assert.equal(disconnected, true)
        assert.equal(emittedEvent?.evt, 'session:revoked')
    } finally {
        user_repository.getAuthStatusById = origGetAuth
    }
})

test('Stage 1B/1F: token appeal_only rechazado en authMiddleware y sockets, permitido solo en authMiddlewareAllowSuspended', async () => {
    const origGetAuth = user_repository.getAuthStatusById
    const origUpdateMany = Sanction.updateMany
    const origFindOne = Sanction.findOne
    try {
        const userId = oid()
        const token = jwt.sign(
            { id: userId, name: 'Suspended User', email: 'sus@gmail.com', tv: 1, scope: 'appeal_only' },
            ENVIRONMENT.JWT_SECRET_KEY,
            { expiresIn: '1h' }
        )

        user_repository.getAuthStatusById = async () => ({
            _id: userId,
            nombre: 'Suspended User',
            email: 'sus@gmail.com',
            activo: false,
            email_verificado: true,
            rol: 'user',
            token_version: 1
        })
        Sanction.updateMany = async () => ({ modifiedCount: 0 })
        Sanction.findOne = () => ({
            select: () => ({
                lean: async () => ({
                    _id: oid(),
                    tipo: 'temp_suspension',
                    motivo: 'test',
                    fecha_vencimiento: new Date(Date.now() + 3600000),
                    apelable: true
                })
            })
        })

        // 1. authMiddleware normal -> 403 ACCOUNT_SUSPENDED
        let statusNormal = null
        let bodyNormal = null
        await authMiddleware(
            { headers: { authorization: `Bearer ${token}` } },
            { status(c) { statusNormal = c; return this }, send(p) { bodyNormal = p; return this } },
            () => { assert.fail('No deberia pasar authMiddleware normal') }
        )
        assert.equal(statusNormal, 403)
        assert.equal(bodyNormal.code, 'ACCOUNT_SUSPENDED')

        // 2. Socket.IO -> AUTH_INVALID
        let socketErr = null
        await authenticateSocket({ handshake: { auth: { token } } }, (e) => { socketErr = e })
        assert.ok(socketErr)
        assert.equal(socketErr.message, 'AUTH_INVALID')

        // 3. authMiddlewareAllowSuspended -> permitido con request.user.suspended = true
        const req = { headers: { authorization: `Bearer ${token}` } }
        let passed = false
        await authMiddlewareAllowSuspended(
            req,
            { status() { return this }, send() { return this } },
            () => { passed = true }
        )
        assert.equal(passed, true)
        assert.equal(req.user.suspended, true)
        assert.equal(req.user.appeal_only, true)
    } finally {
        user_repository.getAuthStatusById = origGetAuth
        Sanction.updateMany = origUpdateMany
        Sanction.findOne = origFindOne
    }
})

test('Stage 1C: createOrGetConversation aplica assertMinorMessagingSafety en backend (adulto -> menor 16-17 sin follow)', async () => {
    const origGetPublic = user_repository.getPublicById
    const origBlocked = block_repository.isBlockedEitherWay
    const origFindConv = conversation_repository.findByParticipantsKey
    const origUserFindById = User.findById
    const origFollow = follow_repository.getByFollowerAndFollowed
    try {
        const adultId = oid()
        const minorId = oid()
        const nowYear = new Date().getUTCFullYear()

        user_repository.getPublicById = async () => ({ _id: minorId, activo: true, email_verificado: true })
        block_repository.isBlockedEitherWay = async () => false
        conversation_repository.findByParticipantsKey = async () => null
        follow_repository.getByFollowerAndFollowed = async () => null
        User.findById = (id) => ({
            select: () => ({
                lean: async () => ({
                    _id: id,
                    fecha_nacimiento: id === adultId
                        ? new Date(Date.UTC(nowYear - 25, 0, 1))
                        : new Date(Date.UTC(nowYear - 16, 0, 1))
                })
            })
        })

        await assert.rejects(
            () => conversation_service.createOrGetConversation(adultId, minorId),
            (err) => err.status === 403 && err.code === 'MINOR_DM_RESTRICTED'
        )
    } finally {
        user_repository.getPublicById = origGetPublic
        block_repository.isBlockedEitherWay = origBlocked
        conversation_repository.findByParticipantsKey = origFindConv
        User.findById = origUserFindById
        follow_repository.getByFollowerAndFollowed = origFollow
    }
})

test('Stage 1D: requireLegalNotRejected bloquea versiones legales desactualizadas', async () => {
    const origFindById = User.findById
    try {
        User.findById = () => ({
            select: () => ({
                lean: async () => ({
                    legal_status: { state: 'accepted' },
                    legal_acceptance: {
                        terms_version: '0.9.0',
                        privacy_version: '1.0.0',
                        guidelines_version: '1.0.0',
                        accepted_at: new Date()
                    }
                })
            })
        })
        let err = null
        await requireLegalNotRejected({ user: { id: oid() } }, {}, (e) => { err = e })
        assert.ok(err)
        assert.equal(err.status, 403)
        assert.equal(err.code, 'LEGAL_ACCEPTANCE_REQUIRED')
    } finally {
        User.findById = origFindById
    }
})

test('Stage 1E: bloqueos impiden likes, reposts, comentarios y notificaciones sociales entre usuarios bloqueados', async () => {
    const origGetPost = post_repository.getActiveById
    const origBlocked = block_repository.isBlockedEitherWay
    const origNotifCreate = notification_repository.create
    let notifCalled = false
    try {
        const userA = oid()
        const userB = oid()
        const postId = oid()

        post_repository.getActiveById = async () => ({ _id: postId, fk_id_usuario: userB, activo: true })
        block_repository.isBlockedEitherWay = async () => true
        notification_repository.create = async () => { notifCalled = true; return null }

        await assert.rejects(() => like_service.likePost(postId, userA), (e) => e.status === 403)
        await assert.rejects(() => repost_service.repostPost(postId, userA), (e) => e.status === 403)
        await assert.rejects(() => comment_service.createComment(postId, userA, 'hola'), (e) => e.status === 403)

        const notif = await notification_service.notify({ recipient_id: userB, actor_id: userA, tipo: 'mention', post_id: postId })
        assert.equal(notif, null)
        assert.equal(notifCalled, false)
    } finally {
        post_repository.getActiveById = origGetPost
        block_repository.isBlockedEitherWay = origBlocked
        notification_repository.create = origNotifCreate
    }
})

test('Stage 1G: updateGroupInfo reconoce correctamente al owner/admin del grupo (fix requesterMember vs member)', async () => {
    const origGetConv = conversation_repository.getById
    const origUpdateConv = conversation_repository.updateById
    const origSysEvent = message_repository.createSystemEvent
    try {
        const convId = oid()
        const ownerId = oid()
        const conv = {
            _id: convId,
            tipo: 'group',
            nombre: 'Viejo nombre',
            imagen_url: '',
            participantes: [ownerId, oid(), oid()],
            miembros_grupo: [{ usuario: ownerId, rol: 'owner', fecha_ingreso: new Date() }]
        }
        conversation_repository.getById = async () => conv
        conversation_repository.updateById = async (_id, data) => ({ ...conv, ...data })
        message_repository.createSystemEvent = async () => ({})

        const updated = await conversation_service.updateGroupInfo(convId, ownerId, { nombre: 'Nuevo nombre' })
        assert.equal(updated.nombre, 'Nuevo nombre')
    } finally {
        conversation_repository.getById = origGetConv
        conversation_repository.updateById = origUpdateConv
        message_repository.createSystemEvent = origSysEvent
    }
})

test('Stage 1G: TrustAlert index no combina sparse con partialFilterExpression', () => {
    const indexes = TrustAlert.schema.indexes()
    for (const [, opts] of indexes) {
        assert.equal(
            Boolean(opts.sparse && opts.partialFilterExpression),
            false,
            'MongoDB no permite combinar sparse y partialFilterExpression en el mismo indice'
        )
    }
})

test('Stage 1G: isTrustedMediaPosterUrl acepta solo dominios confiables de Vercel Blob / Cloudinary', () => {
    assert.equal(isTrustedMediaPosterUrl('https://res.cloudinary.com/demo/image/upload/v1/poster.jpg'), true)
    assert.equal(isTrustedMediaPosterUrl('https://abc.public.blob.vercel-storage.com/posts/x.webp'), true)
    assert.equal(isTrustedMediaPosterUrl('https://evil.example.com/tracker.png'), false)
    assert.equal(isTrustedMediaPosterUrl('http://res.cloudinary.com/demo/poster.jpg'), false)
    assert.equal(isTrustedMediaPosterUrl('https://user:pass@res.cloudinary.com/poster.jpg'), false)
})

test('Stage 1G: filtros staff rechazan operadores NoSQL en sanciones, alertas, eventos sospechosos y logs', async () => {
    const origSanctionUpdate = Sanction.updateMany
    const origSanctionFind = Sanction.find
    const origSanctionCount = Sanction.countDocuments
    const origSuspFind = SuspiciousEvent.find
    const origSuspCount = SuspiciousEvent.countDocuments
    const origAlertFind = TrustAlert.find
    const origAlertCount = TrustAlert.countDocuments
    const origLogFind = ModerationLog.find
    const origLogCount = ModerationLog.countDocuments
    const capturedFilters = []

    const makeChain = (f) => {
        capturedFilters.push(f)
        return {
            sort: () => ({ skip: () => ({ limit: () => ({ populate: () => ({ populate: () => ({ lean: async () => [] }), lean: async () => [] }), lean: async () => [] }) }) })
        }
    }

    try {
        Sanction.updateMany = async () => ({ modifiedCount: 0 })
        Sanction.find = makeChain
        Sanction.countDocuments = async () => 0
        SuspiciousEvent.find = makeChain
        SuspiciousEvent.countDocuments = async () => 0
        TrustAlert.find = makeChain
        TrustAlert.countDocuments = async () => 0
        ModerationLog.find = makeChain
        ModerationLog.countDocuments = async () => 0

        await sanction_service.listSanctions({ estado: { $ne: 'revoked' }, tipo: { $gt: '' } })
        await trust_safety_service.listSuspiciousEvents({ estado: { $ne: 'dismissed' } })
        await trust_safety_service.listAlerts({ estado: { $ne: 'resolved' } })
        await moderation_log_repository.getPaginated({ accion: { $ne: 'failed_action' } })

        assert.equal(capturedFilters.length, 4)
        for (const f of capturedFilters) {
            assert.deepEqual(f, {})
        }
    } finally {
        Sanction.updateMany = origSanctionUpdate
        Sanction.find = origSanctionFind
        Sanction.countDocuments = origSanctionCount
        SuspiciousEvent.find = origSuspFind
        SuspiciousEvent.countDocuments = origSuspCount
        TrustAlert.find = origAlertFind
        TrustAlert.countDocuments = origAlertCount
        ModerationLog.find = origLogFind
        ModerationLog.countDocuments = origLogCount
    }
})
