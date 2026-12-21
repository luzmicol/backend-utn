import mongoose from 'mongoose'

const mediaUsageBudgetSchema = new mongoose.Schema({
    key: {
        type: String,
        required: true,
        unique: true,
        default: 'cloudinary_video_budget'
    },
    // Metricas reales medidas por LOOP
    stored_bytes: { type: Number, default: 0 },
    reserved_bytes: { type: Number, default: 0 },
    stored_count: { type: Number, default: 0 },
    total_duration_seconds: { type: Number, default: 0 },
    failed_uploads_count: { type: Number, default: 0 },
    deleted_count: { type: Number, default: 0 },
    playback_views: { type: Number, default: 0 },
    playback_seconds_watched: { type: Number, default: 0 },

    // Metricas estimadas internamente (NO reemplazan el medidor oficial de Cloudinary)
    estimated_transformations: { type: Number, default: 0 },
    reserved_transformations: { type: Number, default: 0 },
    confirmed_provider_transformations: { type: Number, default: 0 },
    estimated_bandwidth_bytes: { type: Number, default: 0 },

    alerts_triggered: {
        type: [Number],
        default: []
    },
    blocked_events: {
        type: [
            {
                motivo: { type: String, required: true },
                fecha: { type: Date, default: Date.now }
            }
        ],
        default: []
    },
    updated_at: {
        type: Date,
        default: Date.now
    }
})

export const MEDIA_USAGE_BUDGET_COLLECTION_NAME = 'MediaUsageBudget'
const MediaUsageBudget = mongoose.model(MEDIA_USAGE_BUDGET_COLLECTION_NAME, mediaUsageBudgetSchema)

export default MediaUsageBudget
