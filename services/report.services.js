import mongoose from 'mongoose'
import {
    REPORT_RESOURCE_TYPES,
    REPORT_REASONS,
    REPORT_STATUSES
} from '../models/report.model.js'
import User from '../models/user.model.js'
import Post from '../models/post.model.js'
import Comment from '../models/comment.model.js'
import Community from '../models/community.model.js'
import Message from '../models/message.model.js'
import Conversation from '../models/conversation.model.js'
import report_repository from '../repositories/report.repository.js'
import moderation_log_repository from '../repositories/moderationLog.repository.js'
import user_repository from '../repositories/user.repository.js'
import post_repository from '../repositories/post.repository.js'
import comment_repository from '../repositories/comment.repository.js'
import notification_service from './notification.services.js'
import { invalidateTrendingCache } from './explore.services.js'
import { disconnectUserSockets } from '../config/socket.config.js'
import { ROLES, STAFF_ROLES, PERMISSIONS, hasPermission, canActOnRole } from '../utils/permissions.util.js'
import ServerError from '../utils/error.util.js'

const REASON_LABELS_ES = {
    spam: 'spam o contenido engañoso',
    harassment: 'acoso o intimidación',
    bullying: 'acoso o intimidación',
    hate_speech: 'odio o discriminación',
    discrimination: 'odio o discriminación',
    nsfw: 'contenido sexual o inapropiado',
    violence: 'violencia o contenido peligroso',
    threats: 'violencia o contenido peligroso',
    impersonation: 'suplantación de identidad o fraude',
    scam: 'suplantación de identidad o fraude',
    fake_account: 'suplantación de identidad o fraude',
    misleading_ads: 'spam o contenido engañoso',
    doxxing: 'exposición de información personal',
    illegal_content: 'contenido ilegal',
    misinformation: 'desinformación',
    other: 'otro motivo'
}

const RESOURCE_LABELS_ES = {
    post: 'Una publicación',
    comment: 'Un comentario',
    user: 'El perfil',
    community: 'Una comunidad',
    message: 'Un mensaje',
    conversation: 'Una conversación'
}

const VALID_ROLES = ROLES

async function assertTargetExists(tipo_recurso, recurso_id, reporter_id = null) {
    let exists = null
    if (tipo_recurso === 'user') exists = await User.exists({ _id: recurso_id })
    else if (tipo_recurso === 'post') exists = await Post.exists({ _id: recurso_id, activo: true })
    else if (tipo_recurso === 'comment') exists = await Comment.exists({ _id: recurso_id, activo: true })
    else if (tipo_recurso === 'community') exists = await Community.exists({ _id: recurso_id, activa: true })
    else if (tipo_recurso === 'message') {
        const msg = await Message.findOne({ _id: recurso_id, activo: true }).select('_id fk_id_conversacion').lean()
        if (msg && reporter_id) {
            const conv = await Conversation.findById(msg.fk_id_conversacion).select('participantes').lean()
            const isParticipant = conv && (conv.participantes || []).some((p) => String(p) === String(reporter_id))
            if (!isParticipant) {
                throw new ServerError('No tienes permisos para denunciar este mensaje', 403)
            }
        }
        exists = msg
    } else if (tipo_recurso === 'conversation') {
        const conv = await Conversation.findById(recurso_id).select('_id participantes').lean()
        if (conv && reporter_id) {
            const isParticipant = (conv.participantes || []).some((p) => String(p) === String(reporter_id))
            if (!isParticipant) {
                throw new ServerError('No tienes permisos para denunciar esta conversacion', 403)
            }
        }
        exists = conv
    }

    if (!exists) {
        throw new ServerError('El recurso denunciado no existe o ya no esta disponible', 404)
    }
}

async function recordModerationLog({ actor, accion, tipo_objetivo, objetivo_id, motivo = '', resultado = 'ok', detalles = {} }) {
    try {
        await moderation_log_repository.create({
            fk_id_actor: actor.id,
            actor_rol: actor.rol || 'moderator',
            accion,
            tipo_objetivo,
            objetivo_id,
            motivo: typeof motivo === 'string' ? motivo.trim().slice(0, 1000) : '',
            resultado,
            detalles
        })
    } catch (error) {
        console.error('[ModerationLog] No se pudo registrar auditoria:', error?.message || error)
    }
}

async function createReport(reporter_id, { tipo_recurso, recurso_id, motivo, descripcion = '' } = {}) {
    if (!REPORT_RESOURCE_TYPES.includes(tipo_recurso)) {
        throw new ServerError('Tipo de recurso invalido', 400)
    }

    if (!recurso_id || !mongoose.Types.ObjectId.isValid(recurso_id)) {
        throw new ServerError('ID de recurso invalido', 400)
    }

    if (!REPORT_REASONS.includes(motivo)) {
        throw new ServerError('Motivo de denuncia invalido', 400)
    }

    if (tipo_recurso === 'user' && String(reporter_id) === String(recurso_id)) {
        throw new ServerError('No puedes denunciarte a ti mismo', 400)
    }

    await assertTargetExists(tipo_recurso, recurso_id, reporter_id)

    const safeDescription = typeof descripcion === 'string' ? descripcion.trim().slice(0, 1000) : ''

    const existing = await report_repository.findExistingOpenReport(reporter_id, tipo_recurso, recurso_id)
    if (existing) {
        throw new ServerError('Ya existe una denuncia pendiente para este recurso', 409)
    }

    try {
        const created = await report_repository.create({
            fk_id_denunciante: reporter_id,
            tipo_recurso,
            recurso_id,
            motivo,
            descripcion: safeDescription
        })

        // Notificar al equipo de moderacion con texto natural y acceso directo al caso
        try {
            let targetHandle = ''
            if (tipo_recurso === 'post') {
                const p = await Post.findById(recurso_id).populate('fk_id_usuario', 'nombre username').lean()
                targetHandle = p?.fk_id_usuario?.username ? `@${p.fk_id_usuario.username}` : (p?.fk_id_usuario?.nombre || '')
            } else if (tipo_recurso === 'comment') {
                const c = await Comment.findById(recurso_id).populate('fk_id_usuario', 'nombre username').lean()
                targetHandle = c?.fk_id_usuario?.username ? `@${c.fk_id_usuario.username}` : (c?.fk_id_usuario?.nombre || '')
            } else if (tipo_recurso === 'user') {
                const u = await User.findById(recurso_id).select('nombre username').lean()
                targetHandle = u?.username ? `@${u.username}` : (u?.nombre || '')
            } else if (tipo_recurso === 'community') {
                const comm = await Community.findById(recurso_id).select('nombre').lean()
                targetHandle = comm?.nombre || ''
            }

            const resourceLabel = RESOURCE_LABELS_ES[tipo_recurso] || 'Un contenido'
            const reasonLabel = REASON_LABELS_ES[motivo] || 'incumplimiento de normas'
            const subject = targetHandle ? `${resourceLabel} de ${targetHandle}` : resourceLabel
            const messageText = `${subject} fue denunciado por ${reasonLabel}.`

            const moderators = await User.find({
                rol: { $in: [...STAFF_ROLES, 'community_moderator'] },
                activo: true
            }).select('_id').lean()

            await Promise.all(
                moderators
                    .filter((m) => String(m._id) !== String(reporter_id))
                    .map((mod) =>
                        notification_service.notify({
                            recipient_id: mod._id,
                            actor_id: reporter_id,
                            tipo: 'moderation_report_new',
                            report_id: created._id,
                            post_id: tipo_recurso === 'post' ? recurso_id : null,
                            comment_id: tipo_recurso === 'comment' ? recurso_id : null,
                            titulo: 'Nueva denuncia',
                            mensaje: messageText,
                            url_destino: `/moderation?report=${created._id}`
                        })
                    )
            )
        } catch (notifyErr) {
            console.error('[Report] Error notificando a moderadores:', notifyErr?.message || notifyErr)
        }

        return created
    } catch (error) {
        if (error?.code === 11000) {
            throw new ServerError('Ya existe una denuncia pendiente para este recurso', 409)
        }
        throw error
    }
}

async function getModerationStats() {
    const [reports, users, recentLogs] = await Promise.all([
        report_repository.getStats(),
        user_repository.getUserStats(),
        moderation_log_repository.getPaginated({ page: 1, limit: 8 })
    ])

    return {
        reports,
        users,
        recent_actions: recentLogs.logs
    }
}

async function listReports({ estado = null, tipo_recurso = null, page = 1, limit = 20 } = {}) {
    if (estado && !REPORT_STATUSES.includes(estado)) {
        throw new ServerError('Estado de denuncia invalido', 400)
    }
    if (tipo_recurso && !REPORT_RESOURCE_TYPES.includes(tipo_recurso)) {
        throw new ServerError('Tipo de recurso invalido', 400)
    }

    return await report_repository.getPaginated({ estado, tipo_recurso, page, limit })
}

async function listModerationLogs({ page = 1, limit = 20, accion = null } = {}) {
    return await moderation_log_repository.getPaginated({ page, limit, accion })
}

async function listUsersForModeration({ q = '', rol = null, activo = null, page = 1, limit = 20 } = {}) {
    if (rol && !VALID_ROLES.includes(rol)) {
        throw new ServerError('Rol invalido', 400)
    }
    let parsedActivo = null
    if (activo === 'true' || activo === true) parsedActivo = true
    else if (activo === 'false' || activo === false) parsedActivo = false

    return await user_repository.getUsersForModeration({ q, rol, activo: parsedActivo, page, limit })
}

async function resolveReport(report_id, actor, { estado, nota_resolucion = '' } = {}) {
    if (!mongoose.Types.ObjectId.isValid(report_id)) {
        throw new ServerError('ID de denuncia invalido', 400)
    }

    if (!REPORT_STATUSES.includes(estado)) {
        throw new ServerError('Estado de resolucion invalido', 400)
    }

    const safeNote = typeof nota_resolucion === 'string' ? nota_resolucion.trim().slice(0, 1000) : ''
    const updated = await report_repository.updateStatusById(report_id, {
        estado,
        fk_id_moderador: actor.id,
        nota_resolucion: safeNote
    })

    if (!updated) {
        throw new ServerError('Denuncia no encontrada', 404)
    }

    await recordModerationLog({
        actor,
        accion: 'resolve_report',
        tipo_objetivo: 'report',
        objetivo_id: updated._id,
        motivo: safeNote || `Estado actualizado a ${estado}`,
        resultado: estado,
        detalles: { tipo_recurso: updated.tipo_recurso, recurso_id: String(updated.recurso_id) }
    })

    return updated
}

async function hideContent(tipo, recurso_id, actor, motivo = '') {
    if (tipo !== 'post' && tipo !== 'comment') {
        throw new ServerError('Solo se pueden ocultar publicaciones o comentarios', 400)
    }
    if (!mongoose.Types.ObjectId.isValid(recurso_id)) {
        throw new ServerError('ID de contenido invalido', 400)
    }

    if (tipo === 'post') {
        const deleted = await post_repository.softDeleteById(recurso_id)
        if (!deleted) throw new ServerError('Publicacion no encontrada', 404)
        invalidateTrendingCache()
        await recordModerationLog({
            actor,
            accion: 'hide_post',
            tipo_objetivo: 'post',
            objetivo_id: deleted._id,
            motivo: motivo || 'Publicacion ocultada por moderacion',
            resultado: 'hidden'
        })
        return { hidden: true, tipo: 'post', id: String(deleted._id) }
    }

    const deleted = await comment_repository.softDeleteById(recurso_id)
    if (!deleted) throw new ServerError('Comentario no encontrado', 404)
    await recordModerationLog({
        actor,
        accion: 'hide_comment',
        tipo_objetivo: 'comment',
        objetivo_id: deleted._id,
        motivo: motivo || 'Comentario ocultado por moderacion',
        resultado: 'hidden'
    })
    return { hidden: true, tipo: 'comment', id: String(deleted._id) }
}

async function updateUserRole(target_user_id, actor, rol, motivo = '') {
    if (!mongoose.Types.ObjectId.isValid(target_user_id)) {
        throw new ServerError('User id invalido', 400)
    }
    if (!VALID_ROLES.includes(rol)) {
        throw new ServerError('Rol invalido', 400)
    }
    if (String(target_user_id) === String(actor.id)) {
        throw new ServerError('No puedes cambiar tu propio rol', 400)
    }
    if (!hasPermission(actor.rol, PERMISSIONS.MANAGE_ROLES)) {
        throw new ServerError('No tienes permisos para administrar roles', 403)
    }
    if (rol === 'superadmin' && !hasPermission(actor.rol, PERMISSIONS.MANAGE_SUPERADMIN)) {
        throw new ServerError('Solo un superadministrador puede asignar el rol superadmin', 403)
    }

    const target = await user_repository.getAuthStatusById(target_user_id)
    if (!target) {
        throw new ServerError('Usuario no encontrado', 404)
    }

    if (!canActOnRole(actor.rol, target.rol || 'user')) {
        throw new ServerError('No tienes jerarquia suficiente para modificar el rol de este usuario', 403)
    }

    if (target.rol === 'admin' && rol !== 'admin') {
        const activeAdmins = await user_repository.countActiveAdmins()
        if (activeAdmins <= 1) {
            throw new ServerError('No se puede degradar al ultimo administrador activo', 400)
        }
    }

    const updated = await user_repository.updateRoleById(target_user_id, rol)
    disconnectUserSockets(target_user_id, 'ROLE_UPDATED')

    await recordModerationLog({
        actor,
        accion: 'update_role',
        tipo_objetivo: 'user',
        objetivo_id: updated._id,
        motivo: motivo || `Rol cambiado de ${target.rol || 'user'} a ${rol}`,
        resultado: rol,
        detalles: { previous_role: target.rol || 'user', new_role: rol }
    })

    return updated
}

async function revokeUserSessions(target_user_id, actor, motivo = '') {
    if (!mongoose.Types.ObjectId.isValid(target_user_id)) {
        throw new ServerError('User id invalido', 400)
    }
    if (!hasPermission(actor.rol, PERMISSIONS.REVOKE_SESSIONS)) {
        throw new ServerError('No tienes permisos para revocar sesiones', 403)
    }

    const target = await user_repository.getAuthStatusById(target_user_id)
    if (!target) {
        throw new ServerError('Usuario no encontrado', 404)
    }

    if (String(target_user_id) !== String(actor.id) && !canActOnRole(actor.rol, target.rol || 'user')) {
        throw new ServerError('No tienes permisos para revocar sesiones de este usuario', 403)
    }

    const updated = await user_repository.incrementTokenVersion(target_user_id)
    disconnectUserSockets(target_user_id, 'SESSION_REVOKED')

    await recordModerationLog({
        actor,
        accion: 'revoke_sessions',
        tipo_objetivo: 'user',
        objetivo_id: updated._id,
        motivo: motivo || 'Revocacion de sesiones por moderacion',
        resultado: 'revoked'
    })

    return { revoked: true, user_id: String(updated._id) }
}

async function deactivateUser(target_user_id, actor, motivo = '') {
    if (!mongoose.Types.ObjectId.isValid(target_user_id)) {
        throw new ServerError('User id invalido', 400)
    }
    if (String(target_user_id) === String(actor.id)) {
        throw new ServerError('No puedes desactivar tu propia cuenta desde moderacion', 400)
    }
    if (!hasPermission(actor.rol, PERMISSIONS.ISSUE_PERM_SUSPENSION) && !hasPermission(actor.rol, PERMISSIONS.REACTIVATE_USER)) {
        throw new ServerError('No tienes permisos para desactivar cuentas', 403)
    }

    const target = await user_repository.getAuthStatusById(target_user_id)
    if (!target) {
        throw new ServerError('Usuario no encontrado', 404)
    }

    if (!canActOnRole(actor.rol, target.rol || 'user')) {
        throw new ServerError('No tienes permisos para desactivar a este usuario', 403)
    }

    if (target.rol === 'admin') {
        const activeAdmins = await user_repository.countActiveAdmins()
        if (activeAdmins <= 1) {
            throw new ServerError('No se puede desactivar al ultimo administrador activo', 400)
        }
    }

    const updated = await user_repository.deactivateById(target_user_id)
    disconnectUserSockets(target_user_id, 'ACCOUNT_DEACTIVATED')

    await recordModerationLog({
        actor,
        accion: 'deactivate_user',
        tipo_objetivo: 'user',
        objetivo_id: updated._id,
        motivo: motivo || 'Cuenta desactivada por moderacion',
        resultado: 'deactivated'
    })

    return updated
}

async function reactivateUser(target_user_id, actor, motivo = '') {
    if (!mongoose.Types.ObjectId.isValid(target_user_id)) {
        throw new ServerError('User id invalido', 400)
    }
    if (!hasPermission(actor.rol, PERMISSIONS.REACTIVATE_USER)) {
        throw new ServerError('No tienes permisos para reactivar cuentas', 403)
    }

    const updated = await user_repository.reactivateById(target_user_id)
    if (!updated) {
        throw new ServerError('Usuario no encontrado', 404)
    }

    await recordModerationLog({
        actor,
        accion: 'reactivate_user',
        tipo_objetivo: 'user',
        objetivo_id: updated._id,
        motivo: motivo || 'Cuenta reactivada por administracion',
        resultado: 'reactivated'
    })

    return updated
}

const report_service = {
    createReport,
    getModerationStats,
    listReports,
    listModerationLogs,
    listUsersForModeration,
    resolveReport,
    hideContent,
    updateUserRole,
    revokeUserSessions,
    deactivateUser,
    reactivateUser
}

export default report_service
