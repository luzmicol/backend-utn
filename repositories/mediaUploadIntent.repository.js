import MediaUploadIntent from '../models/mediaUploadIntent.model.js'

class MediaUploadIntentRepository {
    async create(data) {
        return await MediaUploadIntent.create(data)
    }

    async findByUploadId(upload_id) {
        return await MediaUploadIntent.findOne({ upload_id })
    }

    async findByUploadIds(upload_ids) {
        if (!Array.isArray(upload_ids) || upload_ids.length === 0) return []
        return await MediaUploadIntent.find({ upload_id: { $in: upload_ids } })
    }

    async countRecentVideoIntentsByUser(user_id, sinceDate) {
        const now = new Date()
        return await MediaUploadIntent.countDocuments({
            fk_id_usuario: user_id,
            media_type: 'video',
            fecha_creacion: { $gte: sinceDate },
            $or: [
                { estado: { $in: ['uploaded', 'processing', 'ready', 'attached'] } },
                { estado: 'authorized', expires_at: { $gt: now } }
            ]
        })
    }

    async findExpiredAuthorizedVideoIntents(limit = 50) {
        return await MediaUploadIntent.find({
            media_type: 'video',
            estado: 'authorized',
            fk_id_publicacion: null,
            expires_at: { $lte: new Date() }
        })
            .limit(limit)
            .lean()
    }

    async claimExpiredIntentAtomically(upload_id) {
        return await MediaUploadIntent.findOneAndUpdate(
            {
                upload_id,
                estado: 'authorized',
                fk_id_publicacion: null,
                expires_at: { $lte: new Date() }
            },
            { $set: { estado: 'expired', budget_released: true } },
            { returnDocument: 'after' }
        )
    }

    async claimBudgetReleaseAtomically(upload_id) {
        return await MediaUploadIntent.findOneAndUpdate(
            { upload_id, budget_released: false },
            { $set: { budget_released: true } },
            { returnDocument: 'after' }
        )
    }

    async updateByUploadId(upload_id, update) {
        return await MediaUploadIntent.findOneAndUpdate(
            { upload_id },
            { $set: update },
            { returnDocument: 'after' }
        )
    }

    async markAttachedToPost(upload_ids, post_id) {
        if (!Array.isArray(upload_ids) || upload_ids.length === 0) return
        return await MediaUploadIntent.updateMany(
            { upload_id: { $in: upload_ids } },
            { $set: { estado: 'attached', fk_id_publicacion: post_id } }
        )
    }
}

const media_upload_intent_repository = new MediaUploadIntentRepository()
export default media_upload_intent_repository
