import mongoose from 'mongoose'
import { USER_COLLECTION_NAME } from './user.model.js'

export const REPORT_RESOURCE_TYPES = ['user', 'post', 'comment', 'community', 'message']
export const REPORT_REASONS = ['spam', 'harassment', 'hate_speech', 'violence', 'misinformation', 'nsfw', 'other']
export const REPORT_STATUSES = ['pending', 'reviewing', 'resolved', 'dismissed']

const reportSchema = new mongoose.Schema({
    fk_id_denunciante: {
        type: mongoose.Schema.Types.ObjectId,
        ref: USER_COLLECTION_NAME,
        required: true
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
    fecha_resolucion: {
        type: Date,
        default: null
    }
})

reportSchema.index({ estado: 1, fecha_creacion: -1, _id: -1 })
reportSchema.index({ tipo_recurso: 1, recurso_id: 1 })
reportSchema.index(
    { fk_id_denunciante: 1, tipo_recurso: 1, recurso_id: 1 },
    {
        unique: true,
        partialFilterExpression: { estado: { $in: ['pending', 'reviewing'] } }
    }
)

export const REPORT_COLLECTION_NAME = 'Denuncia'
const Report = mongoose.model(REPORT_COLLECTION_NAME, reportSchema)

export default Report
