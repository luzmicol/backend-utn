import test from 'node:test'
import assert from 'node:assert/strict'
import mongoose from 'mongoose'

import { PERMISSIONS, hasPermission, canActOnRole } from '../utils/permissions.util.js'
import { requirePermission } from '../middlewares/role.middleware.js'
import { requireNoRestriction } from '../middlewares/sanction.middleware.js'
import Sanction from '../models/sanction.model.js'
import Appeal from '../models/appeal.model.js'
import ModerationLog from '../models/moderationLog.model.js'
import { VALID_REPORT_TRANSITIONS } from '../models/report.model.js'
import sanction_service from '../services/sanction.services.js'
import appeal_service from '../services/appeal.services.js'
import trust_safety_service from '../services/trustSafety.services.js'

test('RBAC granular: matriz de permisos y jerarquia de roles protege contra escalamiento', () => {
    assert.equal(hasPermission('user', PERMISSIONS.VIEW_DASHBOARD), false)
    assert.equal(hasPermission('analyst', PERMISSIONS.VIEW_DASHBOARD), true)
    assert.equal(hasPermission('analyst', PERMISSIONS.ISSUE_WARNING), false)
    assert.equal(hasPermission('junior_moderator', PERMISSIONS.ISSUE_WARNING), true)
    assert.equal(hasPermission('junior_moderator', PERMISSIONS.ISSUE_PERM_SUSPENSION), false)
    assert.equal(hasPermission('admin', PERMISSIONS.MANAGE_SUPERADMIN), false)
    assert.equal(hasPermission('superadmin', PERMISSIONS.MANAGE_SUPERADMIN), true)

    assert.equal(canActOnRole('moderator', 'admin'), false)
    assert.equal(canActOnRole('moderator', 'moderator'), false)
    assert.equal(canActOnRole('admin', 'moderator'), true)
    assert.equal(canActOnRole('superadmin', 'admin'), true)
})

test('requirePermission middleware: bloquea con 403 a usuario comun y permite a rol autorizado', () => {
    const mw = requirePermission(PERMISSIONS.VIEW_REPORTS)

    let errUser = null
    mw({ user: { id: 'u1', rol: 'user' } }, {}, (err) => { errUser = err })
    assert.ok(errUser)
    assert.equal(errUser.status, 403)

    let errMod = null
    mw({ user: { id: 'm1', rol: 'moderator' } }, {}, (err) => { errMod = err })
    assert.equal(errMod, undefined)
})

test('Sanciones: requireNoRestriction bloquea accion restringida con 403 y permite cuando no hay sancion activa', async () => {
    const origUpdateMany = Sanction.updateMany
    const origFindOne = Sanction.findOne

    try {
        Sanction.updateMany = async () => ({ modifiedCount: 0 })
        Sanction.findOne = () => ({
            select: () => ({
                lean: async () => ({ tipo: 'restriction', restricciones: ['no_post'], motivo: 'Spam' })
            })
        })

        const mw = requireNoRestriction('no_post')
        let errBlocked = null
        await mw({ user: { id: new mongoose.Types.ObjectId().toString() } }, {}, (err) => { errBlocked = err })
        assert.ok(errBlocked)
        assert.equal(errBlocked.status, 403)

        Sanction.findOne = () => ({
            select: () => ({ lean: async () => null })
        })
        let errAllowed = null
        await mw({ user: { id: new mongoose.Types.ObjectId().toString() } }, {}, (err) => { errAllowed = err })
        assert.equal(errAllowed, undefined)
    } finally {
        Sanction.updateMany = origUpdateMany
        Sanction.findOne = origFindOne
    }
})

test('Sanciones: junior_moderator no puede aplicar suspension permanente ni sancionarse a si mismo', async () => {
    const actorId = new mongoose.Types.ObjectId().toString()
    const targetId = new mongoose.Types.ObjectId().toString()

    await assert.rejects(
        () => sanction_service.issueSanction({ id: actorId, rol: 'junior_moderator' }, {
            fk_id_usuario: targetId,
            tipo: 'perm_suspension',
            motivo: 'Intento sin permiso'
        }),
        (err) => err.status === 403
    )

    await assert.rejects(
        () => sanction_service.issueSanction({ id: actorId, rol: 'admin' }, {
            fk_id_usuario: actorId,
            tipo: 'warning',
            motivo: 'Autosancion'
        }),
        (err) => err.status === 400
    )
})

test('Apelaciones: impide apelar sancion ajena (IDOR) y aplica separacion de revisores', async () => {
    const ownerId = new mongoose.Types.ObjectId()
    const otherUserId = new mongoose.Types.ObjectId()
    const modId = new mongoose.Types.ObjectId()
    const sanctionId = new mongoose.Types.ObjectId()
    const appealId = new mongoose.Types.ObjectId()

    const origSanctionFindById = Sanction.findById
    const origAppealFindById = Appeal.findById

    try {
        Sanction.findById = async () => ({
            _id: sanctionId,
            fk_id_usuario: ownerId,
            apelable: true,
            estado: 'active'
        })

        await assert.rejects(
            () => appeal_service.createAppeal(otherUserId.toString(), {
                fk_id_sancion: sanctionId.toString(),
                motivo: 'Intento de apelar sancion de otra cuenta'
            }),
            (err) => err.status === 403
        )

        Appeal.findById = () => ({
            populate: async () => ({
                _id: appealId,
                estado: 'pending',
                fk_id_sancion: { _id: sanctionId, fk_id_moderador: modId }
            })
        })

        await assert.rejects(
            () => appeal_service.resolveAppeal(appealId.toString(), { id: modId.toString(), rol: 'moderator' }, {
                estado: 'rejected',
                decision: 'uphold',
                nota_resolucion: 'Intento de revisar propia sancion'
            }),
            (err) => err.status === 403
        )
    } finally {
        Sanction.findById = origSanctionFindById
        Appeal.findById = origAppealFindById
    }
})

test('Auditoria: bloquea mutacion y eliminacion de registros de ModerationLog a nivel aplicacion', async () => {
    await assert.rejects(
        () => ModerationLog.updateOne({ _id: new mongoose.Types.ObjectId() }, { $set: { motivo: 'tampered' } }),
        /inmutables/
    )
    await assert.rejects(
        () => ModerationLog.deleteOne({ _id: new mongoose.Types.ObjectId() }),
        /inmutables/
    )
})

test('Denuncias y roles: transiciones de estado definidas y bloqueo de asignacion de superadmin por admin', async () => {
    assert.ok(VALID_REPORT_TRANSITIONS.pending.includes('reviewing'))
    assert.ok(VALID_REPORT_TRANSITIONS.pending.includes('escalated'))
    assert.equal(VALID_REPORT_TRANSITIONS.archived.includes('new'), false)

    await assert.rejects(
        () => trust_safety_service.updateRoleGranular(
            new mongoose.Types.ObjectId().toString(),
            { id: new mongoose.Types.ObjectId().toString(), rol: 'admin' },
            'superadmin',
            'Escalamiento no autorizado'
        ),
        (err) => err.status === 403
    )
})

import User from '../models/user.model.js'
import Community from '../models/community.model.js'
import CommunityMember from '../models/communityMember.model.js'
import SuspiciousEvent from '../models/suspiciousEvent.model.js'
import TrustAlert from '../models/trustAlert.model.js'
import { evaluateSuspiciousSignal, resetSuspiciousActivityMemoryForTests } from '../services/suspiciousActivity.services.js'

test('Sanciones fail-closed: un error de MongoDB en requireNoRestriction nunca permite ejecutar la accion', async () => {
    const origUpdateMany = Sanction.updateMany
    try {
        Sanction.updateMany = async () => { throw new Error('MongoDB connection lost') }
        const mw = requireNoRestriction('no_message')
        let capturedErr = null
        await mw({ user: { id: new mongoose.Types.ObjectId().toString() } }, {}, (err) => { capturedErr = err })
        assert.ok(capturedErr instanceof Error)
        assert.match(capturedErr.message, /MongoDB connection lost/)
    } finally {
        Sanction.updateMany = origUpdateMany
    }
})

test('Privacidad User.toJSON: nunca expone notas_internas, bajo_observacion, token_version ni password', () => {
    const doc = new User({
        nombre: 'Usuario Prueba',
        email: 'privacidad@example.com',
        password: 'hashed_secret_password',
        token_version: 3,
        bajo_observacion: true,
        notas_internas: [{ fk_id_autor: new mongoose.Types.ObjectId(), contenido: 'Nota confidencial de investigacion' }]
    })
    const serialized = doc.toJSON()
    assert.equal(serialized.password, undefined)
    assert.equal(serialized.token_version, undefined)
    assert.equal(serialized.notas_internas, undefined)
    assert.equal(serialized.bajo_observacion, undefined)
})

test('Auditoria: replaceOne tambien es bloqueado por los hooks de inmutabilidad', async () => {
    await assert.rejects(
        () => ModerationLog.replaceOne({ _id: new mongoose.Types.ObjectId() }, { motivo: 'replaced' }),
        /inmutables/
    )
})

test('Scope community_moderator: listCommunitiesForModeration restringe el filtro a comunidades gestionadas por el actor', async () => {
    const allowedCommunityId = new mongoose.Types.ObjectId()
    const origMemberFind = CommunityMember.find
    const origCommunityFind = Community.find
    const origCommunityCount = Community.countDocuments
    const origReportAgg = (await import('../models/report.model.js')).default.aggregate

    let capturedFilter = null
    try {
        CommunityMember.find = () => ({
            select: () => ({
                lean: async () => [{ fk_id_comunidad: allowedCommunityId }]
            })
        })
        Community.find = (filter) => {
            capturedFilter = filter
            return {
                sort: () => ({
                    skip: () => ({
                        limit: () => ({
                            populate: () => ({
                                lean: async () => []
                            })
                        })
                    })
                })
            }
        }
        Community.countDocuments = async () => 0
        ;(await import('../models/report.model.js')).default.aggregate = async () => []

        await trust_safety_service.listCommunitiesForModeration(
            { page: 1, limit: 10 },
            { id: new mongoose.Types.ObjectId().toString(), rol: 'community_moderator' }
        )

        assert.ok(capturedFilter?._id?.$in)
        assert.equal(String(capturedFilter._id.$in[0]), String(allowedCommunityId))
    } finally {
        CommunityMember.find = origMemberFind
        Community.find = origCommunityFind
        Community.countDocuments = origCommunityCount
        ;(await import('../models/report.model.js')).default.aggregate = origReportAgg
    }
})

test('Deteccion actividad sospechosa: dispara evento al superar umbral y deduplica dentro del cooldown', async () => {
    resetSuspiciousActivityMemoryForTests()
    const userId = new mongoose.Types.ObjectId().toString()
    const origEventCreate = SuspiciousEvent.create
    const origAlertCreate = TrustAlert.create
    let eventsCreated = 0
    let alertsCreated = 0

    try {
        SuspiciousEvent.create = async (doc) => { eventsCreated += 1; return doc }
        TrustAlert.create = async (doc) => { alertsCreated += 1; return doc }

        // Umbral de repetitive_communities = 3
        const r1 = await evaluateSuspiciousSignal(userId, 'repetitive_communities')
        const r2 = await evaluateSuspiciousSignal(userId, 'repetitive_communities')
        const r3 = await evaluateSuspiciousSignal(userId, 'repetitive_communities')
        const r4 = await evaluateSuspiciousSignal(userId, 'repetitive_communities')

        assert.equal(r1.triggered, false)
        assert.equal(r2.triggered, false)
        assert.equal(r3.triggered, true)
        assert.equal(r4.triggered, false)
        assert.equal(r4.deduplicated, true)
        assert.equal(eventsCreated, 1)
        assert.equal(alertsCreated, 1)
    } finally {
        SuspiciousEvent.create = origEventCreate
        TrustAlert.create = origAlertCreate
    }
})
