import report_service from '../services/report.services.js'

export async function createReport(request, response) {
    const { tipo_recurso, recurso_id, motivo, descripcion } = request.body || {}
    const report = await report_service.createReport(request.user.id, {
        tipo_recurso,
        recurso_id,
        motivo,
        descripcion
    })

    return response.status(201).send({
        ok: true,
        status: 201,
        message: 'Denuncia registrada correctamente',
        data: { report }
    })
}

export async function getModerationStats(_request, response) {
    const stats = await report_service.getModerationStats()

    return response.status(200).send({
        ok: true,
        status: 200,
        message: 'Estadisticas de moderacion obtenidas correctamente',
        data: stats
    })
}

export async function listReports(request, response) {
    const { estado, tipo_recurso, page, limit } = request.query
    const result = await report_service.listReports({ estado, tipo_recurso, page, limit })

    return response.status(200).send({
        ok: true,
        status: 200,
        message: 'Denuncias obtenidas correctamente',
        data: result
    })
}

export async function listModerationLogs(request, response) {
    const { page, limit, accion } = request.query
    const result = await report_service.listModerationLogs({ page, limit, accion })

    return response.status(200).send({
        ok: true,
        status: 200,
        message: 'Historial de moderacion obtenido correctamente',
        data: result
    })
}

export async function listUsersForModeration(request, response) {
    const { q, rol, activo, page, limit } = request.query
    const result = await report_service.listUsersForModeration({ q, rol, activo, page, limit })

    return response.status(200).send({
        ok: true,
        status: 200,
        message: 'Usuarios obtenidos correctamente',
        data: result
    })
}

export async function resolveReport(request, response) {
    const { report_id } = request.params
    const { estado, nota_resolucion } = request.body || {}
    const report = await report_service.resolveReport(report_id, request.user, {
        estado,
        nota_resolucion
    })

    return response.status(200).send({
        ok: true,
        status: 200,
        message: 'Denuncia actualizada correctamente',
        data: { report }
    })
}

export async function hideContent(request, response) {
    const { tipo, recurso_id } = request.params
    const { motivo } = request.body || {}
    const result = await report_service.hideContent(tipo, recurso_id, request.user, motivo)

    return response.status(200).send({
        ok: true,
        status: 200,
        message: 'Contenido ocultado correctamente',
        data: result
    })
}

export async function updateUserRole(request, response) {
    const { user_id } = request.params
    const { rol, motivo } = request.body || {}
    const user = await report_service.updateUserRole(user_id, request.user, rol, motivo)

    return response.status(200).send({
        ok: true,
        status: 200,
        message: 'Rol de usuario actualizado correctamente',
        data: { user }
    })
}

export async function revokeUserSessions(request, response) {
    const { user_id } = request.params
    const { motivo } = request.body || {}
    const result = await report_service.revokeUserSessions(user_id, request.user, motivo)

    return response.status(200).send({
        ok: true,
        status: 200,
        message: 'Sesiones del usuario revocadas correctamente',
        data: result
    })
}

export async function deactivateUser(request, response) {
    const { user_id } = request.params
    const { motivo } = request.body || {}
    const user = await report_service.deactivateUser(user_id, request.user, motivo)

    return response.status(200).send({
        ok: true,
        status: 200,
        message: 'Usuario desactivado correctamente',
        data: { user }
    })
}

export async function reactivateUser(request, response) {
    const { user_id } = request.params
    const { motivo } = request.body || {}
    const user = await report_service.reactivateUser(user_id, request.user, motivo)

    return response.status(200).send({
        ok: true,
        status: 200,
        message: 'Usuario reactivado correctamente',
        data: { user }
    })
}
