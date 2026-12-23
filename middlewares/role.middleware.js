import ServerError from '../utils/error.util.js'
import { hasPermission } from '../utils/permissions.util.js'

/**
 * Middleware de autorizacion basado en roles.
 * Depende de authMiddleware, que carga `request.user.rol` directamente desde MongoDB
 * (nunca confia en roles enviados desde el cliente ni en el payload del JWT).
 */
export function requireRole(...allowedRoles) {
    return function roleMiddleware(request, _response, next) {
        if (!request.user) {
            return next(new ServerError('Authentication required', 401))
        }

        const userRole = request.user.rol || 'user'
        if (userRole === 'superadmin') {
            return next()
        }
        if (!allowedRoles.includes(userRole)) {
            return next(new ServerError('No tienes permisos para realizar esta accion', 403))
        }

        return next()
    }
}

/**
 * Middleware de autorizacion granular basado en permisos.
 * Permite el acceso si el rol del usuario autenticado posee al menos uno de los permisos requeridos.
 */
export function requirePermission(...requiredPermissions) {
    return function permissionMiddleware(request, _response, next) {
        if (!request.user) {
            return next(new ServerError('Authentication required', 401))
        }

        const userRole = request.user.rol || 'user'
        const allowed = requiredPermissions.some((perm) => hasPermission(userRole, perm))
        if (!allowed) {
            return next(new ServerError('No tienes permisos suficientes para realizar esta accion', 403))
        }

        return next()
    }
}

export default requireRole
