import mongoose from 'mongoose'
import { USER_COLLECTION_NAME } from './user.model.js'
import { POST_COLLECTION_NAME } from './post.model.js'

export const MEDIA_TYPES = ['image', 'gif', 'video']
export const MEDIA_PROVIDERS = ['vercel_blob', 'cloudinary']
export const UPLOAD_INTENT_STATUSES = [
    'authorized',
    'uploaded',
    'processing',
    'ready',
    'attached',
    'failed',
    'expired'
]

const mediaUploadIntentSchema = new mongoose.Schema({
    upload_id: {
        type: String,
        required: true,
        unique: true,
        trim: true
    },
    fk_id_usuario: {
        type: mongoose.Schema.Types.ObjectId,
        ref: USER_COLLECTION_NAME,
        required: true
    },
    provider: {
        type: String,
        enum: MEDIA_PROVIDERS,
        required: true
    },
    media_type: {
        type: String,
        enum: MEDIA_TYPES,
        required: true
    },
    mime_type: {
        type: String,
        required: true,
        trim: true
    },
    max_size_bytes: {
        type: Number,
        required: true
    },
    declared_size_bytes: {
        type: Number,
        required: true
    },
    estado: {
        type: String,
        enum: UPLOAD_INTENT_STATUSES,
        default: 'authorized'
    },
    provider_asset_id: {
        type: String,
        default: ''
    },
    url: {
        type: String,
        default: ''
    },
    poster_url: {
        type: String,
        default: ''
    },
    playback_hls_url: {
        type: String,
        default: ''
    },
    width: {
        type: Number,
        default: null
    },
    height: {
        type: Number,
        default: null
    },
    aspect_ratio: {
        type: Number,
        default: null
    },
    duration: {
        type: Number,
        default: null
    },
    size_bytes: {
        type: Number,
        default: null
    },
    reserved_transformations: {
        type: Number,
        default: 0
    },
    budget_released: {
        type: Boolean,
        default: false
    },
    fk_id_publicacion: {
        type: mongoose.Schema.Types.ObjectId,
        ref: POST_COLLECTION_NAME,
        default: null
    },
    expires_at: {
        type: Date,
        required: true
    },
    fecha_creacion: {
        type: Date,
        default: Date.now
    }
})

mediaUploadIntentSchema.index({ fk_id_usuario: 1, estado: 1, fecha_creacion: -1 })
mediaUploadIntentSchema.index({ expires_at: 1 })

export const MEDIA_UPLOAD_INTENT_COLLECTION_NAME = 'MediaUploadIntent'
const MediaUploadIntent = mongoose.model(MEDIA_UPLOAD_INTENT_COLLECTION_NAME, mediaUploadIntentSchema)

export default MediaUploadIntent
