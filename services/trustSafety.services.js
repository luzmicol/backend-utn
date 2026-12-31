import mongoose from 'mongoose'
import User from '../models/user.model.js'
import Post from '../models/post.model.js'
import Comment from '../models/comment.model.js'
import Community from '../models/community.model.js'
import CommunityMember from '../models/communityMember.model.js'
import Message from '../models/message.model.js'
import Block from '../models/block.model.js'
import Report, {
    REPORT_RESOURCE_TYPES,
    REPORT_REASONS,
    REPORT_STATUSES,
    REPORT_SEVERITIES,
    VALID_REPORT_TRANSITIONS
} from '../models/report.model.js'
import Sanction from '../models/sanction.model.js'
import Appeal from '../models/appeal.model.js'
import ModerationLog from '../models/moderationLog.model.js'
import TrustAlert, { TRUST_ALERT_STATUSES } from '../models/trustAlert.model.js'
import SuspiciousEvent, { SUSPICIOUS_STATUSES } from '../models/suspiciousEvent.model.js'
import Policy from '../models/policy.model.js'
import { recordAuditEntry } from './sanction.services.js'
import { invalidateTrendingCache } from './explore.services.js'
import { disconnectUserSockets } from '../config/socket.config.js'
import { PERMISSIONS, ROLES, hasPermission, canActOnRole } from '../utils/permissions.util.js'
import ServerError from '../utils/error.util.js'

const DEFAULT_POLICIES = [
    {
        slug: 'normas-convivencia',
        titulo: 'Normas de convivencia',
        categoria_denuncia: 'other',
        resumen: 'Principios basicos de respeto y participacion saludable en LOOP.',
        contenido: 'Todos los miembros de LOOP deben interactuar con respeto. No se toleran ataques personales, hostigamiento coordinado ni conductas que degraden la experiencia de la comunidad.',
        sanciones_aplicables: ['warning', 'restriction', 'temp_suspension']
    },
    {
        slug: 'spam-publicidad',
        titulo: 'Spam y publicidad enganosa',
        categoria_denuncia: 'spam',
        resumen: 'Prohibicion de envio masivo, bots no autorizados y promociones enganosas.',
        contenido: 'Esta prohibido publicar contenido repetitivo, enlaces maliciosos, esquemas de estafa o automatizaciones abusivas que afecten a otros usuarios.',
        sanciones_aplicables: ['warning', 'restriction', 'temp_suspension', 'perm_suspension']
    },
    {
        slug: 'acoso-hostigamiento',
        titulo: 'Acoso, bullying y amenazas',
        categoria_denuncia: 'harassment',
        resumen: 'Tolerancia cero frente a intimidacion, persecucion o amenazas.',
        contenido: 'Cualquier forma de acoso reiterado, bullying, doxxing o amenaza de dano real conlleva intervencion inmediata y posibles suspensiones permanentes.',
        sanciones_aplicables: ['restriction', 'temp_suspension', 'perm_suspension']
    },
    {
        slug: 'discurso-odio-discriminacion',
        titulo: 'Discurso de odio y discriminacion',
        categoria_denuncia: 'hate_speech',
        resumen: 'Proteccion contra ataques basados en identidad o grupos protegidos.',
        contenido: 'No se permite contenido que promueva odio, violencia o deshumanizacion contra personas o grupos.',
        sanciones_aplicables: ['temp_suspension', 'perm_suspension']
    },
    {
        slug: 'suplantacion-privacidad',
        titulo: 'Suplantacion de identidad y privacidad',
        categoria_denuncia: 'impersonation',
        resumen: 'Proteccion de identidad y datos personales privados.',
        contenido: 'Esta prohibido hacerse pasar por otra persona u organizacion con fines enganosos, asi como publicar datos privados sin consentimiento (doxxing).',
        sanciones_aplicables: ['warning', 'temp_suspension', 'perm_suspension']
    },
    {
        slug: 'seguridad-menores-ilegal',
        titulo: 'Seguridad de menores y contenido ilegal',
        categoria_denuncia: 'illegal_content',
        resumen: 'Tolerancia cero y escalamiento critico inmediato.',
        contenido: 'Cualquier contenido ilegal o que ponga en riesgo la seguridad de menores implica suspension permanente inmediata y preservacion de evidencias.',
        sanciones_aplicables: ['perm_suspension']
    },
    {
        slug: 'procedimiento-apelaciones',
        titulo: 'Procedimiento de apelaciones',
        categoria_denuncia: 'other',
        resumen: 'Derecho a revision justa por un segundo moderador.',
        contenido: 'Todo usuario sancionado puede presentar una apelacion explicando su caso. La revision es realizada preferentemente por un moderador distinto al que aplico la medida.',
        sanciones_aplicables: []
    }
]

function parsePeriodDays(period = '30d') {
    if (period === '7d') return 7
    if (period === '90d') return 90
    if (period === '1d') return 1
    return 30
}

/* ===========================
 * 1. DASHBOARD & ANALYTICS
 * =========================== */
export async function getDashboard({ period = '30d' } = {}) {
    const days = parsePeriodDays(period)
    const now = new Date()
    const startDate = new Date(now.getTime() - days * 86400000)
    const prevStartDate = new Date(startDate.getTime() - days * 86400000)

    const [
        totalUsers,
        activeUsers,
        newUsers,
        prevNewUsers,
        suspendedUsers,
        activeSanctionsUsers,
        reportStatusAgg,
        periodReportsCount,
        prevPeriodReportsCount,
        deletedPosts,
        deletedComments,
        reportedMessages,
        pendingAppeals,
        openAlerts,
        criticalReports,
        reportsByCategory,
        reportsByResource,
        reportsBySeverity,
        dailyReports,
        avgResolutionAgg,
        recentReports
    ] = await Promise.all([
        User.countDocuments({}),
        User.countDocuments({ activo: true, email_verificado: true }),
        User.countDocuments({ fecha_creacion: { $gte: startDate } }),
        User.countDocuments({ fecha_creacion: { $gte: prevStartDate, $lt: startDate } }),
        User.countDocuments({ activo: false }),
        Sanction.distinct('fk_id_usuario', { estado: 'active', tipo: { $in: ['restriction', 'partial_suspension'] } }),
        Report.aggregate([{ $group: { _id: '$estado', count: { $sum: 1 } } }]),
        Report.countDocuments({ fecha_creacion: { $gte: startDate } }),
        Report.countDocuments({ fecha_creacion: { $gte: prevStartDate, $lt: startDate } }),
        Post.countDocuments({ activo: false }),
        Comment.countDocuments({ activo: false }),
        Report.countDocuments({ tipo_recurso: 'message' }),
        Appeal.countDocuments({ estado: { $in: ['pending', 'reviewing'] } }),
        TrustAlert.find({ estado: { $in: ['open', 'acknowledged'] } }).sort({ fecha_creacion: -1 }).limit(10).lean(),
        Report.countDocuments({ gravedad: 'critical', estado: { $in: ['new', 'pending', 'reviewing', 'assigned', 'escalated'] } }),
        Report.aggregate([{ $match: { fecha_creacion: { $gte: startDate } } }, { $group: { _id: '$motivo', count: { $sum: 1 } } }, { $sort: { count: -1 } }]),
        Report.aggregate([{ $match: { fecha_creacion: { $gte: startDate } } }, { $group: { _id: '$tipo_recurso', count: { $sum: 1 } } }, { $sort: { count: -1 } }]),
        Report.aggregate([{ $group: { _id: '$gravedad', count: { $sum: 1 } } }]),
        Report.aggregate([
            { $match: { fecha_creacion: { $gte: startDate } } },
            {
                $group: {
                    _id: { $dateToString: { format: '%Y-%m-%d', date: '$fecha_creacion' } },
                    count: { $sum: 1 }
                }
            },
            { $sort: { _id: 1 } }
        ]),
        Report.aggregate([
            { $match: { fecha_resolucion: { $ne: null } } },
            { $project: { ms: { $subtract: ['$fecha_resolucion', '$fecha_creacion'] } } },
            { $group: { _id: null, avgMs: { $avg: '$ms' } } }
        ]),
        Report.find({})
            .sort({ fecha_creacion: -1, _id: -1 })
            .limit(6)
            .populate('fk_id_denunciante', 'nombre username')
            .populate('fk_id_asignado', 'nombre username')
            .lean()
    ])

    const reportCounts = { new: 0, pending: 0, reviewing: 0, assigned: 0, escalated: 0, resolved: 0, dismissed: 0, archived: 0, total: 0 }
    for (const row of reportStatusAgg) {
        if (row._id in reportCounts) reportCounts[row._id] = row.count
        reportCounts.total += row.count
    }

    const avgResolutionHours = avgResolutionAgg[0]?.avgMs
        ? Number((avgResolutionAgg[0].avgMs / 3600000).toFixed(2))
        : 0

    return {
        period,
        kpis: {
            total_users: totalUsers,
            active_users: activeUsers,
            new_users: newUsers,
            new_users_prev: prevNewUsers,
            suspended_users: suspendedUsers,
            restricted_users: activeSanctionsUsers.length,
            reports_total: reportCounts.total,
            reports_period: periodReportsCount,
            reports_period_prev: prevPeriodReportsCount,
            reports_pending: reportCounts.new + reportCounts.pending + reportCounts.assigned,
            reports_reviewing: reportCounts.reviewing,
            reports_escalated: reportCounts.escalated,
            reports_resolved: reportCounts.resolved,
            reports_dismissed: reportCounts.dismissed,
            deleted_posts: deletedPosts,
            deleted_comments: deletedComments,
            reported_messages: reportedMessages,
            pending_appeals: pendingAppeals,
            critical_unreviewed: criticalReports,
            avg_resolution_hours: avgResolutionHours
        },
        charts: {
            daily_reports: dailyReports.map((d) => ({ date: d._id, count: d.count })),
            by_category: reportsByCategory.map((c) => ({ category: c._id || 'other', count: c.count })),
            by_resource: reportsByResource.map((r) => ({ resource: r._id, count: r.count })),
            by_severity: reportsBySeverity.map((s) => ({ severity: s._id || 'medium', count: s.count }))
        },
        alerts: openAlerts,
        recent_reports: recentReports
    }
}

/* ===========================
 * 2. CENTRO DE DENUNCIAS
 * =========================== */
export async function listReportsAdvanced({
    estado = null,
    tipo_recurso = null,
    motivo = null,
    gravedad = null,
    asignado = null,
    q = '',
    page = 1,
    limit = 20
} = {}) {
    const safePage = Math.max(1, Number.parseInt(page, 10) || 1)
    const safeLimit = Math.min(100, Math.max(1, Number.parseInt(limit, 10) || 20))
    const skip = (safePage - 1) * safeLimit

    const filter = {}
    if (estado && REPORT_STATUSES.includes(estado)) filter.estado = estado
    if (tipo_recurso && REPORT_RESOURCE_TYPES.includes(tipo_recurso)) filter.tipo_recurso = tipo_recurso
    if (motivo && REPORT_REASONS.includes(motivo)) filter.motivo = motivo
    if (gravedad && REPORT_SEVERITIES.includes(gravedad)) filter.gravedad = gravedad
    if (asignado && mongoose.Types.ObjectId.isValid(asignado)) filter.fk_id_asignado = asignado
    if (q && q.trim()) {
        const trimmed = q.trim()
        if (mongoose.Types.ObjectId.isValid(trimmed)) {
            filter.$or = [{ _id: trimmed }, { recurso_id: trimmed }]
        } else {
            filter.descripcion = { $regex: trimmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' }
        }
    }

    const [reports, total] = await Promise.all([
        Report.find(filter)
            .sort({ prioridad: -1, fecha_creacion: -1, _id: -1 })
            .skip(skip)
            .limit(safeLimit)
            .populate('fk_id_denunciante', 'nombre username avatar_url')
            .populate('fk_id_usuario_denunciado', 'nombre username avatar_url activo')
            .populate('fk_id_asignado', 'nombre username rol')
            .populate('fk_id_moderador', 'nombre username rol')
            .lean(),
        Report.countDocuments(filter)
    ])

    return {
        reports,
        pagination: { page: safePage, limit: safeLimit, total, has_more: skip + reports.length < total }
    }
}

export async function getReportDetail(reportId, actor) {
    if (!mongoose.Types.ObjectId.isValid(reportId)) {
        throw new ServerError('ID de denuncia invalido', 400)
    }

    const report = await Report.findById(reportId)
        .populate('fk_id_denunciante', 'nombre username avatar_url')
        .populate('fk_id_usuario_denunciado', 'nombre username avatar_url activo rol')
        .populate('fk_id_asignado', 'nombre username rol')
        .populate('fk_id_moderador', 'nombre username rol')
        .populate('notas_internas.fk_id_autor', 'nombre username rol')
        .lean()

    if (!report) {
        throw new ServerError('Denuncia no encontrada', 404)
    }

    // Buscar denuncias relacionadas/duplicadas sobre el mismo recurso
    const relatedReports = await Report.find({
        _id: { $ne: report._id },
        tipo_recurso: report.tipo_recurso,
        recurso_id: report.recurso_id
    })
        .select('estado motivo gravedad fecha_creacion fk_id_denunciante')
        .limit(20)
        .lean()

    // Cargar snapshot seguro del recurso denunciado (mensajes privados requieren permiso especifico + auditoria)
    let targetSnapshot = null
    if (report.tipo_recurso === 'post') {
        targetSnapshot = await Post.findById(report.recurso_id)
            .populate('fk_id_usuario', 'nombre username avatar_url activo')
            .populate('fk_id_comunidad', 'nombre')
            .lean()
    } else if (report.tipo_recurso === 'comment') {
        targetSnapshot = await Comment.findById(report.recurso_id)
            .populate('fk_id_usuario', 'nombre username avatar_url activo')
            .lean()
    } else if (report.tipo_recurso === 'community') {
        targetSnapshot = await Community.findById(report.recurso_id).populate('fk_id_creador', 'nombre username').lean()
    } else if (report.tipo_recurso === 'user') {
        targetSnapshot = await User.findById(report.recurso_id).select('nombre username bio avatar_url activo rol fecha_creacion').lean()
    } else if (report.tipo_recurso === 'message') {
        if (hasPermission(actor.rol, PERMISSIONS.INSPECT_REPORTED_MESSAGE)) {
            targetSnapshot = await Message.findById(report.recurso_id)
                .select('contenido tipo activo fecha_creacion fk_id_remitente fk_id_conversacion')
                .populate('fk_id_remitente', 'nombre username')
                .lean()
            await recordAuditEntry({
                actor,
                accion: 'inspect_private_message',
                tipo_objetivo: 'message',
                objetivo_id: report.recurso_id,
                fk_id_caso: report._id,
                motivo: 'Acceso acotado a mensaje privado denunciado en expediente de investigacion',
                resultado: 'accessed'
            })
        } else {
            targetSnapshot = { restricted: true, reason: 'Permiso inspect_reported_message requerido para visualizar mensajes privados' }
        }
    }

    const relatedSanctions = await Sanction.find({ fk_id_caso: report._id })
        .populate('fk_id_moderador', 'nombre username rol')
        .lean()

    return {
        report,
        target_snapshot: targetSnapshot,
        related_reports: relatedReports,
        related_sanctions: relatedSanctions
    }
}

export async function updateReportWorkflow(reportId, actor, payload = {}) {
    if (!mongoose.Types.ObjectId.isValid(reportId)) {
        throw new ServerError('ID de denuncia invalido', 400)
    }
    const report = await Report.findById(reportId)
    if (!report) {
        throw new ServerError('Denuncia no encontrada', 404)
    }

    const prevState = report.estado
    const { estado, gravedad, prioridad, fk_id_asignado, nota_resolucion, nota_interna } = payload

    if (estado && estado !== report.estado) {
        if (!REPORT_STATUSES.includes(estado)) {
            throw new ServerError('Estado de denuncia invalido', 400)
        }
        const allowedNext = VALID_REPORT_TRANSITIONS[report.estado] || []
        if (!allowedNext.includes(estado)) {
            throw new ServerError(`Transicion de estado no permitida: ${report.estado} -> ${estado}`, 400)
        }
        if (estado === 'escalated' && !hasPermission(actor.rol, PERMISSIONS.ESCALATE_REPORTS)) {
            throw new ServerError('No tienes permisos para escalar denuncias', 403)
        }
        report.estado = estado
        report.fk_id_moderador = actor.id
        if (!report.fecha_primera_revision) report.fecha_primera_revision = new Date()
        if (estado === 'resolved' || estado === 'dismissed') report.fecha_resolucion = new Date()
        report.historial_cambios.push({
            campo: 'estado',
            valor_anterior: prevState,
            valor_nuevo: estado,
            fk_id_actor: actor.id,
            nota: nota_resolucion || ''
        })
    }

    if (gravedad && REPORT_SEVERITIES.includes(gravedad)) {
        report.gravedad = gravedad
    }
    if (prioridad !== undefined) {
        const p = Number(prioridad)
        if (Number.isFinite(p) && p >= 1 && p <= 5) report.prioridad = p
    }
    if (fk_id_asignado !== undefined) {
        if (!hasPermission(actor.rol, PERMISSIONS.ASSIGN_REPORTS)) {
            throw new ServerError('No tienes permisos para asignar denuncias', 403)
        }
        report.fk_id_asignado = fk_id_asignado && mongoose.Types.ObjectId.isValid(fk_id_asignado) ? fk_id_asignado : null
    }
    if (typeof nota_resolucion === 'string' && nota_resolucion.trim()) {
        report.nota_resolucion = nota_resolucion.trim().slice(0, 1000)
    }
    if (typeof nota_interna === 'string' && nota_interna.trim()) {
        report.notas_internas.push({
            fk_id_autor: actor.id,
            contenido: nota_interna.trim().slice(0, 1000),
            fecha: new Date()
        })
    }

    await report.save()

    await recordAuditEntry({
        actor,
        accion: estado === 'escalated' ? 'escalate_report' : fk_id_asignado ? 'assign_report' : 'resolve_report',
        tipo_objetivo: 'report',
        objetivo_id: report._id,
        fk_id_caso: report._id,
        motivo: nota_resolucion || nota_interna || `Actualizacion de denuncia (${report.estado})`,
        resultado: report.estado,
        estado_anterior: { estado: prevState },
        estado_posterior: { estado: report.estado, gravedad: report.gravedad, prioridad: report.prioridad }
    })

    // Notificar al denunciante solo cuando cambia el estado real (sin duplicados)
    if (estado && estado !== prevState && report.fk_id_denunciante) {
        const { default: notification_service } = await import('./notification.services.js')
        if (estado === 'reviewing') {
            await notification_service.notify({
                recipient_id: report.fk_id_denunciante,
                actor_id: actor.id,
                tipo: 'moderation_report_reviewing',
                report_id: report._id,
                titulo: 'Tu denuncia está siendo revisada.',
                mensaje: 'El equipo de moderación de LOOP está evaluando el contenido que reportaste.',
                url_destino: '/notifications'
            })
        } else if (estado === 'resolved') {
            await notification_service.notify({
                recipient_id: report.fk_id_denunciante,
                actor_id: actor.id,
                tipo: 'moderation_report_resolved',
                report_id: report._id,
                titulo: 'Tu denuncia fue revisada.',
                mensaje: 'El equipo de moderación ha finalizado la evaluación de tu reporte y aplicó las medidas correspondientes.',
                url_destino: '/notifications'
            })
        } else if (estado === 'dismissed') {
            await notification_service.notify({
                recipient_id: report.fk_id_denunciante,
                actor_id: actor.id,
                tipo: 'moderation_report_dismissed',
                report_id: report._id,
                titulo: 'Tu denuncia fue revisada.',
                mensaje: 'Después de evaluar el contenido, el equipo de moderación determinó que no corresponde aplicar medidas.',
                url_destino: '/notifications'
            })
        }
    }

    return report
}

export async function mergeDuplicateReports(primaryReportId, duplicateIds = [], actor, motivo = '') {
    if (!hasPermission(actor.rol, PERMISSIONS.MERGE_REPORTS)) {
        throw new ServerError('No tienes permisos para fusionar denuncias', 403)
    }
    if (!mongoose.Types.ObjectId.isValid(primaryReportId) || !Array.isArray(duplicateIds) || duplicateIds.length === 0) {
        throw new ServerError('Parametros invalidos para fusionar denuncias', 400)
    }

    const validDupIds = duplicateIds.filter((id) => mongoose.Types.ObjectId.isValid(id) && String(id) !== String(primaryReportId))
    if (validDupIds.length === 0) {
        throw new ServerError('No se indicaron denuncias duplicadas validas', 400)
    }

    const primary = await Report.findById(primaryReportId)
    if (!primary) throw new ServerError('Caso principal no encontrado', 404)

    await Report.updateMany(
        { _id: { $in: validDupIds } },
        {
            $set: { fk_id_caso_principal: primary._id, estado: 'archived', nota_resolucion: `Fusionado con caso ${primary._id}` },
            $push: {
                historial_cambios: {
                    campo: 'fk_id_caso_principal',
                    valor_anterior: '',
                    valor_nuevo: String(primary._id),
                    fk_id_actor: actor.id,
                    nota: motivo || 'Fusion de denuncia duplicada'
                }
            }
        }
    )

    primary.casos_relacionados = [...new Set([...primary.casos_relacionados.map(String), ...validDupIds.map(String)])]
    await primary.save()

    await recordAuditEntry({
        actor,
        accion: 'merge_reports',
        tipo_objetivo: 'report',
        objetivo_id: primary._id,
        fk_id_caso: primary._id,
        motivo: motivo || `Fusion de ${validDupIds.length} denuncias duplicadas`,
        resultado: 'merged',
        detalles: { merged_ids: validDupIds }
    })

    return { primary_id: String(primary._id), merged_count: validDupIds.length }
}

/* ===========================
 * 3. EXPEDIENTE DE USUARIO
 * =========================== */
export async function getUserDossier(userId) {
    if (!mongoose.Types.ObjectId.isValid(userId)) {
        throw new ServerError('ID de usuario invalido', 400)
    }

    const user = await User.findById(userId)
        .select('nombre username email avatar_url bio activo email_verificado rol fecha_creacion ultima_actividad bajo_observacion notas_internas')
        .populate('notas_internas.fk_id_autor', 'nombre username rol')
        .lean()

    if (!user) throw new ServerError('Usuario no encontrado', 404)

    const [
        sanctions,
        reportsReceived,
        blocksReceived,
        deletedPostsCount,
        deletedCommentsCount,
        suspiciousEvents,
        auditLogs
    ] = await Promise.all([
        Sanction.find({ fk_id_usuario: userId }).sort({ fecha_aplicacion: -1 }).populate('fk_id_moderador', 'nombre username rol').lean(),
        Report.find({ $or: [{ fk_id_usuario_denunciado: userId }, { tipo_recurso: 'user', recurso_id: userId }] }).sort({ fecha_creacion: -1 }).limit(30).lean(),
        Block.countDocuments({ fk_id_bloqueado: userId }),
        Post.countDocuments({ fk_id_usuario: userId, activo: false }),
        Comment.countDocuments({ fk_id_usuario: userId, activo: false }),
        SuspiciousEvent.find({ fk_id_usuario: userId }).sort({ fecha_creacion: -1 }).limit(20).lean(),
        ModerationLog.find({ tipo_objetivo: 'user', objetivo_id: userId }).sort({ fecha_creacion: -1 }).limit(20).populate('fk_id_actor', 'nombre username rol').lean()
    ])

    const confirmedReports = reportsReceived.filter((r) => r.estado === 'resolved').length
    const dismissedReports = reportsReceived.filter((r) => r.estado === 'dismissed').length
    const investigatingReports = reportsReceived.filter((r) => ['new', 'pending', 'reviewing', 'assigned', 'escalated'].includes(r.estado)).length
    const activeSanctions = sanctions.filter((s) => s.estado === 'active')

    return {
        user,
        summary: {
            reports_received: reportsReceived.length,
            reports_investigating: investigatingReports,
            confirmed_infractions: confirmedReports,
            reports_dismissed: dismissedReports,
            active_sanctions: activeSanctions.length,
            total_sanctions: sanctions.length,
            blocks_received: blocksReceived,
            deleted_posts: deletedPostsCount,
            deleted_comments: deletedCommentsCount,
            suspicious_events: suspiciousEvents.length
        },
        sanctions,
        reports: reportsReceived,
        suspicious_events: suspiciousEvents,
        audit_logs: auditLogs
    }
}

export async function addUserInternalNote(userId, actor, contenido) {
    if (!mongoose.Types.ObjectId.isValid(userId)) throw new ServerError('ID de usuario invalido', 400)
    if (!contenido || !contenido.trim()) throw new ServerError('La nota no puede estar vacia', 400)

    const updated = await User.findByIdAndUpdate(
        userId,
        { $push: { notas_internas: { fk_id_autor: actor.id, contenido: contenido.trim().slice(0, 1000), fecha: new Date() } } },
        { returnDocument: 'after' }
    ).select('notas_internas')

    if (!updated) throw new ServerError('Usuario no encontrado', 404)

    await recordAuditEntry({
        actor,
        accion: 'add_user_note',
        tipo_objetivo: 'user',
        objetivo_id: userId,
        motivo: 'Nota interna agregada al expediente del usuario',
        resultado: 'ok'
    })

    return updated.notas_internas
}

/* ===========================
 * 4. MODERACION DE CONTENIDO
 * =========================== */
export async function moderateContent(tipo, recursoId, actor, { accion, motivo = '' } = {}) {
    if (!mongoose.Types.ObjectId.isValid(recursoId)) throw new ServerError('ID de contenido invalido', 400)
    const safeMotivo = typeof motivo === 'string' ? motivo.trim().slice(0, 1000) : ''

    if (tipo === 'post') {
        const post = await Post.findById(recursoId)
        if (!post) throw new ServerError('Publicacion no encontrada', 404)

        const prev = { activo: post.activo, moderacion: post.moderacion }
        let auditAction = 'hide_post'

        if (accion === 'hide') {
            post.activo = false
            auditAction = 'hide_post'
        } else if (accion === 'restore') {
            if (!hasPermission(actor.rol, PERMISSIONS.RESTORE_CONTENT)) throw new ServerError('Sin permiso para restaurar contenido', 403)
            post.activo = true
            auditAction = 'restore_post'
        } else if (accion === 'mark_sensitive') {
            post.moderacion = { ...post.moderacion, sensible: true, motivo_moderacion: safeMotivo, fk_id_moderador: actor.id, fecha_moderacion: new Date() }
            auditAction = 'mark_post_sensitive'
        } else if (accion === 'lock_comments') {
            post.moderacion = { ...post.moderacion, comentarios_bloqueados: true, motivo_moderacion: safeMotivo, fk_id_moderador: actor.id, fecha_moderacion: new Date() }
            auditAction = 'lock_post_comments'
        } else {
            throw new ServerError('Accion de moderacion de contenido invalida', 400)
        }

        await post.save()
        invalidateTrendingCache()

        await recordAuditEntry({
            actor,
            accion: auditAction,
            tipo_objetivo: 'post',
            objetivo_id: post._id,
            motivo: safeMotivo || `Accion ${accion} sobre publicacion`,
            resultado: accion,
            estado_anterior: prev,
            estado_posterior: { activo: post.activo, moderacion: post.moderacion }
        })
        return { tipo: 'post', id: String(post._id), accion, activo: post.activo, moderacion: post.moderacion }
    }

    if (tipo === 'comment') {
        const comment = await Comment.findById(recursoId)
        if (!comment) throw new ServerError('Comentario no encontrado', 404)
        const prev = { activo: comment.activo }
        if (accion === 'hide') comment.activo = false
        else if (accion === 'restore') {
            if (!hasPermission(actor.rol, PERMISSIONS.RESTORE_CONTENT)) throw new ServerError('Sin permiso para restaurar contenido', 403)
            comment.activo = true
        } else {
            throw new ServerError('Accion invalida para comentario', 400)
        }
        await comment.save()
        await recordAuditEntry({
            actor,
            accion: accion === 'hide' ? 'hide_comment' : 'restore_comment',
            tipo_objetivo: 'comment',
            objetivo_id: comment._id,
            motivo: safeMotivo || `Accion ${accion} sobre comentario`,
            resultado: accion,
            estado_anterior: prev,
            estado_posterior: { activo: comment.activo }
        })
        return { tipo: 'comment', id: String(comment._id), accion, activo: comment.activo }
    }

    throw new ServerError('Tipo de contenido no soportado', 400)
}

/* ===========================
 * 5. COMUNIDADES
 * =========================== */
export async function listCommunitiesForModeration({ q = '', page = 1, limit = 20 } = {}, actor = null) {
    const safePage = Math.max(1, Number.parseInt(page, 10) || 1)
    const safeLimit = Math.min(100, Math.max(1, Number.parseInt(limit, 10) || 20))
    const skip = (safePage - 1) * safeLimit

    const filter = {}
    if (q && q.trim()) {
        filter.nombre = { $regex: q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' }
    }

    // Un moderador comunitario sin permisos globales solo ve las comunidades donde tiene rol de gestion
    if (actor && !hasPermission(actor.rol, PERMISSIONS.SUSPEND_COMMUNITIES)) {
        const memberships = await CommunityMember.find({
            fk_id_usuario: actor.id,
            rol: { $in: ['moderator', 'admin', 'owner'] }
        })
            .select('fk_id_comunidad')
            .lean()
        const allowedCommunityIds = memberships.map((m) => m.fk_id_comunidad)
        filter._id = { $in: allowedCommunityIds }
    }

    const [communities, total] = await Promise.all([
        Community.find(filter)
            .sort({ fecha_creacion: -1 })
            .skip(skip)
            .limit(safeLimit)
            .populate('fk_id_creador', 'nombre username')
            .lean(),
        Community.countDocuments(filter)
    ])

    const ids = communities.map((c) => c._id)
    const reportCounts = await Report.aggregate([
        { $match: { tipo_recurso: 'community', recurso_id: { $in: ids } } },
        { $group: { _id: '$recurso_id', count: { $sum: 1 } } }
    ])
    const countMap = new Map(reportCounts.map((r) => [String(r._id), r.count]))

    return {
        communities: communities.map((c) => ({ ...c, reports_count: countMap.get(String(c._id)) || 0 })),
        pagination: { page: safePage, limit: safeLimit, total, has_more: skip + communities.length < total }
    }
}

export async function moderateCommunity(communityId, actor, { accion, motivo = '' } = {}) {
    if (!mongoose.Types.ObjectId.isValid(communityId)) throw new ServerError('ID de comunidad invalido', 400)
    if (!hasPermission(actor.rol, PERMISSIONS.SUSPEND_COMMUNITIES)) {
        throw new ServerError('No tienes permisos para suspender o eliminar comunidades', 403)
    }

    const community = await Community.findById(communityId)
    if (!community) throw new ServerError('Comunidad no encontrada', 404)

    const prev = { activa: community.activa, suspendida: community.suspendida }
    const safeMotivo = typeof motivo === 'string' ? motivo.trim().slice(0, 1000) : ''

    if (accion === 'suspend') {
        community.suspendida = true
        community.activa = false
        community.motivo_suspension = safeMotivo
    } else if (accion === 'restore') {
        community.suspendida = false
        community.activa = true
        community.motivo_suspension = ''
    } else if (accion === 'delete') {
        community.activa = false
    } else {
        throw new ServerError('Accion comunitaria invalida', 400)
    }

    await community.save()
    await recordAuditEntry({
        actor,
        accion: accion === 'suspend' ? 'suspend_community' : accion === 'restore' ? 'restore_community' : 'delete_community',
        tipo_objetivo: 'community',
        objetivo_id: community._id,
        motivo: safeMotivo || `Comunidad: ${accion}`,
        resultado: accion,
        estado_anterior: prev,
        estado_posterior: { activa: community.activa, suspendida: community.suspendida }
    })

    return community
}

export async function updateCommunityMemberRole(communityId, targetUserId, actor, newRole) {
    if (!mongoose.Types.ObjectId.isValid(communityId) || !mongoose.Types.ObjectId.isValid(targetUserId)) {
        throw new ServerError('IDs invalidos', 400)
    }
    if (!['user', 'moderator', 'admin'].includes(newRole)) {
        throw new ServerError('Rol comunitario invalido', 400)
    }

    // Validar que el actor sea staff global con permiso O owner/admin de esa comunidad
    const isGlobalMod = hasPermission(actor.rol, PERMISSIONS.SUSPEND_COMMUNITIES)
    if (!isGlobalMod) {
        const actorMember = await CommunityMember.findOne({ fk_id_comunidad: communityId, fk_id_usuario: actor.id }).lean()
        if (!actorMember || !['owner', 'admin'].includes(actorMember.rol)) {
            throw new ServerError('No tienes permisos para gestionar moderadores en esta comunidad', 403)
        }
    }

    const member = await CommunityMember.findOneAndUpdate(
        { fk_id_comunidad: communityId, fk_id_usuario: targetUserId },
        { $set: { rol: newRole } },
        { returnDocument: 'after' }
    )
    if (!member) throw new ServerError('El usuario no es miembro de esta comunidad', 404)

    await recordAuditEntry({
        actor,
        accion: 'update_community_role',
        tipo_objetivo: 'community',
        objetivo_id: communityId,
        motivo: `Rol comunitario de usuario ${targetUserId} cambiado a ${newRole}`,
        resultado: newRole
    })
    return member
}

/* ===========================
 * 6. ACTIVIDAD SOSPECHOSA, BLOQUEOS, ALERTAS, POLITICAS Y CSV
 * =========================== */
export async function listSuspiciousEvents({ estado = null, page = 1, limit = 20 } = {}) {
    const safePage = Math.max(1, Number.parseInt(page, 10) || 1)
    const safeLimit = Math.min(100, Math.max(1, Number.parseInt(limit, 10) || 20))
    const skip = (safePage - 1) * safeLimit
    const filter = typeof estado === 'string' && SUSPICIOUS_STATUSES.includes(estado) ? { estado } : {}

    const [events, total] = await Promise.all([
        SuspiciousEvent.find(filter)
            .sort({ fecha_creacion: -1 })
            .skip(skip)
            .limit(safeLimit)
            .populate('fk_id_usuario', 'nombre username activo bajo_observacion')
            .lean(),
        SuspiciousEvent.countDocuments(filter)
    ])

    return {
        events,
        pagination: { page: safePage, limit: safeLimit, total, has_more: skip + events.length < total }
    }
}

export async function getBlocksAnalytics({ page = 1, limit = 20 } = {}) {
    const safePage = Math.max(1, Number.parseInt(page, 10) || 1)
    const safeLimit = Math.min(100, Math.max(1, Number.parseInt(limit, 10) || 20))
    const skip = (safePage - 1) * safeLimit

    const [topBlocked, totalBlocks] = await Promise.all([
        Block.aggregate([
            { $group: { _id: '$fk_id_bloqueado', count: { $sum: 1 }, last_block: { $max: '$fecha_creacion' } } },
            { $sort: { count: -1, last_block: -1 } },
            { $skip: skip },
            { $limit: safeLimit },
            {
                $lookup: {
                    from: 'usuarios',
                    localField: '_id',
                    foreignField: '_id',
                    as: 'user'
                }
            }
        ]),
        Block.countDocuments({})
    ])

    return {
        total_blocks: totalBlocks,
        most_blocked_accounts: topBlocked.map((row) => ({
            user_id: String(row._id),
            blocks_count: row.count,
            last_block: row.last_block,
            user: row.user?.[0] ? { nombre: row.user[0].nombre, username: row.user[0].username, activo: row.user[0].activo } : null
        })),
        pagination: { page: safePage, limit: safeLimit }
    }
}

export async function listAlerts({ estado = null, page = 1, limit = 20 } = {}) {
    const safePage = Math.max(1, Number.parseInt(page, 10) || 1)
    const safeLimit = Math.min(100, Math.max(1, Number.parseInt(limit, 10) || 20))
    const skip = (safePage - 1) * safeLimit
    const filter = typeof estado === 'string' && TRUST_ALERT_STATUSES.includes(estado) ? { estado } : {}

    const [alerts, total] = await Promise.all([
        TrustAlert.find(filter).sort({ fecha_creacion: -1 }).skip(skip).limit(safeLimit).lean(),
        TrustAlert.countDocuments(filter)
    ])

    return {
        alerts,
        pagination: { page: safePage, limit: safeLimit, total, has_more: skip + alerts.length < total }
    }
}

export async function updateAlertStatus(alertId, actor, estado) {
    if (!mongoose.Types.ObjectId.isValid(alertId)) throw new ServerError('ID de alerta invalido', 400)
    if (!['acknowledged', 'resolved', 'dismissed'].includes(estado)) throw new ServerError('Estado de alerta invalido', 400)

    const updated = await TrustAlert.findByIdAndUpdate(
        alertId,
        {
            $set: { estado, resuelta_por: actor.id, fecha_resolucion: estado === 'acknowledged' ? null : new Date() },
            $addToSet: { leida_por: actor.id }
        },
        { returnDocument: 'after' }
    )
    if (!updated) throw new ServerError('Alerta no encontrada', 404)

    await recordAuditEntry({
        actor,
        accion: 'resolve_alert',
        tipo_objetivo: 'alert',
        objetivo_id: updated._id,
        motivo: `Alerta marcada como ${estado}`,
        resultado: estado
    })
    return updated
}

export async function listPolicies() {
    const existing = await Policy.find({}).sort({ titulo: 1 }).lean()
    if (existing.length > 0) return existing
    return DEFAULT_POLICIES.map((p) => ({ ...p, version: 1, historial_versiones: [], is_default: true }))
}

export async function upsertPolicy(slug, actor, { titulo, contenido, resumen = '', categoria_denuncia = 'other', sanciones_aplicables = [], motivo_cambio = '' } = {}) {
    if (!hasPermission(actor.rol, PERMISSIONS.MANAGE_POLICIES)) {
        throw new ServerError('No tienes permisos para editar politicas', 403)
    }
    if (!slug || !titulo || !contenido) {
        throw new ServerError('Slug, titulo y contenido son obligatorios', 400)
    }

    const cleanSlug = String(slug).trim().toLowerCase()
    let policy = await Policy.findOne({ slug: cleanSlug })
    const prevVersion = policy ? policy.version : 0

    if (!policy) {
        policy = await Policy.create({
            slug: cleanSlug,
            titulo: titulo.trim(),
            resumen: resumen.trim(),
            contenido: contenido.trim(),
            categoria_denuncia,
            sanciones_aplicables,
            version: 1,
            fk_id_editor: actor.id,
            historial_versiones: [{
                version: 1,
                titulo: titulo.trim(),
                contenido: contenido.trim(),
                sanciones_aplicables,
                fk_id_editor: actor.id,
                motivo_cambio: motivo_cambio || 'Creacion inicial',
                fecha: new Date()
            }]
        })
    } else {
        policy.version += 1
        policy.titulo = titulo.trim()
        policy.resumen = resumen.trim()
        policy.contenido = contenido.trim()
        policy.categoria_denuncia = categoria_denuncia
        policy.sanciones_aplicables = sanciones_aplicables
        policy.fk_id_editor = actor.id
        policy.fecha_actualizacion = new Date()
        policy.historial_versiones.push({
            version: policy.version,
            titulo: policy.titulo,
            contenido: policy.contenido,
            sanciones_aplicables,
            fk_id_editor: actor.id,
            motivo_cambio: motivo_cambio || `Actualizacion v${policy.version}`,
            fecha: new Date()
        })
        await policy.save()
    }

    await recordAuditEntry({
        actor,
        accion: 'update_policy',
        tipo_objetivo: 'policy',
        objetivo_id: policy._id,
        motivo: motivo_cambio || `Politica ${cleanSlug} actualizada a v${policy.version}`,
        resultado: `v${policy.version}`,
        estado_anterior: { version: prevVersion },
        estado_posterior: { version: policy.version }
    })

    return policy
}

export async function updateRoleGranular(targetUserId, actor, newRole, motivo = '') {
    if (!mongoose.Types.ObjectId.isValid(targetUserId)) throw new ServerError('ID de usuario invalido', 400)
    if (!ROLES.includes(newRole)) throw new ServerError('Rol invalido', 400)
    if (String(targetUserId) === String(actor.id)) throw new ServerError('No puedes cambiar tu propio rol', 400)
    if (!hasPermission(actor.rol, PERMISSIONS.MANAGE_ROLES)) throw new ServerError('No tienes permisos para administrar roles', 403)
    if (newRole === 'superadmin' && !hasPermission(actor.rol, PERMISSIONS.MANAGE_SUPERADMIN)) {
        throw new ServerError('Solo un superadministrador puede asignar el rol superadmin', 403)
    }

    const target = await User.findById(targetUserId).select('rol activo token_version')
    if (!target) throw new ServerError('Usuario no encontrado', 404)
    if (!canActOnRole(actor.rol, target.rol || 'user')) {
        throw new ServerError('No puedes modificar el rol de un usuario con jerarquia igual o superior', 403)
    }

    const prevRole = target.rol || 'user'
    target.rol = newRole
    target.token_version = (typeof target.token_version === 'number' ? target.token_version : 0) + 1
    await target.save()
    disconnectUserSockets(target._id, 'ROLE_UPDATED')

    await recordAuditEntry({
        actor,
        accion: 'update_role',
        tipo_objetivo: 'user',
        objetivo_id: target._id,
        motivo: motivo || `Rol cambiado de ${prevRole} a ${newRole}`,
        resultado: newRole,
        estado_anterior: { rol: prevRole },
        estado_posterior: { rol: newRole }
    })

    return target
}

export async function exportReportsCsv(actor, { period = '30d' } = {}) {
    if (!hasPermission(actor.rol, PERMISSIONS.EXPORT_REPORTS_CSV)) {
        throw new ServerError('No tienes permisos para exportar informes CSV', 403)
    }
    const days = parsePeriodDays(period)
    const startDate = new Date(Date.now() - days * 86400000)

    const reports = await Report.find({ fecha_creacion: { $gte: startDate } })
        .sort({ fecha_creacion: -1 })
        .limit(5000)
        .select('tipo_recurso motivo gravedad prioridad estado fecha_creacion fecha_resolucion')
        .lean()

    const header = 'id,tipo_recurso,motivo,gravedad,prioridad,estado,fecha_creacion,fecha_resolucion'
    const rows = reports.map((r) => [
        String(r._id),
        r.tipo_recurso,
        r.motivo,
        r.gravedad || 'medium',
        r.prioridad || 3,
        r.estado,
        r.fecha_creacion ? new Date(r.fecha_creacion).toISOString() : '',
        r.fecha_resolucion ? new Date(r.fecha_resolucion).toISOString() : ''
    ].join(','))

    await recordAuditEntry({
        actor,
        accion: 'export_analytics',
        tipo_objetivo: 'system',
        objetivo_id: new mongoose.Types.ObjectId(),
        motivo: `Exportacion CSV de denuncias (${period})`,
        resultado: `${reports.length}_rows`
    })

    return [header, ...rows].join('\n')
}

const trust_safety_service = {
    getDashboard,
    listReportsAdvanced,
    getReportDetail,
    updateReportWorkflow,
    mergeDuplicateReports,
    getUserDossier,
    addUserInternalNote,
    moderateContent,
    listCommunitiesForModeration,
    moderateCommunity,
    updateCommunityMemberRole,
    listSuspiciousEvents,
    getBlocksAnalytics,
    listAlerts,
    updateAlertStatus,
    listPolicies,
    upsertPolicy,
    updateRoleGranular,
    exportReportsCsv
}

export default trust_safety_service
