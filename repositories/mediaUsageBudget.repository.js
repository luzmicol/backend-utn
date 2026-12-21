import MediaUsageBudget from '../models/mediaUsageBudget.model.js'

const DEFAULT_KEY = 'cloudinary_video_budget'

class MediaUsageBudgetRepository {
    async ensureBudgetDoc(key = DEFAULT_KEY) {
        return await MediaUsageBudget.findOneAndUpdate(
            { key },
            { $setOnInsert: { key } },
            { upsert: true, returnDocument: 'after' }
        )
    }

    async getSnapshot(key = DEFAULT_KEY) {
        return await this.ensureBudgetDoc(key)
    }

    /**
     * Reserva atomica de capacidad: evita condiciones de carrera cuando multiples
     * usuarios solicitan autorizacion de video al mismo tiempo.
     * Devuelve el documento actualizado si entro dentro de maxStorageBytes, o null si se excede.
     */
    async reserveCapacityAtomically(
        bytesToReserve,
        maxStorageBytes,
        { transformationsToReserve = 0, maxEstimatedCredits = 20 } = {},
        key = DEFAULT_KEY
    ) {
        await this.ensureBudgetDoc(key)
        const BYTES_PER_GB = 1024 * 1024 * 1024
        return await MediaUsageBudget.findOneAndUpdate(
            {
                key,
                $expr: {
                    $and: [
                        {
                            $lte: [
                                { $add: ['$stored_bytes', '$reserved_bytes', bytesToReserve] },
                                maxStorageBytes
                            ]
                        },
                        {
                            $lte: [
                                {
                                    $add: [
                                        { $divide: [{ $add: ['$stored_bytes', '$reserved_bytes', bytesToReserve] }, BYTES_PER_GB] },
                                        { $divide: [{ $add: ['$estimated_transformations', '$reserved_transformations', transformationsToReserve] }, 1000] },
                                        { $divide: ['$estimated_bandwidth_bytes', BYTES_PER_GB] }
                                    ]
                                },
                                maxEstimatedCredits
                            ]
                        }
                    ]
                }
            },
            {
                $inc: {
                    reserved_bytes: bytesToReserve,
                    reserved_transformations: transformationsToReserve
                },
                $set: { updated_at: new Date() }
            },
            { returnDocument: 'after' }
        )
    }

    async releaseReservation(bytesToRelease, { transformationsToRelease = 0, failed = false } = {}, key = DEFAULT_KEY) {
        const safeBytes = Math.max(0, Number(bytesToRelease) || 0)
        const safeTransf = Math.max(0, Number(transformationsToRelease) || 0)
        const inc = {
            reserved_bytes: -safeBytes,
            reserved_transformations: -safeTransf
        }
        if (failed) inc.failed_uploads_count = 1
        return await MediaUsageBudget.findOneAndUpdate(
            { key },
            {
                $inc: inc,
                $set: { updated_at: new Date() }
            },
            { returnDocument: 'after' }
        )
    }

    async commitReservation(
        reservedBytes,
        actualBytes,
        durationSeconds = 0,
        { reservedTransformations = 0, actualTransformations = 0 } = {},
        key = DEFAULT_KEY
    ) {
        const safeReserved = Math.max(0, Number(reservedBytes) || 0)
        const safeActual = Math.max(0, Number(actualBytes) || 0)
        const safeDuration = Math.max(0, Number(durationSeconds) || 0)
        const safeResTransf = Math.max(0, Number(reservedTransformations) || 0)
        const safeActTransf = Math.max(0, Number(actualTransformations) || 0)
        return await MediaUsageBudget.findOneAndUpdate(
            { key },
            {
                $inc: {
                    reserved_bytes: -safeReserved,
                    reserved_transformations: -safeResTransf,
                    stored_bytes: safeActual,
                    stored_count: 1,
                    total_duration_seconds: safeDuration,
                    estimated_transformations: safeActTransf
                },
                $set: { updated_at: new Date() }
            },
            { returnDocument: 'after' }
        )
    }

    async recordDeletion(bytesFreed, durationFreed = 0, key = DEFAULT_KEY) {
        const safeBytes = Math.max(0, Number(bytesFreed) || 0)
        const safeDuration = Math.max(0, Number(durationFreed) || 0)
        return await MediaUsageBudget.findOneAndUpdate(
            { key },
            {
                $inc: {
                    stored_bytes: -safeBytes,
                    stored_count: -1,
                    total_duration_seconds: -safeDuration,
                    deleted_count: 1
                },
                $set: { updated_at: new Date() }
            },
            { returnDocument: 'after' }
        )
    }

    async recordBlockedEvent(motivo, key = DEFAULT_KEY) {
        await this.ensureBudgetDoc(key)
        return await MediaUsageBudget.findOneAndUpdate(
            { key },
            {
                $push: {
                    blocked_events: {
                        $each: [{ motivo, fecha: new Date() }],
                        $slice: -50
                    }
                },
                $set: { updated_at: new Date() }
            },
            { returnDocument: 'after' }
        )
    }

    async recordAlertThreshold(threshold, key = DEFAULT_KEY) {
        return await MediaUsageBudget.findOneAndUpdate(
            { key },
            {
                $addToSet: { alerts_triggered: threshold },
                $set: { updated_at: new Date() }
            },
            { returnDocument: 'after' }
        )
    }
}

const media_usage_budget_repository = new MediaUsageBudgetRepository()
export default media_usage_budget_repository
