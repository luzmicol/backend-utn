import mongoose from 'mongoose'
import Sanction, { SANCTION_TYPES, SANCTION_RESTRICTIONS, SANCTION_STATUSES } from '../models/sanction.model.js'
import User from '../models/user.model.js'
import ModerationLog from '../models/moderationLog.model.js'
import user_repository from '../repositories/user.repository.js'
import { expireUserSanctions } from '../middlewares/sanction.middleware.js'
import { disconnectUserSockets } from '../config/socket.config.js'
import { PERMISSIONS, hasPermission, canActOnRole } from '../utils/permissions.util.js'
import ServerError from '../utils/error.util.js'

const SANCTION_PERMISSION_MAP = {
    warning: PERMISSIONS.ISSUE_WARNING,
    restriction: PERMISSIONS.ISSUE_RESTRICTION,
    partial_suspension: PERMISSIONS.ISSUE_RESTRICTION,
    temp_suspension: PERMISSIONS.ISSUE_TEMP_SUSPENSION,
    perm_suspension: PERMISSIONS.ISSUE_PERM_SUSPENSION
}

export async function recordAuditEntry({
    actor,
    accion,
    tipo_objetivo,
    objetivo_id,
    fk_id_caso = null,
    motivo = '',
    resultado = 'ok',
    exito = true,
    estado_anterior = null,
    estado_posterior = null,
    detalles = {}
}) {
    return await ModerationLog.create({
        fk_id_actor: actor.id,
        actor_rol: actor.rol || 'moderator',
        accion,
        tipo_objetivo,
        objetivo_id,
        fk_id_caso,
        motivo: typeof motivo === 'string' ? motivo.trim().slice(0, 1000) : '',
        resultado: String(resultado).slice(0, 200),
        exito,
        estado_anterior,
        estado_posterior,
        detalles
    })
}

export async function issueSanction(actor, payload = {}) {
    const {
        fk_id_usuario,
        tipo,
        restricciones = [],
        motivo,
        regla_infringida = '',
        evidencias = [],
        fk_id_caso = null,
        duracion_horas = null,
        apelable = true
    } = payload

    if (!fk_id_usuario || !mongoose.Types.ObjectId.isValid(fk_id_usuario)) {
        throw new ServerError('ID de usuario invalido', 400)
    }
    if (String(fk_id_usuario) === String(actor.id)) {
        throw new ServerError('No puedes aplicarte una sancion a ti mismo', 400)
    }
    if (!SANCTION_TYPES.includes(tipo)) {
        throw new ServerError('Tipo de sancion invalido', 400)
    }
    const requiredPerm = SANCTION_PERMISSION_MAP[tipo]
    if (!hasPermission(actor.rol, requiredPerm)) {
        throw new ServerError('No tienes permisos para aplicar este nivel de sancion', 403)
    }
    if (!motivo || typeof motivo !== 'string' || !motivo.trim()) {
        throw new ServerError('El motivo de la sancion es obligatorio', 400)
    }

    const safeRestrictions = Array.isArray(restricciones)
        ? [...new Set(restricciones.filter((r) => SANCTION_RESTRICTIONS.includes(r)))]
        : []

    if ((tipo === 'restriction' || tipo === 'partial_suspension') && safeRestrictions.length === 0) {
        throw new ServerError('Debes seleccionar al menos una restriccion para este tipo de sancion', 400)
    }

    const target = await user_repository.getAuthStatusById(fk_id_usuario)
    if (!target) {
        throw new ServerError('Usuario no encontrado', 404)
    }
    if (!canActOnRole(actor.rol, target.rol || 'user')) {
        throw new ServerError('No tienes jerarquia suficiente para sancionar a este usuario', 403)
    }

    let fechaVencimiento = null
    if (tipo === 'temp_suspension' || (duracion_horas && Number(duracion_horas) > 0)) {
        const hours = Number(duracion_horas)
        if (!Number.isFinite(hours) || hours <= 0 || hours > 24 * 365) {
            throw new ServerError('Duracion de sancion invalida (1 a 8760 horas)', 400)
        }
        fechaVencimiento = new Date(Date.now() + hours * 3600 * 1000)
    } else if (tipo === 'temp_suspension') {
        throw new ServerError('La suspension temporal requiere una duracion en horas', 400)
    }

    const sanction = await Sanction.create({
        fk_id_usuario,
        tipo,
        restricciones: safeRestrictions,
        motivo: motivo.trim().slice(0, 1000),
        regla_infringida: typeof regla_infringida === 'string' ? regla_infringida.trim().slice(0, 200) : '',
        evidencias: Array.isArray(evidencias) ? evidencias.slice(0, 10) : [],
        fk_id_caso: fk_id_caso && mongoose.Types.ObjectId.isValid(fk_id_caso) ? fk_id_caso : null,
        fk_id_moderador: actor.id,
        fecha_vencimiento: fechaVencimiento,
        estado: 'active',
        apelable: Boolean(apelable),
        historial_cambios: [{
            accion: 'created',
            actor_id: actor.id,
            nota: motivo.trim().slice(0, 500),
            fecha: new Date()
        }]
    })

    // Si es suspension temporal o permanente, desactivar cuenta, invalidar sesiones y desconectar sockets.
    // Preserva inactivation_reason de mayor severidad (self_deleted, admin_deactivation, perm_suspension).
    if (tipo === 'temp_suspension' || tipo === 'perm_suspension') {
        const currentReason = target.inactivation_reason || null
        let nextReason = tipo
        if (currentReason === 'self_deleted') {
            nextReason = 'self_deleted'
        } else if (currentReason === 'admin_deactivation' && tipo === 'temp_suspension') {
            nextReason = 'admin_deactivation'
        } else if (currentReason === 'perm_suspension' && tipo === 'temp_suspension') {
            nextReason = 'perm_suspension'
        }

        await User.findByIdAndUpdate(fk_id_usuario, {
            $set: { activo: false, inactivation_reason: nextReason },
            $inc: { token_version: 1 }
        })
        disconnectUserSockets(fk_id_usuario, 'ACCOUNT_SUSPENDED')
    }

    await recordAuditEntry({
        actor,
        accion: 'issue_sanction',
        tipo_objetivo: 'sanction',
        objetivo_id: sanction._id,
        fk_id_caso: sanction.fk_id_caso,
        motivo: sanction.motivo,
        resultado: tipo,
        estado_anterior: { activo: target.activo },
        estado_posterior: {
            tipo,
            restricciones: safeRestrictions,
            fecha_vencimiento: fechaVencimiento,
            activo: tipo === 'temp_suspension' || tipo === 'perm_suspension' ? false : target.activo
        },
        detalles: { target_user_id: String(fk_id_usuario) }
    })

    return sanction
}

export async function revokeSanction(sanctionId, actor, motivo = '') {
    if (!mongoose.Types.ObjectId.isValid(sanctionId)) {
        throw new ServerError('ID de sancion invalido', 400)
    }
    if (!hasPermission(actor.rol, PERMISSIONS.REVOKE_SANCTION)) {
        throw new ServerError('No tienes permisos para revocar sanciones', 403)
    }

    const sanction = await Sanction.findById(sanctionId)
    if (!sanction) {
        throw new ServerError('Sancion no encontrada', 404)
    }
    if (sanction.estado === 'revoked') {
        throw new ServerError('La sancion ya fue revocada', 409)
    }

    const prevState = sanction.estado
    sanction.estado = 'revoked'
    sanction.revocada_por = actor.id
    sanction.motivo_revocacion = typeof motivo === 'string' ? motivo.trim().slice(0, 1000) : ''
    sanction.fecha_revocacion = new Date()
    sanction.historial_cambios.push({
        accion: 'revoked',
        actor_id: actor.id,
        nota: sanction.motivo_revocacion || 'Sancion revocada',
        fecha: new Date()
    })
    await sanction.save()

    // Si era suspension, reactivar cuenta solo si no tiene otra suspension activa
    // y no fue desactivada administrativamente ni eliminada por el usuario
    if (sanction.tipo === 'temp_suspension' || sanction.tipo === 'perm_suspension') {
        const otherSuspension = await Sanction.exists({
            _id: { $ne: sanction._id },
            fk_id_usuario: sanction.fk_id_usuario,
            estado: 'active',
            tipo: { $in: ['temp_suspension', 'perm_suspension'] }
        })
        if (!otherSuspension) {
            await User.updateOne(
                {
                    _id: sanction.fk_id_usuario,
                    inactivation_reason: { $in: ['temp_suspension', 'perm_suspension', null] }
                },
                { $set: { activo: true, inactivation_reason: null } }
            )
        }
    }

    await recordAuditEntry({
        actor,
        accion: 'revoke_sanction',
        tipo_objetivo: 'sanction',
        objetivo_id: sanction._id,
        fk_id_caso: sanction.fk_id_caso,
        motivo: sanction.motivo_revocacion || 'Revocacion de sancion',
        resultado: 'revoked',
        estado_anterior: { estado: prevState },
        estado_posterior: { estado: 'revoked' },
        detalles: { target_user_id: String(sanction.fk_id_usuario) }
    })

    return sanction
}

export async function listSanctions({ estado = null, tipo = null, fk_id_usuario = null, page = 1, limit = 20 } = {}) {
    const safePage = Math.max(1, Number.parseInt(page, 10) || 1)
    const safeLimit = Math.min(100, Math.max(1, Number.parseInt(limit, 10) || 20))
    const skip = (safePage - 1) * safeLimit

    // Expiracion perezosa idempotente antes de listar
    await Sanction.updateMany(
        { estado: 'active', fecha_vencimiento: { $ne: null, $lte: new Date() } },
        { $set: { estado: 'expired' } }
    )

    const filter = {}
    if (typeof estado === 'string' && SANCTION_STATUSES.includes(estado)) filter.estado = estado
    if (typeof tipo === 'string' && SANCTION_TYPES.includes(tipo)) filter.tipo = tipo
    if (typeof fk_id_usuario === 'string' && mongoose.Types.ObjectId.isValid(fk_id_usuario)) {
        filter.fk_id_usuario = fk_id_usuario
    }

    const [sanctions, total] = await Promise.all([
        Sanction.find(filter)
            .sort({ fecha_aplicacion: -1, _id: -1 })
            .skip(skip)
            .limit(safeLimit)
            .populate('fk_id_usuario', 'nombre username avatar_url activo rol')
            .populate('fk_id_moderador', 'nombre username rol')
            .lean(),
        Sanction.countDocuments(filter)
    ])

    return {
        sanctions,
        pagination: { page: safePage, limit: safeLimit, total, has_more: skip + sanctions.length < total }
    }
}

export async function getMySanctions(userId) {
    await expireUserSanctions(userId)
    return await Sanction.find({ fk_id_usuario: userId })
        .sort({ fecha_aplicacion: -1 })
        .select('tipo restricciones motivo regla_infringida fecha_aplicacion fecha_vencimiento estado apelable')
        .lean()
}

const sanction_service = {
    recordAuditEntry,
    issueSanction,
    revokeSanction,
    listSanctions,
    getMySanctions
}

export default sanction_service
