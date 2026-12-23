import mongoose from 'mongoose'
import Appeal, { APPEAL_STATUSES } from '../models/appeal.model.js'
import Sanction from '../models/sanction.model.js'
import TrustAlert from '../models/trustAlert.model.js'
import sanction_service, { recordAuditEntry } from './sanction.services.js'
import { PERMISSIONS, hasPermission } from '../utils/permissions.util.js'
import ServerError from '../utils/error.util.js'

export async function createAppeal(userId, { fk_id_sancion, motivo, informacion_adicional = '' } = {}) {
    if (!fk_id_sancion || !mongoose.Types.ObjectId.isValid(fk_id_sancion)) {
        throw new ServerError('ID de sancion invalido', 400)
    }
    if (!motivo || typeof motivo !== 'string' || motivo.trim().length < 10) {
        throw new ServerError('Debes explicar los motivos de tu apelacion (minimo 10 caracteres)', 400)
    }

    const sanction = await Sanction.findById(fk_id_sancion)
    if (!sanction) {
        throw new ServerError('Sancion no encontrada', 404)
    }
    if (String(sanction.fk_id_usuario) !== String(userId)) {
        throw new ServerError('No puedes apelar una sancion que no te pertenece', 403)
    }
    if (!sanction.apelable) {
        throw new ServerError('Esta sancion no admite apelacion', 400)
    }
    if (sanction.estado === 'revoked') {
        throw new ServerError('La sancion ya fue revocada', 409)
    }

    const existing = await Appeal.findOne({
        fk_id_sancion,
        estado: { $in: ['pending', 'reviewing'] }
    }).lean()
    if (existing) {
        throw new ServerError('Ya existe una apelacion abierta para esta sancion', 409)
    }

    const appeal = await Appeal.create({
        fk_id_usuario: userId,
        fk_id_sancion,
        fk_id_caso: sanction.fk_id_caso || null,
        motivo: motivo.trim().slice(0, 2000),
        informacion_adicional: typeof informacion_adicional === 'string' ? informacion_adicional.trim().slice(0, 2000) : '',
        estado: 'pending',
        historial_cambios: [{
            estado: 'pending',
            actor_id: userId,
            nota: 'Apelacion presentada por el usuario',
            fecha: new Date()
        }]
    })

    // Alerta interna deduplicada para el equipo de moderacion
    try {
        await TrustAlert.create({
            tipo: 'appeal_received',
            prioridad: 'high',
            titulo: 'Nueva apelacion recibida',
            descripcion: `Apelacion presentada sobre sancion ${sanction.tipo}`,
            recurso_tipo: 'appeal',
            recurso_id: appeal._id,
            clave_deduplicacion: `appeal:${appeal._id}`
        })
    } catch {
        // Ignorar si ya existe alerta deduplicada
    }

    return appeal
}

export async function getMyAppeals(userId) {
    return await Appeal.find({ fk_id_usuario: userId })
        .sort({ fecha_creacion: -1 })
        .populate('fk_id_sancion', 'tipo restricciones motivo fecha_aplicacion fecha_vencimiento estado')
        .lean()
}

export async function listAppeals({ estado = null, page = 1, limit = 20 } = {}) {
    const safePage = Math.max(1, Number.parseInt(page, 10) || 1)
    const safeLimit = Math.min(100, Math.max(1, Number.parseInt(limit, 10) || 20))
    const skip = (safePage - 1) * safeLimit

    const filter = {}
    if (estado && APPEAL_STATUSES.includes(estado)) filter.estado = estado

    const [appeals, total] = await Promise.all([
        Appeal.find(filter)
            .sort({ fecha_creacion: -1, _id: -1 })
            .skip(skip)
            .limit(safeLimit)
            .populate('fk_id_usuario', 'nombre username avatar_url')
            .populate('fk_id_sancion')
            .populate('fk_id_revisor', 'nombre username rol')
            .lean(),
        Appeal.countDocuments(filter)
    ])

    return {
        appeals,
        pagination: { page: safePage, limit: safeLimit, total, has_more: skip + appeals.length < total }
    }
}

export async function resolveAppeal(appealId, actor, { estado, decision = 'uphold', nota_resolucion = '', nueva_duracion_horas = null } = {}) {
    if (!mongoose.Types.ObjectId.isValid(appealId)) {
        throw new ServerError('ID de apelacion invalido', 400)
    }
    if (!hasPermission(actor.rol, PERMISSIONS.RESOLVE_APPEALS)) {
        throw new ServerError('No tienes permisos para resolver apelaciones', 403)
    }
    if (!APPEAL_STATUSES.includes(estado)) {
        throw new ServerError('Estado de apelacion invalido', 400)
    }

    const appeal = await Appeal.findById(appealId).populate('fk_id_sancion')
    if (!appeal) {
        throw new ServerError('Apelacion no encontrada', 404)
    }

    const sanction = appeal.fk_id_sancion
    // Regla de separacion de revisores: un moderador no puede resolver la apelacion de su propia sancion (salvo superadmin)
    if (
        sanction &&
        String(sanction.fk_id_moderador) === String(actor.id) &&
        actor.rol !== 'superadmin' &&
        (estado === 'approved' || estado === 'rejected')
    ) {
        throw new ServerError('La apelacion debe ser revisada por un moderador distinto al que aplico la sancion original', 403)
    }

    const prevState = appeal.estado
    const safeNote = typeof nota_resolucion === 'string' ? nota_resolucion.trim().slice(0, 1000) : ''

    appeal.estado = estado
    appeal.fk_id_revisor = actor.id
    appeal.decision = decision || null
    appeal.nota_resolucion = safeNote
    if (estado === 'approved' || estado === 'rejected' || estado === 'closed') {
        appeal.fecha_resolucion = new Date()
    }
    appeal.historial_cambios.push({
        estado,
        actor_id: actor.id,
        nota: safeNote || `Decision: ${decision}`,
        fecha: new Date()
    })
    await appeal.save()

    // Aplicar efecto sobre la sancion si fue aprobada
    if (estado === 'approved' && sanction) {
        if (decision === 'revoke') {
            if (sanction.estado !== 'revoked') {
                await sanction_service.revokeSanction(sanction._id, actor, `Revocada por apelacion aprobada: ${safeNote}`)
            }
        } else if (decision === 'modify_duration' && nueva_duracion_horas && Number(nueva_duracion_horas) > 0) {
            const newExpiry = new Date(Date.now() + Number(nueva_duracion_horas) * 3600 * 1000)
            await Sanction.findByIdAndUpdate(sanction._id, {
                $set: { fecha_vencimiento: newExpiry },
                $push: {
                    historial_cambios: {
                        accion: 'duration_modified',
                        actor_id: actor.id,
                        nota: `Duracion ajustada por apelacion a ${nueva_duracion_horas}h`,
                        fecha: new Date()
                    }
                }
            })
        }
    }

    await recordAuditEntry({
        actor,
        accion: 'resolve_appeal',
        tipo_objetivo: 'appeal',
        objetivo_id: appeal._id,
        fk_id_caso: appeal.fk_id_caso || null,
        motivo: safeNote || `Apelacion ${estado}`,
        resultado: `${estado}:${decision || 'none'}`,
        estado_anterior: { estado: prevState },
        estado_posterior: { estado, decision },
        detalles: { sanction_id: sanction ? String(sanction._id) : null }
    })

    return appeal
}

const appeal_service = {
    createAppeal,
    getMyAppeals,
    listAppeals,
    resolveAppeal
}

export default appeal_service
