import Report from '../models/report.model.js'

class ReportRepository {
    async create(data) {
        return await Report.create(data)
    }

    async findExistingOpenReport(reporter_id, tipo_recurso, recurso_id) {
        return await Report.findOne({
            fk_id_denunciante: reporter_id,
            tipo_recurso,
            recurso_id,
            estado: { $in: ['pending', 'reviewing'] }
        }).lean()
    }

    async getPaginated({ estado = null, tipo_recurso = null, page = 1, limit = 20 } = {}) {
        const parsedPage = Number.parseInt(page, 10)
        const safePage = Number.isFinite(parsedPage) && parsedPage >= 1 ? parsedPage : 1
        const parsedLimit = Number.parseInt(limit, 10)
        const safeLimit = Number.isFinite(parsedLimit) && parsedLimit >= 1 ? Math.min(parsedLimit, 100) : 20
        const skip = (safePage - 1) * safeLimit

        const filter = {}
        if (estado) filter.estado = estado
        if (tipo_recurso) filter.tipo_recurso = tipo_recurso

        const [reports, total] = await Promise.all([
            Report.find(filter)
                .sort({ fecha_creacion: -1, _id: -1 })
                .skip(skip)
                .limit(safeLimit)
                .populate('fk_id_denunciante', 'nombre username avatar_url')
                .populate('fk_id_moderador', 'nombre username rol')
                .lean(),
            Report.countDocuments(filter)
        ])

        return {
            reports,
            pagination: {
                page: safePage,
                limit: safeLimit,
                total,
                has_more: skip + reports.length < total
            }
        }
    }

    async getStats() {
        const rows = await Report.aggregate([
            { $group: { _id: '$estado', count: { $sum: 1 } } }
        ])
        const stats = { pending: 0, reviewing: 0, resolved: 0, dismissed: 0, total: 0 }
        for (const row of rows) {
            if (row._id in stats) {
                stats[row._id] = row.count
                stats.total += row.count
            }
        }
        return stats
    }

    async updateStatusById(report_id, { estado, fk_id_moderador, nota_resolucion }) {
        const isFinal = estado === 'resolved' || estado === 'dismissed'
        return await Report.findByIdAndUpdate(
            report_id,
            {
                $set: {
                    estado,
                    fk_id_moderador,
                    nota_resolucion: nota_resolucion || '',
                    fecha_resolucion: isFinal ? new Date() : null
                }
            },
            { returnDocument: 'after' }
        )
            .populate('fk_id_denunciante', 'nombre username avatar_url')
            .populate('fk_id_moderador', 'nombre username rol')
    }
}

const report_repository = new ReportRepository()
export default report_repository
