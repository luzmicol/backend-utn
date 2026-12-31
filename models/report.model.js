import mongoose from 'mongoose'
import { USER_COLLECTION_NAME } from './user.model.js'

export const REPORT_RESOURCE_TYPES = ['user', 'post', 'comment', 'community', 'message', 'conversation']
export const REPORT_REASONS = [
    'spam',
    'harassment',
    'bullying',
    'discrimination',
    'hate_speech',
    'impersonation',
    'threats',
    'nsfw',
    'violence',
    'scam',
    'misleading_ads',
    'doxxing',
    'illegal_content',
    'fake_account',
    'misinformation',
    'other'
]
export const REPORT_STATUSES = [
    'new',
    'pending',
    'reviewing',
    'assigned',
    'escalated',
    'resolved',
    'dismissed',
    'archived'
]
export const REPORT_SEVERITIES = ['low', 'medium', 'high', 'critical']

export const VALID_REPORT_TRANSITIONS = {
    new: ['pending', 'reviewing', 'assigned', 'escalated', 'resolved', 'dismissed'],
    pending: ['reviewing', 'assigned', 'escalated', 'resolved', 'dismissed'],
    assigned: ['reviewing', 'escalated', 'resolved', 'dismissed', 'pending'],
    reviewing: ['assigned', 'escalated', 'resolved', 'dismissed'],
    escalated: ['reviewing', 'assigned', 'resolved', 'dismissed'],
    resolved: ['archived', 'reviewing'],
    dismissed: ['archived', 'reviewing'],
    archived: ['reviewing']
}

const reportSchema = new mongoose.Schema({
    fk_id_denunciante: {
        type: mongoose.Schema.Types.ObjectId,
        ref: USER_COLLECTION_NAME,
        required: true
    },
    fk_id_usuario_denunciado: {
        type: mongoose.Schema.Types.ObjectId,
        ref: USER_COLLECTION_NAME,
        default: null
    },
    tipo_recurso: {
        type: String,
        enum: REPORT_RESOURCE_TYPES,
        required: true
    },
    recurso_id: {
        type: mongoose.Schema.Types.ObjectId,
        required: true
    },
    motivo: {
        type: String,
        enum: REPORT_REASONS,
        required: true
    },
    gravedad: {
        type: String,
        enum: REPORT_SEVERITIES,
        default: 'medium'
    },
    prioridad: {
        type: Number,
        min: 1,
        max: 5,
        default: 3
    },
    descripcion: {
        type: String,
        trim: true,
        maxlength: 1000,
        default: ''
    },
    estado: {
        type: String,
        enum: REPORT_STATUSES,
        default: 'pending'
    },
    fk_id_moderador: {
        type: mongoose.Schema.Types.ObjectId,
        ref: USER_COLLECTION_NAME,
        default: null
    },
    fk_id_asignado: {
        type: mongoose.Schema.Types.ObjectId,
        ref: USER_COLLECTION_NAME,
        default: null
    },
    fk_id_caso_principal: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Denuncia',
        default: null
    },
    casos_relacionados: {
        type: [{
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Denuncia'
        }],
        default: []
    },
    notas_internas: {
        type: [{
            fk_id_autor: { type: mongoose.Schema.Types.ObjectId, ref: USER_COLLECTION_NAME, required: true },
            contenido: { type: String, required: true, trim: true, maxlength: 1000 },
            fecha: { type: Date, default: Date.now }
        }],
        default: []
    },
    evidencias: {
        type: [{
            tipo: { type: String, trim: true, maxlength: 50, default: 'snapshot' },
            descripcion: { type: String, trim: true, maxlength: 500, default: '' },
            url: { type: String, trim: true, maxlength: 500, default: '' },
            fk_id_autor: { type: mongoose.Schema.Types.ObjectId, ref: USER_COLLECTION_NAME, default: null },
            fecha: { type: Date, default: Date.now }
        }],
        default: []
    },
    historial_cambios: {
        type: [{
            campo: { type: String, required: true },
            valor_anterior: { type: String, default: '' },
            valor_nuevo: { type: String, default: '' },
            fk_id_actor: { type: mongoose.Schema.Types.ObjectId, ref: USER_COLLECTION_NAME, default: null },
            nota: { type: String, default: '' },
            fecha: { type: Date, default: Date.now }
        }],
        default: []
    },
    nota_resolucion: {
        type: String,
        trim: true,
        maxlength: 1000,
        default: ''
    },
    fecha_creacion: {
        type: Date,
        default: Date.now
    },
    fecha_primera_revision: {
        type: Date,
        default: null
    },
    fecha_resolucion: {
        type: Date,
        default: null
    }
})

reportSchema.index({ estado: 1, prioridad: -1, fecha_creacion: -1, _id: -1 })
reportSchema.index({ tipo_recurso: 1, recurso_id: 1 })
reportSchema.index({ fk_id_usuario_denunciado: 1, fecha_creacion: -1 })
reportSchema.index({ fk_id_asignado: 1, estado: 1 })
reportSchema.index({ gravedad: 1, estado: 1, fecha_creacion: -1 })
reportSchema.index(
    { fk_id_denunciante: 1, tipo_recurso: 1, recurso_id: 1 },
    {
        unique: true,
        partialFilterExpression: { estado: { $in: ['new', 'pending', 'reviewing', 'assigned', 'escalated'] } }
    }
)

export const REPORT_COLLECTION_NAME = 'Denuncia'
const Report = mongoose.model(REPORT_COLLECTION_NAME, reportSchema)

export default Report
