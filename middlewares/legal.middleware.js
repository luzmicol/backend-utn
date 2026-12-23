import User from '../models/user.model.js'
import ServerError from '../utils/error.util.js'

/**
 * Impide que un usuario que rechazo explicitamente las condiciones legales vigentes
 * eluda el bloqueo del frontend enviando peticiones HTTP directas a rutas sociales.
 *
 * Mantiene accesibles /api/users/me, /api/users/me/legal-acceptance,
 * /api/users/me/legal-rejection y DELETE /api/users/me.
 */
export async function requireLegalNotRejected(request, _response, next) {
    try {
        if (!request.user?.id) {
            return next(new ServerError('Authentication required', 401))
        }

        const user = await User.findById(request.user.id).select('legal_status').lean()
        if (user?.legal_status?.state === 'rejected') {
            return next(
                new ServerError(
                    'Debes aceptar las condiciones legales vigentes para utilizar las funciones sociales de LOOP',
                    403,
                    'LEGAL_TERMS_REJECTED'
                )
            )
        }

        return next()
    } catch (error) {
        return next(error)
    }
}

export default requireLegalNotRejected
