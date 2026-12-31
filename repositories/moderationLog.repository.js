import ModerationLog, { MODERATION_ACTIONS } from '../models/moderationLog.model.js'

class ModerationLogRepository {
    async create(entry) {
        return await ModerationLog.create(entry)
    }

    async getPaginated({ page = 1, limit = 20, accion = null } = {}) {
        const parsedPage = Number.parseInt(page, 10)
        const safePage = Number.isFinite(parsedPage) && parsedPage >= 1 ? parsedPage : 1
        const parsedLimit = Number.parseInt(limit, 10)
        const safeLimit = Number.isFinite(parsedLimit) && parsedLimit >= 1 ? Math.min(parsedLimit, 100) : 20
        const skip = (safePage - 1) * safeLimit

        const filter = {}
        if (typeof accion === 'string' && MODERATION_ACTIONS.includes(accion)) {
            filter.accion = accion
        }

        const [logs, total] = await Promise.all([
            ModerationLog.find(filter)
                .sort({ fecha_creacion: -1, _id: -1 })
                .skip(skip)
                .limit(safeLimit)
                .populate('fk_id_actor', 'nombre username rol')
                .lean(),
            ModerationLog.countDocuments(filter)
        ])

        return {
            logs,
            pagination: {
                page: safePage,
                limit: safeLimit,
                total,
                has_more: skip + logs.length < total
            }
        }
    }
}

const moderation_log_repository = new ModerationLogRepository()
export default moderation_log_repository
