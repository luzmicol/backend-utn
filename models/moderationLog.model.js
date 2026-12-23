import crypto from 'crypto'
import mongoose from 'mongoose'
import { USER_COLLECTION_NAME } from './user.model.js'
import { REPORT_COLLECTION_NAME } from './report.model.js'

export const MODERATION_ACTIONS = [
    'resolve_report',
    'assign_report',
    'escalate_report',
    'merge_reports',
    'add_report_note',
    'add_user_note',
    'hide_post',
    'restore_post',
    'mark_post_sensitive',
    'lock_post_comments',
    'hide_comment',
    'restore_comment',
    'suspend_community',
    'restore_community',
    'delete_community',
    'update_community_role',
    'deactivate_user',
    'reactivate_user',
    'revoke_sessions',
    'update_role',
    'issue_sanction',
    'revoke_sanction',
    'resolve_appeal',
    'inspect_private_message',
    'update_policy',
    'update_suspicious_event',
    'resolve_alert',
    'export_analytics',
    'failed_action'
]

const moderationLogSchema = new mongoose.Schema({
    fk_id_actor: {
        type: mongoose.Schema.Types.ObjectId,
        ref: USER_COLLECTION_NAME,
        required: true
    },
    actor_rol: {
        type: String,
        enum: ['community_moderator', 'analyst', 'junior_moderator', 'moderator', 'admin', 'superadmin'],
        required: true
    },
    accion: {
        type: String,
        enum: MODERATION_ACTIONS,
        required: true
    },
    tipo_objetivo: {
        type: String,
        enum: ['user', 'post', 'comment', 'community', 'message', 'report', 'sanction', 'appeal', 'policy', 'alert', 'suspicious_event', 'system'],
        required: true
    },
    objetivo_id: {
        type: mongoose.Schema.Types.ObjectId,
        required: true
    },
    fk_id_caso: {
        type: mongoose.Schema.Types.ObjectId,
        ref: REPORT_COLLECTION_NAME,
        default: null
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
    exito: {
        type: Boolean,
        default: true
    },
    estado_anterior: {
        type: mongoose.Schema.Types.Mixed,
        default: null
    },
    estado_posterior: {
        type: mongoose.Schema.Types.Mixed,
        default: null
    },
    detalles: {
        type: mongoose.Schema.Types.Mixed,
        default: {}
    },
    integridad_hash: {
        type: String,
        default: ''
    },
    fecha_creacion: {
        type: Date,
        default: Date.now
    }
})

moderationLogSchema.pre('save', function computeIntegrityHash() {
    if (!this.integridad_hash) {
        const payload = JSON.stringify({
            actor: String(this.fk_id_actor),
            rol: this.actor_rol,
            accion: this.accion,
            tipo: this.tipo_objetivo,
            objetivo: String(this.objetivo_id),
            motivo: this.motivo || '',
            resultado: this.resultado,
            estado_anterior: this.estado_anterior ?? null,
            estado_posterior: this.estado_posterior ?? null,
            fecha: this.fecha_creacion ? new Date(this.fecha_creacion).toISOString() : ''
        })
        this.integridad_hash = crypto.createHash('sha256').update(payload).digest('hex')
    }
})

// Proteccion a nivel aplicacion contra mutacion o borrado de registros de auditoria
function blockAuditMutation() {
    throw new Error('Los registros de auditoria de Trust & Safety son inmutables y no pueden modificarse ni eliminarse')
}

moderationLogSchema.pre('updateOne', blockAuditMutation)
moderationLogSchema.pre('updateMany', blockAuditMutation)
moderationLogSchema.pre('findOneAndUpdate', blockAuditMutation)
moderationLogSchema.pre('replaceOne', blockAuditMutation)
moderationLogSchema.pre('deleteOne', blockAuditMutation)
moderationLogSchema.pre('deleteMany', blockAuditMutation)
moderationLogSchema.pre('findOneAndDelete', blockAuditMutation)

moderationLogSchema.index({ fecha_creacion: -1, _id: -1 })
moderationLogSchema.index({ fk_id_actor: 1, fecha_creacion: -1 })
moderationLogSchema.index({ tipo_objetivo: 1, objetivo_id: 1 })
moderationLogSchema.index({ fk_id_caso: 1, fecha_creacion: -1 })

export const MODERATION_LOG_COLLECTION_NAME = 'HistorialModeracion'
const ModerationLog = mongoose.model(MODERATION_LOG_COLLECTION_NAME, moderationLogSchema)

export default ModerationLog
