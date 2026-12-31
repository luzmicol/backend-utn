import mongoose from "mongoose"
import { USER_COLLECTION_NAME } from "./user.model.js"
import { COMMUNITY_COLLECTION_NAME } from "./community.model.js"

const postSchema = new mongoose.Schema(
    {
        contenido: {
            type: String,
            required: false,
            default: "",
            maxlength: 2000,
            trim: true
        },
        imagen_url: {
            type: String,
            default: ""
        },
        imagen_width: {
            type: Number,
            default: null
        },
        imagen_height: {
            type: Number,
            default: null
        },
        imagenes: {
            type: [
                {
                    url: { type: String, required: true },
                    width: { type: Number, default: null },
                    height: { type: Number, default: null },
                    type: { type: String, enum: ['image', 'gif'], default: 'image' }
                }
            ],
            default: []
        },
        media: {
            type: [
                {
                    type: {
                        type: String,
                        enum: ['image', 'gif', 'video'],
                        required: true
                    },
                    mime_type: { type: String, default: '' },
                    url: { type: String, required: true },
                    poster_url: { type: String, default: '' },
                    playback_hls_url: { type: String, default: '' },
                    width: { type: Number, default: null },
                    height: { type: Number, default: null },
                    aspect_ratio: { type: Number, default: null },
                    duration: { type: Number, default: null },
                    size_bytes: { type: Number, default: null },
                    status: {
                        type: String,
                        enum: ['ready', 'processing', 'failed'],
                        default: 'ready'
                    },
                    order: { type: Number, default: 0 },
                    provider: {
                        type: String,
                        enum: ['vercel_blob', 'cloudinary'],
                        default: 'vercel_blob'
                    },
                    provider_asset_id: { type: String, default: '' },
                    upload_id: { type: String, default: '' }
                }
            ],
            default: []
        },
        fk_id_usuario: {
            type: mongoose.Schema.Types.ObjectId,
            required: true,
            ref: USER_COLLECTION_NAME
        },
        fk_id_comunidad: {
            type: mongoose.Schema.Types.ObjectId,
            required: false,
            default: null,
            ref: COMMUNITY_COLLECTION_NAME
        },
        menciones: {
            type: [
                {
                    fk_id_usuario: {
                        type: mongoose.Schema.Types.ObjectId,
                        required: true,
                        ref: USER_COLLECTION_NAME
                    },
                    username_al_mencionar: {
                        type: String,
                        required: true,
                        lowercase: true,
                        trim: true
                    }
                }
            ],
            default: []
        },
        activo: {
            type: Boolean,
            default: true
        },
        editado: {
            type: Boolean,
            default: false
        },
        fecha_edicion: {
            type: Date,
            default: null
        },
        moderacion: {
            sensible: { type: Boolean, default: false },
            comentarios_bloqueados: { type: Boolean, default: false },
            visibilidad_limitada: { type: Boolean, default: false },
            motivo_moderacion: { type: String, default: '' },
            fk_id_moderador: { type: mongoose.Schema.Types.ObjectId, ref: USER_COLLECTION_NAME, default: null },
            fecha_moderacion: { type: Date, default: null }
        },
        fecha_creacion: {
            type: Date,
            default: Date.now
        }
    }
)

postSchema.index({ activo: 1, fecha_creacion: -1, _id: -1 })
postSchema.index({ activo: 1, fk_id_usuario: 1, fecha_creacion: -1, _id: -1 })
postSchema.index({ activo: 1, fk_id_comunidad: 1, fecha_creacion: -1, _id: -1 })

export const POST_COLLECTION_NAME = 'Publicacion'
const Post = mongoose.model(POST_COLLECTION_NAME, postSchema)

export default Post
