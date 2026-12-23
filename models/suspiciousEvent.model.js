import mongoose from 'mongoose'
import { USER_COLLECTION_NAME } from './user.model.js'

export const SUSPICIOUS_PATTERNS = [
    'rapid_posting',
    'repeated_comments',
    'mass_messaging',
    'mass_following',
    'repetitive_communities',
    'suspicious_links',
    'duplicate_content',
    'automated_behavior',
    'repeated_registrations',
    'sanction_evasion'
]

export const SUSPICIOUS_STATUSES = ['open', 'reviewing', 'confirmed', 'dismissed']

const suspiciousEventSchema = new mongoose.Schema({
    fk_id_usuario: {
        type: mongoose.Schema.Types.ObjectId,
        ref: USER_COLLECTION_NAME,
        default: null
    },
    tipo_patron: {
        type: String,
        enum: SUSPICIOUS_PATTERNS,
        required: true
    },
    severidad: {
        type: String,
        enum: ['low', 'medium', 'high', 'critical'],
        default: 'medium'
    },
    estado: {
        type: String,
        enum: SUSPICIOUS_STATUSES,
        default: 'open'
    },
    accion_preventiva: {
        type: String,
        enum: ['alert_only', 'rate_limited', 'queued_for_review', 'watchlist'],
        default: 'alert_only'
    },
    descripcion: {
        type: String,
        trim: true,
        maxlength: 1000,
        default: ''
    },
    detalles: {
        type: mongoose.Schema.Types.Mixed,
        default: {}
    },
    revisado_por: {
        type: mongoose.Schema.Types.ObjectId,
        ref: USER_COLLECTION_NAME,
        default: null
    },
    fecha_creacion: {
        type: Date,
        default: Date.now
    }
})

suspiciousEventSchema.index({ estado: 1, severidad: 1, fecha_creacion: -1 })
suspiciousEventSchema.index({ fk_id_usuario: 1, fecha_creacion: -1 })
suspiciousEventSchema.index({ tipo_patron: 1, fecha_creacion: -1 })

export const SUSPICIOUS_EVENT_COLLECTION_NAME = 'EventoSospechoso'
const SuspiciousEvent = mongoose.model(SUSPICIOUS_EVENT_COLLECTION_NAME, suspiciousEventSchema)

export default SuspiciousEvent
