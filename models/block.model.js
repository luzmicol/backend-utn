import mongoose from 'mongoose'
import { USER_COLLECTION_NAME } from './user.model.js'

const blockSchema = new mongoose.Schema({
    fk_id_bloqueador: {
        type: mongoose.Schema.Types.ObjectId,
        ref: USER_COLLECTION_NAME,
        required: true
    },
    fk_id_bloqueado: {
        type: mongoose.Schema.Types.ObjectId,
        ref: USER_COLLECTION_NAME,
        required: true
    },
    motivo: {
        type: String,
        trim: true,
        maxlength: 300,
        default: ''
    },
    fecha_creacion: {
        type: Date,
        default: Date.now
    }
})

blockSchema.index({ fk_id_bloqueador: 1, fk_id_bloqueado: 1 }, { unique: true })
blockSchema.index({ fk_id_bloqueado: 1 })

export const BLOCK_COLLECTION_NAME = 'Bloqueo'
const Block = mongoose.model(BLOCK_COLLECTION_NAME, blockSchema)

export default Block
