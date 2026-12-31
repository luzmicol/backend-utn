/* 
Un repository es donde manejamos la comunicacion con nuestros datos (Generalmente la DB)
*/

import User from "../models/user.model.js"

class UserRepository {

    async create(nombre, email, password, username, extra = {}) {
        const user_created = await User.create({
            nombre: nombre,
            email: email,
            password: password,
            ...(username ? { username } : {}),
            ...(extra?.fecha_nacimiento ? { fecha_nacimiento: extra.fecha_nacimiento } : {}),
            ...(extra?.legal_acceptance ? { legal_acceptance: extra.legal_acceptance } : {}),
            ...(extra?.legal_status ? { legal_status: extra.legal_status } : {})
        })
        return user_created
    }

    async get({ exclude_user_id = null, exclude_user_ids = [], q = '', page = 1, limit = 15 } = {}) {
        const safePage = Math.max(Number.parseInt(page, 10) || 1, 1)
        const safeLimit = Math.min(Math.max(Number.parseInt(limit, 10) || 15, 1), 15)
        const skip = (safePage - 1) * safeLimit

        const filter = { activo: true, email_verificado: true }
        const excludedIds = [
            ...(exclude_user_id ? [exclude_user_id] : []),
            ...(Array.isArray(exclude_user_ids) ? exclude_user_ids : [])
        ]
        if (excludedIds.length > 0) {
            filter._id = { $nin: excludedIds }
        }

        const trimmed = typeof q === 'string' ? q.trim() : ''
        if (trimmed) {
            const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
            const regex = new RegExp(escaped, 'i')
            filter.$or = [
                { nombre: regex },
                { username: regex }
            ]
        }

        const [users, total] = await Promise.all([
            User.find(filter)
                .select('_id nombre username avatar_url bio fecha_creacion')
                .sort({ fecha_creacion: -1, _id: -1 })
                .skip(skip)
                .limit(safeLimit)
                .lean(),
            User.countDocuments(filter)
        ])

        return {
            users,
            pagination: {
                page: safePage,
                limit: safeLimit,
                total,
                has_more: skip + users.length < total
            }
        }
    }

    async getPublicProfileById(user_id){
        const result = await User.findOne({ _id: user_id, activo: true, email_verificado: true }).select('_id nombre username avatar_url bio fecha_creacion')
        return result
    }

    async getOwnProfileById(user_id, { includeInactive = false } = {}){
        const filter = includeInactive ? { _id: user_id } : { _id: user_id, activo: true }
        const result = await User.findOne(filter).select('_id nombre username username_last_changed_at email avatar_url bio fecha_creacion activo rol email_verificado legal_acceptance legal_status dm_privacy notification_preferences muted_users')
        return result
    }

    async getAuthStatusById(user_id){
        const result = await User.findById(user_id)
            .select('_id nombre username email avatar_url activo inactivation_reason email_verificado rol token_version legal_status legal_acceptance')
            .lean()
        return result
    }

    async getByUsername(username){
        return await User.findOne({ username: username }).select('_id username').lean()
    }

    async getActiveByUsernames(usernames) {
        if (!Array.isArray(usernames) || usernames.length === 0) return []
        return await User.find({
            username: { $in: usernames },
            activo: true,
            email_verificado: true
        })
            .select('_id nombre username avatar_url')
            .lean()
    }

    async searchPublicUsers(term = '', limit = 6, { exclude_user_ids = [] } = {}) {
        const safeLimit = Math.min(Math.max(Number(limit) || 6, 1), 10)
        const trimmed = typeof term === 'string' ? term.trim() : ''

        const query = { activo: true, email_verificado: true }
        if (Array.isArray(exclude_user_ids) && exclude_user_ids.length > 0) {
            query._id = { $nin: exclude_user_ids }
        }

        if (trimmed) {
            const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
            const regex = new RegExp(escaped, 'i')
            query.$or = [
                { username: regex },
                { nombre: regex }
            ]
        }

        return await User.find(query)
            .select('_id nombre username avatar_url')
            .limit(safeLimit)
            .lean()
    }

    async updateUsernameAtomically(user_id, new_username, cooldown_cutoff_date) {
        return await User.findOneAndUpdate(
            {
                _id: user_id,
                activo: true,
                $or: [
                    { username_last_changed_at: null },
                    { username_last_changed_at: { $lte: cooldown_cutoff_date } }
                ]
            },
            {
                username: new_username,
                username_last_changed_at: new Date()
            },
            { returnDocument: 'after' }
        ).select('_id nombre username username_last_changed_at email avatar_url bio fecha_creacion activo rol email_verificado legal_acceptance legal_status')
    }

    async getByCreationDate(min_date, max_date){
        const result = await User.find({
            fecha_creacion: {
                $gte: new Date(min_date), //Establece una fecha minima
                $lt: new Date(max_date) //Establece una fecha maxima
            }
        })
        return result
    }

    async getByName(name){
        return await User.find({
            nombre: name, 
            activo: true,
            email_verificado: true
        })
    }

    async getBySearchTerm(term){
        const trimmed = typeof term === 'string' ? term.trim().slice(0, 80) : ''
        if (!trimmed) return []
        const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        return await User.find({
            nombre: {
                $regex: escaped,
                $options: 'i'
            },
            activo: true,
            email_verificado: true
        })
        .select('_id nombre username avatar_url')
        .limit(5)
        .lean()
    }

    async getById (user_id){
        const result = await User.findById(user_id)
    
        return result
    }

    async getPublicById (user_id){
        const result = await User.findById(user_id).select('-password -password_reset_jti -token_version -notas_internas -bajo_observacion -muted_users -notification_preferences -inactivation_reason')

        return result
    }

    async softDeleteById(user_id){
        await User.findByIdAndUpdate(user_id, {activo: false})
    }

    async deleteById (user_id){
        await User.findByIdAndDelete(user_id)
    }
    
    async  getByEmail (email){
    
        //Te devuelve null (si no encuentra) o un objeto con el resultado
        const result = await User.findOne({email: email})
        return result
    } 

    async updateById(user_id, data) {
        const result = await User.findByIdAndUpdate(
            user_id,
            data,
            { returnDocument: 'after' }
        ).select('_id nombre username username_last_changed_at email avatar_url bio fecha_creacion activo rol email_verificado legal_acceptance legal_status dm_privacy notification_preferences muted_users')

        return result
    }

    /*
    Guarda el jti del mail de recuperacion mas reciente.
    Al sobrescribirlo deja invalidados todos los tokens anteriores.
    */
    async setPasswordResetJti(user_id, reset_jti) {
        const result = await User.findByIdAndUpdate(
            user_id,
            { password_reset_jti: reset_jti },
            { returnDocument: 'after' }
        )

        return result
    }

    /*
    Consumo ATOMICO del token: solo actualiza si el jti guardado en DB todavia
    coincide con el que trae el request.
    Si otro request ya lo uso (o llego una solicitud mas nueva) devuelve null,
    y el service responde 400 en lugar de aplicar el cambio igual.
    */
    async consumePasswordReset(user_id, reset_jti, password_hash) {
        const result = await User.findOneAndUpdate(
            { _id: user_id, password_reset_jti: reset_jti },
            {
                $set: { password: password_hash, password_reset_jti: null },
                $inc: { token_version: 1 }
            },
            { returnDocument: 'after' }
        )

        return result
    }

    async incrementTokenVersion(user_id) {
        return await User.findByIdAndUpdate(
            user_id,
            { $inc: { token_version: 1 } },
            { returnDocument: 'after' }
        ).select('_id token_version')
    }

    async updateRoleById(user_id, rol) {
        return await User.findByIdAndUpdate(
            user_id,
            { $set: { rol }, $inc: { token_version: 1 } },
            { returnDocument: 'after' }
        ).select('_id nombre username email rol activo token_version')
    }

    async deactivateById(user_id) {
        return await User.findByIdAndUpdate(
            user_id,
            { $set: { activo: false, inactivation_reason: 'admin_deactivation' }, $inc: { token_version: 1 } },
            { returnDocument: 'after' }
        ).select('_id nombre username email rol activo fecha_creacion')
    }

    async reactivateById(user_id) {
        return await User.findByIdAndUpdate(
            user_id,
            { $set: { activo: true, inactivation_reason: null } },
            { returnDocument: 'after' }
        ).select('_id nombre username email rol activo fecha_creacion')
    }

    async countActiveAdmins() {
        return await User.countDocuments({ rol: 'admin', activo: true })
    }

    async getUserStats() {
        const [active, deactivated] = await Promise.all([
            User.countDocuments({ activo: true }),
            User.countDocuments({ activo: false })
        ])
        return { active, deactivated, total: active + deactivated }
    }

    async getUsersForModeration({ q = '', rol = null, activo = null, page = 1, limit = 20 } = {}) {
        const parsedPage = Number.parseInt(page, 10)
        const safePage = Number.isFinite(parsedPage) && parsedPage >= 1 ? parsedPage : 1
        const parsedLimit = Number.parseInt(limit, 10)
        const safeLimit = Number.isFinite(parsedLimit) && parsedLimit >= 1 ? Math.min(parsedLimit, 50) : 20
        const skip = (safePage - 1) * safeLimit

        const filter = {}
        if (rol) filter.rol = rol
        if (activo === true || activo === false) filter.activo = activo
        const trimmed = typeof q === 'string' ? q.trim().slice(0, 80) : ''
        if (trimmed) {
            const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
            const regex = new RegExp(escaped, 'i')
            filter.$or = [{ nombre: regex }, { username: regex }, { email: regex }]
        }

        const [users, total] = await Promise.all([
            User.find(filter)
                .select('_id nombre username email avatar_url rol activo email_verificado fecha_creacion')
                .sort({ fecha_creacion: -1, _id: -1 })
                .skip(skip)
                .limit(safeLimit)
                .lean(),
            User.countDocuments(filter)
        ])

        return {
            users,
            pagination: {
                page: safePage,
                limit: safeLimit,
                total,
                has_more: skip + users.length < total
            }
        }
    }
    async verifyEmailById(user_id){
        const result = await User.findByIdAndUpdate(user_id, {email_verificado: true})
        return result
    }

    async findExpiredUnverifiedCandidates(cutoff_date, limit = 100) {
        const safeLimit = Math.min(Math.max(Number.parseInt(limit, 10) || 100, 1), 500)
        return await User.find({
            email_verificado: false,
            fecha_creacion: { $lt: cutoff_date }
        })
            .select('_id fecha_creacion email_verificado activo rol')
            .sort({ fecha_creacion: 1, _id: 1 })
            .limit(safeLimit)
            .lean()
    }

    async deleteUnverifiedByIdIfStillPending(user_id, cutoff_date) {
        return await User.findOneAndDelete({
            _id: user_id,
            email_verificado: false,
            fecha_creacion: { $lt: cutoff_date }
        })
            .select('_id')
            .lean()
    }

    async setActiveConversation(user_id, conversation_id, { session_id = null, stale_cutoff = null } = {}) {
        const now = new Date()
        const normalizedSessionId =
            typeof session_id === 'string' && session_id.trim()
                ? session_id.trim().slice(0, 64)
                : null

        if (normalizedSessionId) {
            const pullCondition = stale_cutoff
                ? { $or: [{ session_id: normalizedSessionId }, { updated_at: { $lt: stale_cutoff } }] }
                : { session_id: normalizedSessionId }

            await User.findByIdAndUpdate(user_id, {
                $pull: { active_conversation_sessions: pullCondition }
            })
            await User.findByIdAndUpdate(user_id, {
                $push: {
                    active_conversation_sessions: {
                        $each: [
                            {
                                session_id: normalizedSessionId,
                                conversation_id,
                                updated_at: now
                            }
                        ],
                        $slice: -10
                    }
                }
            })
            return
        }

        await User.findByIdAndUpdate(user_id, {
            active_conversation_id: conversation_id,
            active_conversation_at: now
        })
    }

    async clearActiveConversation(user_id, { session_id = null, conversation_id = null } = {}) {
        const normalizedSessionId =
            typeof session_id === 'string' && session_id.trim()
                ? session_id.trim().slice(0, 64)
                : null

        if (normalizedSessionId) {
            const pullFilter = { session_id: normalizedSessionId }
            if (conversation_id) {
                pullFilter.conversation_id = conversation_id
            }
            await User.findByIdAndUpdate(user_id, {
                $pull: { active_conversation_sessions: pullFilter }
            })
            return
        }

        await User.findByIdAndUpdate(user_id, {
            active_conversation_id: null,
            active_conversation_at: null
        })
    }

    async getActiveViewerIds(user_ids, conversation_id, cutoff_date) {
        if (!Array.isArray(user_ids) || user_ids.length === 0) return new Set()
        const docs = await User.find({
            _id: { $in: user_ids },
            $or: [
                {
                    active_conversation_sessions: {
                        $elemMatch: {
                            conversation_id,
                            updated_at: { $gte: cutoff_date }
                        }
                    }
                },
                {
                    active_conversation_id: conversation_id,
                    active_conversation_at: { $gte: cutoff_date }
                }
            ]
        })
            .select('_id')
            .lean()
        return new Set(docs.map((d) => String(d._id)))
    }
}

//El UserRepostory es un sigleton, solo tiene una instancia
const user_repository = new UserRepository()

export default user_repository