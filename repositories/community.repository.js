import Community from "../models/community.model.js"

class CommunityRepository {
    async create(user_id, nombre, descripcion = "") {
        const community_created = await Community.create({
            nombre: nombre,
            descripcion: descripcion,
            fk_id_creador: user_id
        })

        return await Community.findById(community_created._id)
            .populate('fk_id_creador', 'nombre username avatar_url')
    }

    async getAllActive({ q = '', page = 1, limit = 50 } = {}) {
        const parsedPage = Number.parseInt(page, 10)
        const safePage = Number.isFinite(parsedPage) && parsedPage >= 1 ? parsedPage : 1
        const parsedLimit = Number.parseInt(limit, 10)
        const safeLimit = Number.isFinite(parsedLimit) && parsedLimit >= 1 ? Math.min(parsedLimit, 100) : 50
        const skip = (safePage - 1) * safeLimit

        const filter = { activa: true }
        const trimmed = typeof q === 'string' ? q.trim().slice(0, 100) : ''
        if (trimmed) {
            const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
            const regex = new RegExp(escaped, 'i')
            filter.$or = [
                { nombre: regex },
                { descripcion: regex }
            ]
        }

        let findQuery = Community.find(filter)
            .sort({ fecha_creacion: -1, _id: -1 })
            .skip(skip)
            .limit(safeLimit)
            .populate('fk_id_creador', 'nombre username avatar_url')
        if (typeof findQuery?.lean === 'function') findQuery = findQuery.lean()
        if (typeof findQuery?.maxTimeMS === 'function') findQuery = findQuery.maxTimeMS(8000)

        let countQuery = Community.countDocuments(filter)
        if (typeof countQuery?.maxTimeMS === 'function') countQuery = countQuery.maxTimeMS(8000)

        const [communities, total] = await Promise.all([findQuery, countQuery])

        return {
            communities,
            pagination: {
                page: safePage,
                limit: safeLimit,
                total,
                has_more: skip + communities.length < total
            }
        }
    }

    async getActiveById(community_id) {
        return await Community.findOne({
            _id: community_id,
            activa: true
        })
            .populate('fk_id_creador', 'nombre username avatar_url')
    }

    async updateById(community_id, update_data) {
        return await Community.findByIdAndUpdate(
            community_id,
            update_data,
            { returnDocument: 'after' }
        )
            .populate('fk_id_creador', 'nombre username avatar_url')
    }

    async softDeleteById(community_id) {
        return await Community.findByIdAndUpdate(
            community_id,
            { activa: false, fk_id_publicacion_fijada: null },
            { returnDocument: 'after' }
        )
    }

    async clearPinnedPostByPostId(post_id) {
        return await Community.updateMany(
            { fk_id_publicacion_fijada: post_id },
            { fk_id_publicacion_fijada: null }
        )
    }
}

const community_repository = new CommunityRepository()

export default community_repository
