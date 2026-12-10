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
