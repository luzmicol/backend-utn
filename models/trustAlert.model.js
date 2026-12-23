import mongoose from 'mongoose'
import { USER_COLLECTION_NAME } from './user.model.js'

export const TRUST_ALERT_TYPES = [
    'critical_report',
    'case_assigned',
    'appeal_received',
    'repeat_offender',
    'report_spike',
    'content_pending',
    'sanction_expiring',
    'stale_case',
    'suspicious_community',
    'suspicious_activity'
]

export const TRUST_ALERT_PRIORITIES = ['low', 'medium', 'high', 'critical']
export const TRUST_ALERT_STATUSES = ['open', 'acknowledged', 'resolved', 'dismissed']

const trustAlertSchema = new mongoose.Schema({
    tipo: {
        type: String,
        enum: TRUST_ALERT_TYPES,
        required: true
    },
    prioridad: {
        type: String,
        enum: TRUST_ALERT_PRIORITIES,
        default: 'medium'
    },
    estado: {
        type: String,
        enum: TRUST_ALERT_STATUSES,
        default: 'open'
    },
    titulo: {
        type: String,
        required: true,
        trim: true,
        maxlength: 200
    },
    descripcion: {
        type: String,
        trim: true,
        maxlength: 1000,
        default: ''
    },
    fk_id_destinatario: {
        type: mongoose.Schema.Types.ObjectId,
        ref: USER_COLLECTION_NAME,
        default: null
    },
    recurso_tipo: {
        type: String,
        enum: ['user', 'post', 'comment', 'community', 'message', 'report', 'sanction', 'appeal', 'system'],
        default: 'system'
    },
    recurso_id: {
        type: mongoose.Schema.Types.ObjectId,
        default: null
    },
    clave_deduplicacion: {
        type: String,
        trim: true,
        default: null
    },
    leida_por: {
        type: [{
            type: mongoose.Schema.Types.ObjectId,
            ref: USER_COLLECTION_NAME
        }],
        default: []
    },
    resuelta_por: {
        type: mongoose.Schema.Types.ObjectId,
        ref: USER_COLLECTION_NAME,
        default: null
    },
    fecha_creacion: {
        type: Date,
        default: Date.now
    },
    fecha_resolucion: {
        type: Date,
        default: null
    }
})

trustAlertSchema.index({ estado: 1, prioridad: 1, fecha_creacion: -1 })
trustAlertSchema.index({ fk_id_destinatario: 1, estado: 1, fecha_creacion: -1 })
trustAlertSchema.index(
    { clave_deduplicacion: 1 },
    {
        unique: true,
        sparse: true,
        partialFilterExpression: { estado: { $in: ['open', 'acknowledged'] }, clave_deduplicacion: { $type: 'string' } }
    }
)

export const TRUST_ALERT_COLLECTION_NAME = 'AlertaSeguridad'
const TrustAlert = mongoose.model(TRUST_ALERT_COLLECTION_NAME, trustAlertSchema)

export default TrustAlert
