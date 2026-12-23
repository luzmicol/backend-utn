import trust_safety_service from '../services/trustSafety.services.js'
import sanction_service from '../services/sanction.services.js'
import appeal_service from '../services/appeal.services.js'
import moderation_log_repository from '../repositories/moderationLog.repository.js'
import { getPermissionsForRole, ROLES } from '../utils/permissions.util.js'

export async function getMyTrustContext(request, response) {
    const [sanctions, appeals] = await Promise.all([
        sanction_service.getMySanctions(request.user.id),
        appeal_service.getMyAppeals(request.user.id)
    ])
    return response.status(200).send({
        ok: true,
        status: 200,
        message: 'Contexto de Trust & Safety obtenido correctamente',
        data: {
            role: request.user.rol,
            permissions: getPermissionsForRole(request.user.rol),
            available_roles: ROLES,
            my_sanctions: sanctions,
            my_appeals: appeals
        }
    })
}

export async function getDashboard(request, response) {
    const { period } = request.query
    const data = await trust_safety_service.getDashboard({ period })
    return response.status(200).send({ ok: true, status: 200, message: 'Dashboard de Trust & Safety obtenido', data })
}

export async function listReports(request, response) {
    const data = await trust_safety_service.listReportsAdvanced(request.query)
    return response.status(200).send({ ok: true, status: 200, message: 'Denuncias obtenidas', data })
}

export async function getReportDetail(request, response) {
    const data = await trust_safety_service.getReportDetail(request.params.report_id, request.user)
    return response.status(200).send({ ok: true, status: 200, message: 'Expediente de denuncia obtenido', data })
}

export async function updateReport(request, response) {
    const report = await trust_safety_service.updateReportWorkflow(request.params.report_id, request.user, request.body)
    return response.status(200).send({ ok: true, status: 200, message: 'Denuncia actualizada', data: { report } })
}

export async function mergeReports(request, response) {
    const { duplicate_ids, motivo } = request.body || {}
    const data = await trust_safety_service.mergeDuplicateReports(request.params.report_id, duplicate_ids, request.user, motivo)
    return response.status(200).send({ ok: true, status: 200, message: 'Denuncias fusionadas', data })
}

export async function getUserDossier(request, response) {
    const data = await trust_safety_service.getUserDossier(request.params.user_id)
    return response.status(200).send({ ok: true, status: 200, message: 'Expediente de usuario obtenido', data })
}

export async function addUserNote(request, response) {
    const notes = await trust_safety_service.addUserInternalNote(request.params.user_id, request.user, request.body?.contenido)
    return response.status(201).send({ ok: true, status: 201, message: 'Nota interna agregada', data: { notas_internas: notes } })
}

export async function updateUserRole(request, response) {
    const { rol, motivo } = request.body || {}
    const user = await trust_safety_service.updateRoleGranular(request.params.user_id, request.user, rol, motivo)
    return response.status(200).send({ ok: true, status: 200, message: 'Rol actualizado', data: { user } })
}

export async function listSanctions(request, response) {
    const data = await sanction_service.listSanctions(request.query)
    return response.status(200).send({ ok: true, status: 200, message: 'Sanciones obtenidas', data })
}

export async function issueSanction(request, response) {
    const sanction = await sanction_service.issueSanction(request.user, request.body)
    return response.status(201).send({ ok: true, status: 201, message: 'Sancion aplicada correctamente', data: { sanction } })
}

export async function revokeSanction(request, response) {
    const sanction = await sanction_service.revokeSanction(request.params.sanction_id, request.user, request.body?.motivo)
    return response.status(200).send({ ok: true, status: 200, message: 'Sancion revocada correctamente', data: { sanction } })
}

export async function moderateContent(request, response) {
    const data = await trust_safety_service.moderateContent(request.params.tipo, request.params.recurso_id, request.user, request.body)
    return response.status(200).send({ ok: true, status: 200, message: 'Accion de moderacion aplicada', data })
}

export async function createAppeal(request, response) {
    const appeal = await appeal_service.createAppeal(request.user.id, request.body)
    return response.status(201).send({ ok: true, status: 201, message: 'Apelacion registrada correctamente', data: { appeal } })
}

export async function listAppeals(request, response) {
    const data = await appeal_service.listAppeals(request.query)
    return response.status(200).send({ ok: true, status: 200, message: 'Apelaciones obtenidas', data })
}

export async function resolveAppeal(request, response) {
    const appeal = await appeal_service.resolveAppeal(request.params.appeal_id, request.user, request.body)
    return response.status(200).send({ ok: true, status: 200, message: 'Apelacion actualizada', data: { appeal } })
}

export async function listCommunities(request, response) {
    const data = await trust_safety_service.listCommunitiesForModeration(request.query, request.user)
    return response.status(200).send({ ok: true, status: 200, message: 'Comunidades obtenidas', data })
}

export async function moderateCommunity(request, response) {
    const community = await trust_safety_service.moderateCommunity(request.params.community_id, request.user, request.body)
    return response.status(200).send({ ok: true, status: 200, message: 'Comunidad actualizada', data: { community } })
}

export async function updateCommunityMemberRole(request, response) {
    const member = await trust_safety_service.updateCommunityMemberRole(
        request.params.community_id,
        request.params.user_id,
        request.user,
        request.body?.rol
    )
    return response.status(200).send({ ok: true, status: 200, message: 'Rol comunitario actualizado', data: { member } })
}

export async function listSuspiciousEvents(request, response) {
    const data = await trust_safety_service.listSuspiciousEvents(request.query)
    return response.status(200).send({ ok: true, status: 200, message: 'Eventos sospechosos obtenidos', data })
}

export async function getBlocksAnalytics(request, response) {
    const data = await trust_safety_service.getBlocksAnalytics(request.query)
    return response.status(200).send({ ok: true, status: 200, message: 'Analitica de bloqueos obtenida', data })
}

export async function listAlerts(request, response) {
    const data = await trust_safety_service.listAlerts(request.query)
    return response.status(200).send({ ok: true, status: 200, message: 'Alertas internas obtenidas', data })
}

export async function updateAlert(request, response) {
    const alert = await trust_safety_service.updateAlertStatus(request.params.alert_id, request.user, request.body?.estado)
    return response.status(200).send({ ok: true, status: 200, message: 'Alerta actualizada', data: { alert } })
}

export async function listAuditLogs(request, response) {
    const { page, limit, accion } = request.query
    const data = await moderation_log_repository.getPaginated({ page, limit, accion })
    return response.status(200).send({ ok: true, status: 200, message: 'Auditoria obtenida', data })
}

export async function listPolicies(_request, response) {
    const policies = await trust_safety_service.listPolicies()
    return response.status(200).send({ ok: true, status: 200, message: 'Politicas obtenidas', data: { policies } })
}

export async function upsertPolicy(request, response) {
    const policy = await trust_safety_service.upsertPolicy(request.params.slug, request.user, request.body)
    return response.status(200).send({ ok: true, status: 200, message: 'Politica guardada con historial de versiones', data: { policy } })
}

export async function exportCsv(request, response) {
    const csv = await trust_safety_service.exportReportsCsv(request.user, { period: request.query.period })
    response.setHeader('Content-Type', 'text/csv; charset=utf-8')
    response.setHeader('Content-Disposition', 'attachment; filename="loop-trust-safety-reports.csv"')
    return response.status(200).send(csv)
}
