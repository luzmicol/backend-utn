import mongoose from 'mongoose'
import block_repository from '../repositories/block.repository.js'
import follow_repository from '../repositories/follow.repository.js'
import user_repository from '../repositories/user.repository.js'
import ServerError from '../utils/error.util.js'

async function blockUser(blocker_id, target_user_id) {
    if (!mongoose.Types.ObjectId.isValid(target_user_id)) {
        throw new ServerError('User id invalido', 400)
    }

    if (String(blocker_id) === String(target_user_id)) {
        throw new ServerError('No puedes bloquearte a ti mismo', 400)
    }

    const target = await user_repository.getPublicProfileById(target_user_id)
    if (!target) {
        throw new ServerError('Usuario no encontrado', 404)
    }

    try {
        await block_repository.create(blocker_id, target_user_id)
    } catch (error) {
        if (error?.code !== 11000) {
            throw error
        }
    }

    // Al bloquear, se eliminan relaciones de seguimiento en ambos sentidos
    await Promise.allSettled([
        follow_repository.deleteByFollowerAndFollowed(blocker_id, target_user_id),
        follow_repository.deleteByFollowerAndFollowed(target_user_id, blocker_id)
    ])

    return { blocked: true }
}

async function unblockUser(blocker_id, target_user_id) {
    if (!mongoose.Types.ObjectId.isValid(target_user_id)) {
        throw new ServerError('User id invalido', 400)
    }

    await block_repository.deleteByPair(blocker_id, target_user_id)
    return { blocked: false }
}

async function getBlockedUsers(blocker_id, { page, limit } = {}) {
    const docs = await block_repository.getBlockedUsersByBlocker(blocker_id, { page, limit })
    return docs
        .filter((doc) => doc.fk_id_bloqueado)
        .map((doc) => ({
            _id: doc.fk_id_bloqueado._id,
            nombre: doc.fk_id_bloqueado.nombre,
            username: doc.fk_id_bloqueado.username || '',
            avatar_url: doc.fk_id_bloqueado.avatar_url || '',
            fecha_bloqueo: doc.fecha_creacion
        }))
}

async function assertNotBlocked(userA, userB, errorMessage = 'No se puede completar esta accion', statusCode = 403) {
    if (!userA || !userB || String(userA) === String(userB)) {
        return
    }
    const blocked = await block_repository.isBlockedEitherWay(userA, userB)
    if (blocked) {
        throw new ServerError(errorMessage, statusCode)
    }
}

async function getBlockedIdSet(user_id) {
    const ids = await block_repository.getBlockedIdsForUser(user_id)
    return new Set(ids.map(String))
}

const block_service = {
    blockUser,
    unblockUser,
    getBlockedUsers,
    assertNotBlocked,
    getBlockedIdSet
}

export default block_service
