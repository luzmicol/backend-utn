import User from '../models/user.model.js'
import { hasAcceptedCurrentLegal } from '../utils/legal.util.js'
import ServerError from '../utils/error.util.js'

/**
 * Impide que un usuario que rechazo, tiene pendiente o desactualizadas las condiciones
 * legales vigentes eluda el gate del frontend enviando peticiones HTTP directas.
 *
 * Mantiene accesibles rutas exentas de autenticacion, /api/users/me,
 * /api/users/me/legal-acceptance, /api/users/me/legal-rejection, DELETE /api/users/me
 * y los endpoints de apelaciones/politicas.
 */
export async function requireLegalNotRejected(request, _response, next) {
    try {
        if (!request.user?.id) {
            return next(new ServerError('Authentication required', 401))
        }

        let user
        if (request.user.auth_legal_loaded === true) {
            // Reutiliza los datos legales ya leidos desde MongoDB por authMiddleware en este mismo request
            user = {
                legal_status: request.user.legal_status,
                legal_acceptance: request.user.legal_acceptance
            }
        } else {
            user = await User.findById(request.user.id)
                .select('legal_status legal_acceptance')
                .lean()
        }

        if (!user) {
            return next(new ServerError('Authentication required', 401))
        }

        if (user.legal_status?.state === 'rejected') {
            return next(
                new ServerError(
                    'Debes aceptar las condiciones legales vigentes para utilizar las funciones sociales de LOOP',
                    403,
                    'LEGAL_TERMS_REJECTED'
                )
            )
        }

        if (user.legal_status?.state !== 'accepted' || !hasAcceptedCurrentLegal(user)) {
            return next(
                new ServerError(
                    'Debes aceptar la version vigente de las condiciones legales para continuar usando LOOP',
                    403,
                    'LEGAL_ACCEPTANCE_REQUIRED'
                )
            )
        }

        return next()
    } catch (error) {
        return next(error)
    }
}

export const requireLegalAcceptance = requireLegalNotRejected
export default requireLegalNotRejected
