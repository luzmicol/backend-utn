/**
 * Matriz centralizada de roles y permisos de LOOP Trust & Safety.
 * Mantiene compatibilidad total con los roles existentes ('user', 'moderator', 'admin').
 */

export const ROLES = [
    'user',
    'community_moderator',
    'analyst',
    'junior_moderator',
    'moderator',
    'admin',
    'superadmin'
]

export const STAFF_ROLES = [
    'analyst',
    'junior_moderator',
    'moderator',
    'admin',
    'superadmin'
]

export const ROLE_HIERARCHY = {
    user: 0,
    community_moderator: 1,
    analyst: 2,
    junior_moderator: 3,
    moderator: 4,
    admin: 5,
    superadmin: 6
}

export const PERMISSIONS = {
    // Dashboard & Analytics
    VIEW_DASHBOARD: 'view_dashboard',
    VIEW_ANALYTICS: 'view_analytics',
    EXPORT_REPORTS_CSV: 'export_reports_csv',

    // Reports Center
    VIEW_REPORTS: 'view_reports',
    MANAGE_REPORTS: 'manage_reports',
    ASSIGN_REPORTS: 'assign_reports',
    ESCALATE_REPORTS: 'escalate_reports',
    MERGE_REPORTS: 'merge_reports',

    // User Dossiers
    VIEW_USER_DOSSIER: 'view_user_dossier',
    ADD_USER_NOTE: 'add_user_note',

    // Sanctions
    ISSUE_WARNING: 'issue_warning',
    ISSUE_RESTRICTION: 'issue_restriction',
    ISSUE_TEMP_SUSPENSION: 'issue_temp_suspension',
    ISSUE_PERM_SUSPENSION: 'issue_perm_suspension',
    REVOKE_SANCTION: 'revoke_sanction',
    REVOKE_SESSIONS: 'revoke_sessions',
    REACTIVATE_USER: 'reactivate_user',

    // Content Moderation
    MODERATE_CONTENT: 'moderate_content',
    RESTORE_CONTENT: 'restore_content',

    // Appeals
    VIEW_APPEALS: 'view_appeals',
    RESOLVE_APPEALS: 'resolve_appeals',

    // Communities
    MODERATE_COMMUNITIES: 'moderate_communities',
    SUSPEND_COMMUNITIES: 'suspend_communities',

    // Suspicious Activity & Blocks
    VIEW_SUSPICIOUS_ACTIVITY: 'view_suspicious_activity',
    MANAGE_SUSPICIOUS_RULES: 'manage_suspicious_rules',
    VIEW_BLOCKS_ANALYTICS: 'view_blocks_analytics',

    // Private Messages Investigation (strictly scoped to reported message)
    INSPECT_REPORTED_MESSAGE: 'inspect_reported_message',

    // Audit & Alerts
    VIEW_AUDIT_LOGS: 'view_audit_logs',
    VIEW_ALERTS: 'view_alerts',
    MANAGE_ALERTS: 'manage_alerts',

    // Policies
    VIEW_POLICIES: 'view_policies',
    MANAGE_POLICIES: 'manage_policies',

    // Roles & Team Administration
    MANAGE_ROLES: 'manage_roles',
    MANAGE_SUPERADMIN: 'manage_superadmin'
}

const ALL_PERMISSIONS = Object.values(PERMISSIONS)

const ROLE_PERMISSIONS_MAP = {
    user: [PERMISSIONS.VIEW_POLICIES],
    community_moderator: [
        PERMISSIONS.VIEW_POLICIES,
        PERMISSIONS.MODERATE_COMMUNITIES
    ],
    analyst: [
        PERMISSIONS.VIEW_DASHBOARD,
        PERMISSIONS.VIEW_ANALYTICS,
        PERMISSIONS.EXPORT_REPORTS_CSV,
        PERMISSIONS.VIEW_REPORTS,
        PERMISSIONS.VIEW_USER_DOSSIER,
        PERMISSIONS.VIEW_APPEALS,
        PERMISSIONS.VIEW_SUSPICIOUS_ACTIVITY,
        PERMISSIONS.VIEW_BLOCKS_ANALYTICS,
        PERMISSIONS.VIEW_AUDIT_LOGS,
        PERMISSIONS.VIEW_ALERTS,
        PERMISSIONS.VIEW_POLICIES
    ],
    junior_moderator: [
        PERMISSIONS.VIEW_DASHBOARD,
        PERMISSIONS.VIEW_REPORTS,
        PERMISSIONS.MANAGE_REPORTS,
        PERMISSIONS.ESCALATE_REPORTS,
        PERMISSIONS.VIEW_USER_DOSSIER,
        PERMISSIONS.ADD_USER_NOTE,
        PERMISSIONS.ISSUE_WARNING,
        PERMISSIONS.MODERATE_CONTENT,
        PERMISSIONS.VIEW_ALERTS,
        PERMISSIONS.MANAGE_ALERTS,
        PERMISSIONS.VIEW_POLICIES
    ],
    moderator: [
        PERMISSIONS.VIEW_DASHBOARD,
        PERMISSIONS.VIEW_ANALYTICS,
        PERMISSIONS.VIEW_REPORTS,
        PERMISSIONS.MANAGE_REPORTS,
        PERMISSIONS.ASSIGN_REPORTS,
        PERMISSIONS.ESCALATE_REPORTS,
        PERMISSIONS.MERGE_REPORTS,
        PERMISSIONS.VIEW_USER_DOSSIER,
        PERMISSIONS.ADD_USER_NOTE,
        PERMISSIONS.ISSUE_WARNING,
        PERMISSIONS.ISSUE_RESTRICTION,
        PERMISSIONS.ISSUE_TEMP_SUSPENSION,
        PERMISSIONS.REVOKE_SESSIONS,
        PERMISSIONS.MODERATE_CONTENT,
        PERMISSIONS.RESTORE_CONTENT,
        PERMISSIONS.VIEW_APPEALS,
        PERMISSIONS.RESOLVE_APPEALS,
        PERMISSIONS.MODERATE_COMMUNITIES,
        PERMISSIONS.VIEW_SUSPICIOUS_ACTIVITY,
        PERMISSIONS.VIEW_BLOCKS_ANALYTICS,
        PERMISSIONS.INSPECT_REPORTED_MESSAGE,
        PERMISSIONS.VIEW_AUDIT_LOGS,
        PERMISSIONS.VIEW_ALERTS,
        PERMISSIONS.MANAGE_ALERTS,
        PERMISSIONS.VIEW_POLICIES
    ],
    admin: ALL_PERMISSIONS.filter((p) => p !== PERMISSIONS.MANAGE_SUPERADMIN),
    superadmin: ALL_PERMISSIONS
}

export function getRoleLevel(role) {
    return ROLE_HIERARCHY[role] ?? 0
}

export function getPermissionsForRole(role) {
    return ROLE_PERMISSIONS_MAP[role] || ROLE_PERMISSIONS_MAP.user
}

export function hasPermission(role, permission) {
    const perms = getPermissionsForRole(role)
    return perms.includes(permission)
}

export function isStaffRole(role) {
    return STAFF_ROLES.includes(role)
}

/**
 * Verifica si `actorRole` tiene jerarquia estrictamente superior sobre `targetRole`
 * para acciones disciplinarias o de gestion de cuenta.
 * Un superadmin puede gestionar a cualquiera excepto a si mismo (validado aparte).
 */
export function canActOnRole(actorRole, targetRole) {
    if (actorRole === 'superadmin') return true
    return getRoleLevel(actorRole) > getRoleLevel(targetRole || 'user')
}
