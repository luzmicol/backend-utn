import block_service from '../services/block.services.js'

export async function blockUser(request, response) {
    const { user_id } = request.params
    const result = await block_service.blockUser(request.user.id, user_id)

    return response.status(200).send({
        ok: true,
        status: 200,
        message: 'Usuario bloqueado correctamente',
        data: result
    })
}

export async function unblockUser(request, response) {
    const { user_id } = request.params
    const result = await block_service.unblockUser(request.user.id, user_id)

    return response.status(200).send({
        ok: true,
        status: 200,
        message: 'Usuario desbloqueado correctamente',
        data: result
    })
}

export async function getBlockedUsers(request, response) {
    const { page, limit } = request.query
    const blocked_users = await block_service.getBlockedUsers(request.user.id, { page, limit })

    return response.status(200).send({
        ok: true,
        status: 200,
        message: 'Usuarios bloqueados obtenidos correctamente',
        data: {
            blocked_users
        }
    })
}
