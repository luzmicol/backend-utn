import user_service from "../services/user.services.js"
import { CURRENT_LEGAL_VERSIONS, hasAcceptedCurrentLegal } from "../utils/legal.util.js"

export async function getUsers(request, response) {
    const { page, limit, q } = request.query || {}
    const { users, pagination } = await user_service.getAllPublic(request.user.id, {
        page,
        limit,
        q
    })
    return response.status(200).send({
        message: "Get users list",
        ok: true,
        status: 200,
        data: {
            users,
            pagination
        }
    })
}

export async function searchUsers(request, response) {
    const { q = '', limit = 6 } = request.query
    const users = await user_service.searchPublicUsers(q, limit, request.user?.id || null)
    return response.status(200).send({
        message: "Users search results",
        ok: true,
        status: 200,
        data: {
            users: users
        }
    })
}

export async function getMe(request, response) {
    const user = await user_service.getOwnProfile(request.user.id, {
        includeInactive: Boolean(request.user?.suspended)
    })
    const userObj = typeof user?.toJSON === 'function' ? user.toJSON() : user
    response.setHeader('Cache-Control', 'private, no-store')
    return response.status(200).send({
        message: "Get authenticated user profile successfully",
        status: 200,
        ok: true,
        data: {
            user: {
                ...userObj,
                suspended: Boolean(request.user?.suspended),
                appeal_only: Boolean(request.user?.appeal_only),
                current_legal_versions: CURRENT_LEGAL_VERSIONS,
                needs_legal_acceptance: !hasAcceptedCurrentLegal(userObj)
            }
        }
    })
}

export async function updateMe(request, response) {
    const user = await user_service.updateOwnProfile(request.user.id, request.body)
    return response.status(200).send({
        message: "Profile updated successfully",
        status: 200,
        ok: true,
        data: {
            user: user
        }
    })
}

export async function uploadMyAvatar(request, response) {
    const user = await user_service.updateOwnAvatar(request.user.id, request.file)
    return response.status(200).send({
        message: "Avatar updated successfully",
        status: 200,
        ok: true,
        data: {
            user: user
        }
    })
}

export async function deleteMyAvatar(request, response) {
    const user = await user_service.deleteOwnAvatar(request.user.id)
    return response.status(200).send({
        message: "Avatar removed successfully",
        status: 200,
        ok: true,
        data: {
            user: user
        }
    })
}

export async function checkUsernameAvailability(request, response) {
    const result = await user_service.checkUsernameAvailability(request.query.username)
    return response.status(200).send({
        message: "Username availability checked",
        status: 200,
        ok: true,
        data: result
    })
}

export async function updateMyUsername(request, response) {
    const user = await user_service.updateOwnUsername(request.user.id, request.body?.username)
    return response.status(200).send({
        message: "Username updated successfully",
        status: 200,
        ok: true,
        data: {
            user: user
        }
    })
}

export async function getUserById(request, response) {
    const user_id = request.params.user_id
    const user = await user_service.getPublicById(user_id, request.user?.id || null)

    return response.status(200).send({
        message: "Get user details successfully",
        status: 200,
        ok: true,
        data: {
            user: user
        }
    })
}

export async function updateMyPreferences(request, response) {
    const user = await user_service.updatePreferences(request.user.id, request.body)
    return response.status(200).send({
        ok: true,
        status: 200,
        message: "Preferencias actualizadas correctamente",
        data: { user }
    })
}

export async function getMutedUsers(request, response) {
    const muted_users = await user_service.getMutedUsers(request.user.id)
    return response.status(200).send({
        ok: true,
        status: 200,
        message: "Usuarios silenciados obtenidos correctamente",
        data: { muted_users }
    })
}

export async function muteUser(request, response) {
    const { user_id } = request.params
    const { mute_posts = true, mute_notifications = true } = request.body || {}
    const result = await user_service.muteUser(request.user.id, user_id, {
        mute_posts,
        mute_notifications
    })
    return response.status(200).send({
        ok: true,
        status: 200,
        message: result.muted ? "Usuario silenciado correctamente" : "Silencio quitado correctamente",
        data: result
    })
}

export async function unmuteUser(request, response) {
    const { user_id } = request.params
    const result = await user_service.unmuteUser(request.user.id, user_id)
    return response.status(200).send({
        ok: true,
        status: 200,
        message: "Silencio quitado correctamente",
        data: result
    })
}
