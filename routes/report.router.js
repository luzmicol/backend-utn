import express from 'express'
import authMiddleware from '../middlewares/auth.middleware.js'
import { requirePermission } from '../middlewares/role.middleware.js'
import { requireLegalNotRejected } from '../middlewares/legal.middleware.js'
import { writeContentLimiter } from '../middlewares/rateLimit.middleware.js'
import { PERMISSIONS } from '../utils/permissions.util.js'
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

// Cualquier usuario autenticado con condiciones legales aceptadas puede crear una denuncia
report_router.post('/', authMiddleware, requireLegalNotRejected, writeContentLimiter, createReport)

// Rutas de moderacion (alineadas con la matriz de permisos de permissions.util.js)
report_router.get('/moderation/stats', authMiddleware, requirePermission(PERMISSIONS.VIEW_DASHBOARD), getModerationStats)
report_router.get('/moderation', authMiddleware, requirePermission(PERMISSIONS.VIEW_REPORTS), listReports)
report_router.get('/moderation/logs', authMiddleware, requirePermission(PERMISSIONS.VIEW_AUDIT_LOGS), listModerationLogs)
report_router.patch('/moderation/:report_id', authMiddleware, requirePermission(PERMISSIONS.MANAGE_REPORTS), resolveReport)
report_router.patch('/moderation/content/:tipo/:recurso_id/hide', authMiddleware, requirePermission(PERMISSIONS.MODERATE_CONTENT), hideContent)
report_router.post('/moderation/users/:user_id/revoke-sessions', authMiddleware, requirePermission(PERMISSIONS.REVOKE_SESSIONS), revokeUserSessions)
report_router.patch('/moderation/users/:user_id/deactivate', authMiddleware, requirePermission(PERMISSIONS.ISSUE_PERM_SUSPENSION, PERMISSIONS.REACTIVATE_USER), deactivateUser)

// Gestion de usuarios y roles
report_router.get('/moderation/users', authMiddleware, requirePermission(PERMISSIONS.VIEW_USER_DOSSIER), listUsersForModeration)
report_router.patch('/moderation/users/:user_id/reactivate', authMiddleware, requirePermission(PERMISSIONS.REACTIVATE_USER), reactivateUser)
report_router.patch('/moderation/users/:user_id/role', authMiddleware, requirePermission(PERMISSIONS.MANAGE_ROLES), updateUserRole)

export default report_router
