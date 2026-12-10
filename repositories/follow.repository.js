import Follow from "../models/follow.model.js"
import User from "../models/user.model.js"

class FollowRepository {
    async create(follower_id, followed_id) {
        return await Follow.create({
            fk_id_seguidor: follower_id,
            fk_id_seguido: followed_id
        })
    }

    async getByFollowerAndFollowed(follower_id, followed_id) {
        return await Follow.findOne({
            fk_id_seguidor: follower_id,
            fk_id_seguido: followed_id
        })
    }

    async deleteByFollowerAndFollowed(follower_id, followed_id) {
        return await Follow.findOneAndDelete({
            fk_id_seguidor: follower_id,
            fk_id_seguido: followed_id
        })
    }

    async getFollowersByUserId(user_id, { page = 1, limit = 50 } = {}) {
        const parsedPage = Number.parseInt(page, 10)
        const safePage = Number.isFinite(parsedPage) && parsedPage >= 1 ? parsedPage : 1
        const parsedLimit = Number.parseInt(limit, 10)
        const safeLimit = Number.isFinite(parsedLimit) && parsedLimit >= 1 ? Math.min(parsedLimit, 100) : 50
        const skip = (safePage - 1) * safeLimit

        return await Follow.find({
            fk_id_seguido: user_id
        })
            .sort({ fecha_creacion: -1, _id: -1 })
            .skip(skip)
            .limit(safeLimit)
            .populate({
                path: 'fk_id_seguidor',
                match: { activo: true },
                select: 'nombre username avatar_url'
            })
    }

    async getFollowingByUserId(user_id, { page = 1, limit = 50 } = {}) {
        const parsedPage = Number.parseInt(page, 10)
        const safePage = Number.isFinite(parsedPage) && parsedPage >= 1 ? parsedPage : 1
        const parsedLimit = Number.parseInt(limit, 10)
        const safeLimit = Number.isFinite(parsedLimit) && parsedLimit >= 1 ? Math.min(parsedLimit, 100) : 50
        const skip = (safePage - 1) * safeLimit

        return await Follow.find({
            fk_id_seguidor: user_id
        })
            .sort({ fecha_creacion: -1, _id: -1 })
            .skip(skip)
            .limit(safeLimit)
            .populate({
                path: 'fk_id_seguido',
                match: { activo: true },
                select: 'nombre username avatar_url'
            })
    }

    async getFollowingIdsByUserId(user_id) {
        const docs = await Follow.find({
            fk_id_seguidor: user_id
        })
            .select('fk_id_seguido')
            .lean()

        const candidateIds = docs.map((doc) => doc.fk_id_seguido).filter(Boolean)
        if (candidateIds.length === 0) {
            return []
        }

        const activeUsers = await User.find({
            _id: { $in: candidateIds },
            activo: true
        })
            .select('_id')
            .lean()

        return activeUsers.map((u) => u._id)
    }

    async getFollowedIdsInList(follower_id, candidate_ids) {
        if (!Array.isArray(candidate_ids) || candidate_ids.length === 0) {
            return new Set()
        }
        const docs = await Follow.find({
            fk_id_seguidor: follower_id,
            fk_id_seguido: { $in: candidate_ids }
        })
            .select('fk_id_seguido')
            .lean()
        return new Set(docs.map((doc) => String(doc.fk_id_seguido)))
    }
}

const follow_repository = new FollowRepository()

export default follow_repository
