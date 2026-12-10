import mongoose from 'mongoose'
import { USER_COLLECTION_NAME } from './user.model.js'

export const MODERATION_ACTIONS = [
    'resolve_report',
    'hide_post',
    'hide_comment',
    'deactivate_user',
    'reactivate_user',
    'revoke_sessions',
    'update_role'
]

const moderationLogSchema = new mongoose.Schema({
    fk_id_actor: {
        type: mongoose.Schema.Types.ObjectId,
        ref: USER_COLLECTION_NAME,
        required: true
    },
    actor_rol: {
        type: String,
        enum: ['moderator', 'admin'],
        required: true
    },
    accion: {
        type: String,
        enum: MODERATION_ACTIONS,
        required: true
    },
    tipo_objetivo: {
        type: String,
        enum: ['user', 'post', 'comment', 'community', 'message', 'report'],
        required: true
    },
    objetivo_id: {
        type: mongoose.Schema.Types.ObjectId,
        required: true
    },
    motivo: {
        type: String,
        trim: true,
        maxlength: 1000,
        default: ''
    },
    resultado: {
        type: String,
        trim: true,
        maxlength: 200,
        default: 'ok'
    },
    detalles: {
        type: mongoose.Schema.Types.Mixed,
        default: {}
    },
    fecha_creacion: {
        type: Date,
        default: Date.now
    }
})

moderationLogSchema.index({ fecha_creacion: -1, _id: -1 })
moderationLogSchema.index({ fk_id_actor: 1, fecha_creacion: -1 })
moderationLogSchema.index({ tipo_objetivo: 1, objetivo_id: 1 })

export const MODERATION_LOG_COLLECTION_NAME = 'HistorialModeracion'
const ModerationLog = mongoose.model(MODERATION_LOG_COLLECTION_NAME, moderationLogSchema)

export default ModerationLog
