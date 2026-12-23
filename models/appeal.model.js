import mongoose from 'mongoose'
import { USER_COLLECTION_NAME } from './user.model.js'
import { SANCTION_COLLECTION_NAME } from './sanction.model.js'
import { REPORT_COLLECTION_NAME } from './report.model.js'

export const APPEAL_STATUSES = ['pending', 'reviewing', 'approved', 'rejected', 'closed']
export const APPEAL_DECISIONS = [null, 'revoke', 'reduce', 'modify_duration', 'uphold']

const appealSchema = new mongoose.Schema({
    fk_id_usuario: {
        type: mongoose.Schema.Types.ObjectId,
        ref: USER_COLLECTION_NAME,
        required: true
    },
    fk_id_sancion: {
        type: mongoose.Schema.Types.ObjectId,
        ref: SANCTION_COLLECTION_NAME,
        required: true
    },
    fk_id_caso: {
        type: mongoose.Schema.Types.ObjectId,
        ref: REPORT_COLLECTION_NAME,
        default: null
    },
    motivo: {
        type: String,
        required: true,
        trim: true,
        maxlength: 2000
    },
    informacion_adicional: {
        type: String,
        trim: true,
        maxlength: 2000,
        default: ''
    },
    estado: {
        type: String,
        enum: APPEAL_STATUSES,
        default: 'pending'
    },
    fk_id_revisor: {
        type: mongoose.Schema.Types.ObjectId,
        ref: USER_COLLECTION_NAME,
        default: null
    },
    decision: {
        type: String,
        enum: APPEAL_DECISIONS,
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
    },
    historial_cambios: {
        type: [{
            estado: { type: String, required: true },
            actor_id: { type: mongoose.Schema.Types.ObjectId, ref: USER_COLLECTION_NAME, default: null },
            nota: { type: String, default: '' },
            fecha: { type: Date, default: Date.now }
        }],
        default: []
    }
})

appealSchema.index({ estado: 1, fecha_creacion: -1 })
appealSchema.index({ fk_id_usuario: 1, fecha_creacion: -1 })
appealSchema.index(
    { fk_id_sancion: 1 },
    {
        unique: true,
        partialFilterExpression: { estado: { $in: ['pending', 'reviewing'] } }
    }
)

export const APPEAL_COLLECTION_NAME = 'Apelacion'
const Appeal = mongoose.model(APPEAL_COLLECTION_NAME, appealSchema)

export default Appeal
