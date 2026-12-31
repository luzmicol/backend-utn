import mongoose from "mongoose"
import { USER_COLLECTION_NAME } from "./user.model.js"
import { POST_COLLECTION_NAME } from "./post.model.js"
import { COMMENT_COLLECTION_NAME } from "./comment.model.js"
import { CONVERSATION_COLLECTION_NAME } from "./conversation.model.js"
import { MESSAGE_COLLECTION_NAME } from "./message.model.js"

export const NOTIFICATION_TYPES = [
    'follow',
    'like',
    'comment',
    'repost',
    'mention',
    'message',
    'moderation_report_new',
    'moderation_report_reviewing',
    'moderation_report_resolved',
    'moderation_report_dismissed',
    'moderation_action'
]

const notificationSchema = new mongoose.Schema(
    {
        fk_id_destinatario: {
            type: mongoose.Schema.Types.ObjectId,
            required: true,
            ref: USER_COLLECTION_NAME
        },
        fk_id_emisor: {
            type: mongoose.Schema.Types.ObjectId,
            required: true,
            ref: USER_COLLECTION_NAME
        },
        tipo: {
            type: String,
            enum: NOTIFICATION_TYPES,
            required: true
        },
        fk_id_publicacion: {
            type: mongoose.Schema.Types.ObjectId,
            default: null,
            ref: POST_COLLECTION_NAME
        },
        fk_id_comentario: {
            type: mongoose.Schema.Types.ObjectId,
            default: null,
            ref: COMMENT_COLLECTION_NAME
        },
        fk_id_conversacion: {
            type: mongoose.Schema.Types.ObjectId,
            default: null,
            ref: CONVERSATION_COLLECTION_NAME
        },
        fk_id_mensaje: {
            type: mongoose.Schema.Types.ObjectId,
            default: null,
            ref: MESSAGE_COLLECTION_NAME
        },
        fk_id_reporte: {
            type: mongoose.Schema.Types.ObjectId,
            default: null
        },
        titulo: {
            type: String,
            default: '',
            maxlength: 160
        },
        mensaje: {
            type: String,
            default: '',
            maxlength: 500
        },
        url_destino: {
            type: String,
            default: '',
            maxlength: 300
        },
        leida: {
            type: Boolean,
            default: false
        },
        fecha_creacion: {
            type: Date,
            default: Date.now
        }
    }
)

notificationSchema.index({ fk_id_destinatario: 1, fecha_creacion: -1 })
notificationSchema.index({ fk_id_destinatario: 1, leida: 1 })
notificationSchema.index({ fk_id_destinatario: 1, tipo: 1, fk_id_conversacion: 1, leida: 1 })
notificationSchema.index({ fk_id_publicacion: 1 })
notificationSchema.index({ fk_id_mensaje: 1 }, { sparse: true })
notificationSchema.index({ fk_id_comentario: 1 }, { sparse: true })

export const NOTIFICATION_COLLECTION_NAME = 'Notificacion'
const Notification = mongoose.model(NOTIFICATION_COLLECTION_NAME, notificationSchema)

export default Notification
