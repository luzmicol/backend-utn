import express from 'express'
import authMiddleware, { authMiddlewareAllowSuspended } from '../middlewares/auth.middleware.js'
import { requirePermission } from '../middlewares/role.middleware.js'
import { writeContentLimiter } from '../middlewares/rateLimit.middleware.js'
import { PERMISSIONS } from '../utils/permissions.util.js'
import {
    getMyTrustContext,
    getDashboard,
    listReports,
    getReportDetail,
    updateReport,
    mergeReports,
    getUserDossier,
    addUserNote,
    updateUserRole,
    listSanctions,
    issueSanction,
    revokeSanction,
    moderateContent,
    createAppeal,
    listAppeals,
    resolveAppeal,
    listCommunities,
    moderateCommunity,
    updateCommunityMemberRole,
    listSuspiciousEvents,
    getBlocksAnalytics,
    listAlerts,
    updateAlert,
    listAuditLogs,
    listPolicies,
    upsertPolicy,
    exportCsv
} from '../controllers/trustSafety.controller.js'

const trust_safety_router = express.Router()

// Rutas propias y de apelacion: accesibles tambien para cuentas suspendidas con token appeal_only
trust_safety_router.get('/me', authMiddlewareAllowSuspended, getMyTrustContext)
trust_safety_router.post('/appeals', authMiddlewareAllowSuspended, writeContentLimiter, createAppeal)
trust_safety_router.get('/policies', authMiddlewareAllowSuspended, listPolicies)

// Todas las demas rutas de Trust & Safety requieren sesion activa (no suspendida) y permisos de staff
trust_safety_router.use(authMiddleware)

// Dashboard y analitica
trust_safety_router.get('/dashboard', requirePermission(PERMISSIONS.VIEW_DASHBOARD), getDashboard)
trust_safety_router.get('/analytics/export.csv', requirePermission(PERMISSIONS.EXPORT_REPORTS_CSV), exportCsv)

// Centro de denuncias
trust_safety_router.get('/reports', requirePermission(PERMISSIONS.VIEW_REPORTS), listReports)
trust_safety_router.get('/reports/:report_id', requirePermission(PERMISSIONS.VIEW_REPORTS), getReportDetail)
trust_safety_router.patch('/reports/:report_id', requirePermission(PERMISSIONS.MANAGE_REPORTS), updateReport)
trust_safety_router.post('/reports/:report_id/merge', requirePermission(PERMISSIONS.MERGE_REPORTS), mergeReports)

// Expedientes de usuarios y roles
trust_safety_router.get('/users/:user_id/dossier', requirePermission(PERMISSIONS.VIEW_USER_DOSSIER), getUserDossier)
trust_safety_router.post('/users/:user_id/notes', requirePermission(PERMISSIONS.ADD_USER_NOTE), addUserNote)
trust_safety_router.patch('/users/:user_id/role', requirePermission(PERMISSIONS.MANAGE_ROLES), updateUserRole)

// Sanciones
trust_safety_router.get('/sanctions', requirePermission(PERMISSIONS.VIEW_USER_DOSSIER), listSanctions)
trust_safety_router.post(
    '/sanctions',
    requirePermission(PERMISSIONS.ISSUE_WARNING, PERMISSIONS.ISSUE_RESTRICTION, PERMISSIONS.ISSUE_TEMP_SUSPENSION, PERMISSIONS.ISSUE_PERM_SUSPENSION),
    issueSanction
)
trust_safety_router.patch('/sanctions/:sanction_id/revoke', requirePermission(PERMISSIONS.REVOKE_SANCTION), revokeSanction)

// Moderacion de contenido
trust_safety_router.patch('/content/:tipo/:recurso_id', requirePermission(PERMISSIONS.MODERATE_CONTENT), moderateContent)

// Centro de apelaciones (staff)
trust_safety_router.get('/appeals', requirePermission(PERMISSIONS.VIEW_APPEALS), listAppeals)
trust_safety_router.patch('/appeals/:appeal_id', requirePermission(PERMISSIONS.RESOLVE_APPEALS), resolveAppeal)

// Comunidades
trust_safety_router.get('/communities', requirePermission(PERMISSIONS.MODERATE_COMMUNITIES), listCommunities)
trust_safety_router.patch('/communities/:community_id', requirePermission(PERMISSIONS.SUSPEND_COMMUNITIES), moderateCommunity)
trust_safety_router.patch('/communities/:community_id/members/:user_id/role', requirePermission(PERMISSIONS.MODERATE_COMMUNITIES), updateCommunityMemberRole)

// Actividad sospechosa, bloqueos, alertas, auditoria y politicas
trust_safety_router.get('/suspicious', requirePermission(PERMISSIONS.VIEW_SUSPICIOUS_ACTIVITY), listSuspiciousEvents)
trust_safety_router.get('/blocks', requirePermission(PERMISSIONS.VIEW_BLOCKS_ANALYTICS), getBlocksAnalytics)
trust_safety_router.get('/alerts', requirePermission(PERMISSIONS.VIEW_ALERTS), listAlerts)
trust_safety_router.patch('/alerts/:alert_id', requirePermission(PERMISSIONS.MANAGE_ALERTS), updateAlert)
trust_safety_router.get('/audit', requirePermission(PERMISSIONS.VIEW_AUDIT_LOGS), listAuditLogs)
trust_safety_router.put('/policies/:slug', requirePermission(PERMISSIONS.MANAGE_POLICIES), upsertPolicy)

export default trust_safety_router
