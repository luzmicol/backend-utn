import mongoose from 'mongoose'
import { USER_COLLECTION_NAME } from './user.model.js'
import { REPORT_COLLECTION_NAME } from './report.model.js'

export const SANCTION_TYPES = [
    'warning',
    'restriction',
    'partial_suspension',
    'temp_suspension',
    'perm_suspension'
]

export const SANCTION_RESTRICTIONS = [
    'no_post',
    'no_comment',
    'no_message',
    'no_create_community',
    'no_invite',
    'no_follow',
    'no_react',
    'no_upload_media'
]

export const SANCTION_STATUSES = ['active', 'expired', 'revoked', 'appealed']

const sanctionSchema = new mongoose.Schema({
    fk_id_usuario: {
        type: mongoose.Schema.Types.ObjectId,
        ref: USER_COLLECTION_NAME,
        required: true
    },
    tipo: {
        type: String,
        enum: SANCTION_TYPES,
        required: true
    },
    restricciones: {
        type: [{
            type: String,
            enum: SANCTION_RESTRICTIONS
        }],
        default: []
    },
    motivo: {
        type: String,
        required: true,
        trim: true,
        maxlength: 1000
    },
    regla_infringida: {
        type: String,
        trim: true,
        maxlength: 200,
        default: ''
    },
    evidencias: {
        type: [{
            tipo: { type: String, trim: true, maxlength: 50, default: 'note' },
            descripcion: { type: String, trim: true, maxlength: 500, default: '' },
            referencia_id: { type: String, trim: true, maxlength: 100, default: '' }
        }],
        default: []
    },
    fk_id_caso: {
        type: mongoose.Schema.Types.ObjectId,
        ref: REPORT_COLLECTION_NAME,
        default: null
    },
    fk_id_moderador: {
        type: mongoose.Schema.Types.ObjectId,
        ref: USER_COLLECTION_NAME,
        required: true
    },
    fecha_aplicacion: {
        type: Date,
        default: Date.now
    },
    fecha_vencimiento: {
        type: Date,
        default: null
    },
    estado: {
        type: String,
        enum: SANCTION_STATUSES,
        default: 'active'
    },
    apelable: {
        type: Boolean,
        default: true
    },
    revocada_por: {
        type: mongoose.Schema.Types.ObjectId,
        ref: USER_COLLECTION_NAME,
        default: null
    },
    motivo_revocacion: {
        type: String,
        trim: true,
        maxlength: 1000,
        default: ''
    },
    fecha_revocacion: {
        type: Date,
        default: null
    },
    historial_cambios: {
        type: [{
            accion: { type: String, required: true },
            actor_id: { type: mongoose.Schema.Types.ObjectId, ref: USER_COLLECTION_NAME, default: null },
            nota: { type: String, default: '' },
            fecha: { type: Date, default: Date.now }
        }],
        default: []
    }
})

sanctionSchema.index({ fk_id_usuario: 1, estado: 1, fecha_vencimiento: 1 })
sanctionSchema.index({ estado: 1, fecha_vencimiento: 1 })
sanctionSchema.index({ fk_id_caso: 1 })
sanctionSchema.index({ fecha_aplicacion: -1, _id: -1 })

export const SANCTION_COLLECTION_NAME = 'Sancion'
const Sanction = mongoose.model(SANCTION_COLLECTION_NAME, sanctionSchema)

export default Sanction
