import ServerError from '../utils/error.util.js'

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
        if (!allowedRoles.includes(userRole)) {
            return next(new ServerError('No tienes permisos para realizar esta accion', 403))
        }

        return next()
    }
}

export default requireRole
