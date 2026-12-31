import mongoose from "mongoose"
import follow_repository from "../repositories/follow.repository.js"
import user_repository from "../repositories/user.repository.js"
import notification_service from "./notification.services.js"
import block_service from "./block.services.js"
import ServerError from "../utils/error.util.js"

async function validateActiveUser(user_id) {
    if (!mongoose.Types.ObjectId.isValid(user_id)) {
        throw new ServerError("User id invalido", 400)
    }

    const user = await user_repository.getPublicById(user_id)

    if (!user || !user.activo || !user.email_verificado) {
        throw new ServerError("Usuario no encontrado o inactivo", 404)
    }

    return user
}

async function followUser(follower_id, target_user_id) {
    await validateActiveUser(target_user_id)

    if (String(follower_id) === String(target_user_id)) {
        throw new ServerError("No puedes seguirte a ti mismo", 400)
    }

    await block_service.assertNotBlocked(follower_id, target_user_id, "No es posible seguir a este usuario", 403)

    const existing_follow = await follow_repository.getByFollowerAndFollowed(
        follower_id,
        target_user_id
    )

    if (existing_follow) {
        throw new ServerError("Ya sigues a este usuario", 400)
    }

    let follow_created
    try {
        follow_created = await follow_repository.create(follower_id, target_user_id)
    } catch (error) {
        if (error?.code === 11000) {
            throw new ServerError("Ya sigues a este usuario", 409)
        }
        throw error
    }

    await notification_service.notify({
        recipient_id: target_user_id,
        actor_id: follower_id,
        tipo: 'follow'
    })

    return {
        follow: follow_created,
        is_following: true
    }
}

async function unfollowUser(follower_id, target_user_id) {
    await validateActiveUser(target_user_id)

    const follow_deleted = await follow_repository.deleteByFollowerAndFollowed(
        follower_id,
        target_user_id
    )

    if (!follow_deleted) {
        throw new ServerError("No sigues a este usuario", 404)
    }

    await notification_service.deleteByActorAndRecipientAndType(follower_id, target_user_id, 'follow')

    return {
        is_following: false
    }
}

async function getFollowers(target_user_id, { page, limit, requester_id = null } = {}) {
    await validateActiveUser(target_user_id)

    if (requester_id && String(requester_id) !== String(target_user_id)) {
        await block_service.assertNotBlocked(requester_id, target_user_id, "Usuario no encontrado", 404)
    }

    const [follows, blockedSet] = await Promise.all([
        follow_repository.getFollowersByUserId(target_user_id, { page, limit }),
        requester_id ? block_service.getBlockedIdSet(requester_id) : Promise.resolve(new Set())
    ])

    return follows
        .filter((item) => item.fk_id_seguidor && !blockedSet.has(String(item.fk_id_seguidor._id)))
        .map(item => ({
            _id: item.fk_id_seguidor._id,
            nombre: item.fk_id_seguidor.nombre,
            username: item.fk_id_seguidor.username || '',
            avatar_url: item.fk_id_seguidor.avatar_url || '',
            fecha_follow: item.fecha_creacion
        }))
}

async function getFollowing(target_user_id, { page, limit, requester_id = null } = {}) {
    await validateActiveUser(target_user_id)

    if (requester_id && String(requester_id) !== String(target_user_id)) {
        await block_service.assertNotBlocked(requester_id, target_user_id, "Usuario no encontrado", 404)
    }

    const [follows, blockedSet] = await Promise.all([
        follow_repository.getFollowingByUserId(target_user_id, { page, limit }),
        requester_id ? block_service.getBlockedIdSet(requester_id) : Promise.resolve(new Set())
    ])

    return follows
        .filter((item) => item.fk_id_seguido && !blockedSet.has(String(item.fk_id_seguido._id)))
        .map(item => ({
            _id: item.fk_id_seguido._id,
            nombre: item.fk_id_seguido.nombre,
            username: item.fk_id_seguido.username || '',
            avatar_url: item.fk_id_seguido.avatar_url || '',
            fecha_follow: item.fecha_creacion
        }))
}

async function getFollowStatus(follower_id, target_user_id) {
    await validateActiveUser(target_user_id)

    if (String(follower_id) !== String(target_user_id)) {
        const blockedSet = await block_service.getBlockedIdSet(follower_id)
        if (blockedSet.has(String(target_user_id))) {
            return {
                is_following: false,
                follows_me: false,
                is_mutual: false,
                is_blocked: true
            }
        }
    }

    const [existing_follow, reverse_follow] = await Promise.all([
        follow_repository.getByFollowerAndFollowed(follower_id, target_user_id),
        follow_repository.getByFollowerAndFollowed(target_user_id, follower_id)
    ])

    const is_following = Boolean(existing_follow)
    const follows_me = Boolean(reverse_follow)

    return {
        is_following,
        follows_me,
        is_mutual: is_following && follows_me
    }
}

const follow_service = {
    followUser,
    unfollowUser,
    getFollowers,
    getFollowing,
    getFollowStatus
}

export default follow_service
