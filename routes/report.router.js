import express from 'express'
import authMiddleware from '../middlewares/auth.middleware.js'
import requireRole from '../middlewares/role.middleware.js'
import { writeContentLimiter } from '../middlewares/rateLimit.middleware.js'
import {
    createReport,
    getModerationStats,
    listReports,
    listModerationLogs,
    listUsersForModeration,
    resolveReport,
    hideContent,
    updateUserRole,
    revokeUserSessions,
    deactivateUser,
    reactivateUser
} from '../controllers/report.controller.js'

const report_router = express.Router()

// Cualquier usuario autenticado puede crear una denuncia (protegido por rate limit)
report_router.post('/', authMiddleware, writeContentLimiter, createReport)

// Rutas de moderacion (moderator y admin)
report_router.get('/moderation/stats', authMiddleware, requireRole('moderator', 'admin'), getModerationStats)
report_router.get('/moderation', authMiddleware, requireRole('moderator', 'admin'), listReports)
report_router.get('/moderation/logs', authMiddleware, requireRole('moderator', 'admin'), listModerationLogs)
report_router.patch('/moderation/:report_id', authMiddleware, requireRole('moderator', 'admin'), resolveReport)
report_router.patch('/moderation/content/:tipo/:recurso_id/hide', authMiddleware, requireRole('moderator', 'admin'), hideContent)
report_router.post('/moderation/users/:user_id/revoke-sessions', authMiddleware, requireRole('moderator', 'admin'), revokeUserSessions)
report_router.patch('/moderation/users/:user_id/deactivate', authMiddleware, requireRole('moderator', 'admin'), deactivateUser)

// Rutas exclusivas de administrador
report_router.get('/moderation/users', authMiddleware, requireRole('admin'), listUsersForModeration)
report_router.patch('/moderation/users/:user_id/reactivate', authMiddleware, requireRole('admin'), reactivateUser)
report_router.patch('/moderation/users/:user_id/role', authMiddleware, requireRole('admin'), updateUserRole)

export default report_router
