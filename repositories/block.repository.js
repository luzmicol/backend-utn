import Block from '../models/block.model.js'

class BlockRepository {
    async create(blocker_id, blocked_id) {
        return await Block.create({
            fk_id_bloqueador: blocker_id,
            fk_id_bloqueado: blocked_id
        })
    }

    async getByPair(blocker_id, blocked_id) {
        if (!blocker_id || !blocked_id) return null
        return await Block.findOne({
            fk_id_bloqueador: blocker_id,
            fk_id_bloqueado: blocked_id
        })
            .select('_id')
            .lean()
    }

    async deleteByPair(blocker_id, blocked_id) {
        return await Block.findOneAndDelete({
            fk_id_bloqueador: blocker_id,
            fk_id_bloqueado: blocked_id
        })
    }

    async isBlockedEitherWay(userA, userB) {
        if (!userA || !userB) return false
        const found = await Block.exists({
            $or: [
                { fk_id_bloqueador: userA, fk_id_bloqueado: userB },
                { fk_id_bloqueador: userB, fk_id_bloqueado: userA }
            ]
        })
        return Boolean(found)
    }

    async getBlockedIdsForUser(user_id) {
        if (!user_id) return []
        const docs = await Block.find({
            $or: [
                { fk_id_bloqueador: user_id },
                { fk_id_bloqueado: user_id }
            ]
        })
            .select('fk_id_bloqueador fk_id_bloqueado')
            .lean()

        const selfStr = String(user_id)
        const ids = new Set()
        for (const doc of docs) {
            const a = String(doc.fk_id_bloqueador)
            const b = String(doc.fk_id_bloqueado)
            if (a !== selfStr) ids.add(a)
            if (b !== selfStr) ids.add(b)
        }
        return Array.from(ids)
    }

    async getBlockedUsersByBlocker(blocker_id, { page = 1, limit = 50 } = {}) {
        const parsedPage = Number.parseInt(page, 10)
        const safePage = Number.isFinite(parsedPage) && parsedPage >= 1 ? parsedPage : 1
        const parsedLimit = Number.parseInt(limit, 10)
        const safeLimit = Number.isFinite(parsedLimit) && parsedLimit >= 1 ? Math.min(parsedLimit, 100) : 50
        const skip = (safePage - 1) * safeLimit

        return await Block.find({ fk_id_bloqueador: blocker_id })
            .sort({ fecha_creacion: -1, _id: -1 })
            .skip(skip)
            .limit(safeLimit)
            .populate({
                path: 'fk_id_bloqueado',
                match: { activo: true },
                select: '_id nombre username avatar_url'
            })
            .lean()
    }
}

const block_repository = new BlockRepository()
export default block_repository
