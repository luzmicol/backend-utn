import Post from "../models/post.model.js"

class PostRepository {
    async create(
        user_id,
        contenido,
        community_id = null,
        menciones = [],
        imagen_url = '',
        imagen_width = null,
        imagen_height = null,
        imagenes = [],
        media = []
    ) {
        const post_created = await Post.create({
            contenido: contenido,
            imagen_url: imagen_url,
            imagen_width: imagen_width,
            imagen_height: imagen_height,
            imagenes: imagenes,
            media: media,
            fk_id_usuario: user_id,
            fk_id_comunidad: community_id,
            menciones: menciones
        })

        return await Post.findById(post_created._id)
            .populate('fk_id_usuario', 'nombre username avatar_url')
            .populate('fk_id_comunidad', 'nombre')
            .populate('menciones.fk_id_usuario', 'nombre username avatar_url')
    }

    async getAllActive({
        user_id = null,
        community_id = null,
        feed_author_ids = null,
        feed_community_ids = null,
        exclude_author_ids = [],
        page = 1,
        limit = 20
    } = {}) {
        const safePage = Math.max(Number(page) || 1, 1)
        const safeLimit = Math.min(Math.max(Number(limit) || 20, 1), 50)
        const skip = (safePage - 1) * safeLimit

        const filter = { activo: true }
        if (user_id) {
            filter.fk_id_usuario = user_id
        }
        if (community_id) {
            filter.fk_id_comunidad = community_id
        }
        if (!user_id && !community_id && Array.isArray(feed_author_ids)) {
            const orClauses = []
            if (feed_author_ids.length > 0) {
                orClauses.push({ fk_id_usuario: { $in: feed_author_ids } })
            }
            if (Array.isArray(feed_community_ids) && feed_community_ids.length > 0) {
                orClauses.push({ fk_id_comunidad: { $in: feed_community_ids } })
            }
            if (orClauses.length > 0) {
                filter.$or = orClauses
            }
        }
        if (!user_id && Array.isArray(exclude_author_ids) && exclude_author_ids.length > 0) {
            filter.fk_id_usuario = { ...(typeof filter.fk_id_usuario === 'object' ? filter.fk_id_usuario : {}), $nin: exclude_author_ids }
        }

        let findQuery = Post.find(filter)
            .sort({ fecha_creacion: -1, _id: -1 })
            .skip(skip)
            .limit(safeLimit)
            .populate('fk_id_usuario', 'nombre username avatar_url')
            .populate('fk_id_comunidad', 'nombre')
            .populate('menciones.fk_id_usuario', 'nombre username avatar_url')
        if (typeof findQuery?.lean === 'function') findQuery = findQuery.lean()
        if (typeof findQuery?.maxTimeMS === 'function') findQuery = findQuery.maxTimeMS(8000)

        let countQuery = Post.countDocuments(filter)
        if (typeof countQuery?.maxTimeMS === 'function') countQuery = countQuery.maxTimeMS(8000)

        const [posts, total] = await Promise.all([findQuery, countQuery])

        return {
            posts,
            pagination: {
                page: safePage,
                limit: safeLimit,
                total,
                has_more: skip + posts.length < total
            }
        }
    }

    async getActiveById(post_id) {
        return await Post.findOne({
            _id: post_id,
            activo: true
        })
            .populate('fk_id_usuario', 'nombre username avatar_url')
            .populate('fk_id_comunidad', 'nombre')
            .populate('menciones.fk_id_usuario', 'nombre username avatar_url')
    }

    async searchActive({ q = '', exclude_author_ids = [], page = 1, limit = 20 } = {}) {
        const safePage = Math.max(Number.parseInt(page, 10) || 1, 1)
        const safeLimit = Math.min(Math.max(Number.parseInt(limit, 10) || 20, 1), 50)
        const skip = (safePage - 1) * safeLimit
        const trimmed = typeof q === 'string' ? q.trim().slice(0, 120) : ''

        if (!trimmed) {
            return {
                posts: [],
                pagination: { page: safePage, limit: safeLimit, total: 0, has_more: false }
            }
        }

        const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        const filter = {
            activo: true,
            contenido: { $regex: escaped, $options: 'i' }
        }
        if (Array.isArray(exclude_author_ids) && exclude_author_ids.length > 0) {
            filter.fk_id_usuario = { $nin: exclude_author_ids }
        }

        let findQuery = Post.find(filter)
            .sort({ fecha_creacion: -1, _id: -1 })
            .skip(skip)
            .limit(safeLimit)
            .populate('fk_id_usuario', 'nombre username avatar_url')
            .populate('fk_id_comunidad', 'nombre')
            .populate('menciones.fk_id_usuario', 'nombre username avatar_url')
        if (typeof findQuery?.lean === 'function') findQuery = findQuery.lean()
        if (typeof findQuery?.maxTimeMS === 'function') findQuery = findQuery.maxTimeMS(8000)

        let countQuery = Post.countDocuments(filter)
        if (typeof countQuery?.maxTimeMS === 'function') countQuery = countQuery.maxTimeMS(8000)

        const [posts, total] = await Promise.all([findQuery, countQuery])

        return {
            posts,
            pagination: {
                page: safePage,
                limit: safeLimit,
                total,
                has_more: skip + posts.length < total
            }
        }
    }

    async updateContentById(post_id, contenido, menciones = [], imagen_url, imagen_width, imagen_height, imagenes) {
        const update_fields = {
            contenido: contenido,
            menciones: menciones,
            editado: true,
            fecha_edicion: new Date()
        }
        if (imagen_url !== undefined) {
            update_fields.imagen_url = imagen_url
        }
        if (imagen_width !== undefined) {
            update_fields.imagen_width = imagen_width
        }
        if (imagen_height !== undefined) {
            update_fields.imagen_height = imagen_height
        }
        if (imagenes !== undefined) {
            update_fields.imagenes = imagenes
        }

        return await Post.findByIdAndUpdate(
            post_id,
            update_fields,
            { returnDocument: 'after' }
        )
            .populate('fk_id_usuario', 'nombre username avatar_url')
            .populate('fk_id_comunidad', 'nombre')
            .populate('menciones.fk_id_usuario', 'nombre username avatar_url')
    }

    async softDeleteById(post_id) {
        return await Post.findByIdAndUpdate(
            post_id,
            { activo: false },
            { returnDocument: 'after' }
        )
    }

    async getActiveIdsAndImagesByCommunityId(community_id) {
        return await Post.find({
            fk_id_comunidad: community_id,
            activo: true
        })
            .select('_id imagen_url imagenes.url')
            .lean()
    }

    async getReferencedImageUrls(urls, excludePostIds = []) {
        const uniqueUrls = [...new Set((urls || []).filter(Boolean))]
        if (uniqueUrls.length === 0) {
            return new Set()
        }

        const filter = {
            activo: true,
            $or: [
                { imagen_url: { $in: uniqueUrls } },
                { 'imagenes.url': { $in: uniqueUrls } }
            ]
        }

        if (Array.isArray(excludePostIds) && excludePostIds.length > 0) {
            filter._id = { $nin: excludePostIds }
        }

        const matchingPosts = await Post.find(filter)
            .select('imagen_url imagenes.url')
            .lean()

        const referenced = new Set()
        const urlSet = new Set(uniqueUrls)
        for (const post of matchingPosts) {
            if (post.imagen_url && urlSet.has(post.imagen_url)) {
                referenced.add(post.imagen_url)
            }
            if (Array.isArray(post.imagenes)) {
                for (const img of post.imagenes) {
                    if (img?.url && urlSet.has(img.url)) {
                        referenced.add(img.url)
                    }
                }
            }
        }

        return referenced
    }

    async softDeleteByCommunityId(community_id) {
        return await Post.updateMany(
            { fk_id_comunidad: community_id, activo: true },
            { activo: false }
        )
    }
}

const post_repository = new PostRepository()

export default post_repository
