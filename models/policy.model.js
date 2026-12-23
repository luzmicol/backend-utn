import mongoose from 'mongoose'
import { USER_COLLECTION_NAME } from './user.model.js'

const policySchema = new mongoose.Schema({
    slug: {
        type: String,
        required: true,
        unique: true,
        trim: true,
        lowercase: true
    },
    titulo: {
        type: String,
        required: true,
        trim: true,
        maxlength: 150
    },
    categoria_denuncia: {
        type: String,
        trim: true,
        default: 'other'
    },
    resumen: {
        type: String,
        trim: true,
        maxlength: 400,
        default: ''
    },
    contenido: {
        type: String,
        required: true,
        trim: true,
        maxlength: 10000
    },
    sanciones_aplicables: {
        type: [String],
        default: []
    },
    version: {
        type: Number,
        default: 1
    },
    fk_id_editor: {
        type: mongoose.Schema.Types.ObjectId,
        ref: USER_COLLECTION_NAME,
        default: null
    },
    historial_versiones: {
        type: [{
            version: { type: Number, required: true },
            titulo: { type: String, required: true },
            contenido: { type: String, required: true },
            sanciones_aplicables: { type: [String], default: [] },
            fk_id_editor: { type: mongoose.Schema.Types.ObjectId, ref: USER_COLLECTION_NAME, default: null },
            motivo_cambio: { type: String, default: '' },
            fecha: { type: Date, default: Date.now }
        }],
        default: []
    },
    fecha_actualizacion: {
        type: Date,
        default: Date.now
    }
})

export const POLICY_COLLECTION_NAME = 'Politica'
const Policy = mongoose.model(POLICY_COLLECTION_NAME, policySchema)

export default Policy
