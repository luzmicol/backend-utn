import jwt from 'jsonwebtoken'
import mongoose from 'mongoose'
import ENVIRONMENT from '../config/environment.config.js'
import user_repository from '../repositories/user.repository.js'
import { getActiveSuspension } from './sanction.middleware.js'
import ServerError from '../utils/error.util.js'

function createAuthMiddleware({ allowSuspendedAppeal = false } = {}) {
    return async function authMiddlewareHandler(request, response, next) {
        try {
            const auth_header = request.headers.authorization
            if (!auth_header) {
                throw new ServerError('Auth header is required', 401)
            }

            const auth_token = auth_header.split(' ')[1]
            if (!auth_token) {
                throw new ServerError('Auth header is malformed', 401)
            }

            const payload = jwt.verify(auth_token, ENVIRONMENT.JWT_SECRET_KEY)

            if (!payload || payload.purpose || !payload.id || !payload.name || !payload.email) {
                throw new ServerError('Auth token is invalid!', 401)
            }

            const isAppealOnlyToken = payload.scope === 'appeal_only'
            if (isAppealOnlyToken && !allowSuspendedAppeal) {
                throw new ServerError('Tu cuenta se encuentra suspendida. Solo puedes consultar tus sanciones o presentar una apelacion.', 403, 'ACCOUNT_SUSPENDED')
            }

            if (!mongoose.Types.ObjectId.isValid(payload.id)) {
                throw new ServerError('Auth token is invalid!', 401)
            }

            let user = await user_repository.getAuthStatusById(payload.id)

            if (!user || !user.email_verificado) {
                throw new ServerError('Auth token is invalid!', 401)
            }

            const tokenVersion = typeof payload.tv === 'number' ? payload.tv : 0
            const currentVersion = typeof user.token_version === 'number' ? user.token_version : 0
            if (tokenVersion !== currentVersion) {
                throw new ServerError('Session has been revoked', 401)
            }

            let activeSuspension = null
            if (!user.activo) {
                if (!allowSuspendedAppeal) {
                    throw new ServerError('Auth token is invalid!', 401)
                }
                if (user.inactivation_reason === 'admin_deactivation' || user.inactivation_reason === 'self_deleted') {
                    throw new ServerError('Auth token is invalid!', 401)
                }
                // En rutas de apelacion, expirar suspensiones vencidas o validar que exista suspension apelable activa
                activeSuspension = await getActiveSuspension(user._id)
                if (!activeSuspension) {
                    const refreshed = await user_repository.getAuthStatusById(payload.id)
                    if (refreshed?.activo) {
                        user = refreshed
                    } else {
                        throw new ServerError('Auth token is invalid!', 401)
                    }
                } else if (!activeSuspension.apelable) {
                    throw new ServerError('Tu cuenta se encuentra suspendida', 403, 'ACCOUNT_SUSPENDED')
                }
            }

            request.user = {
                id: String(user._id),
                name: user.nombre,
                email: user.email,
                rol: user.rol || 'user',
                suspended: Boolean(activeSuspension),
                appeal_only: Boolean(activeSuspension || isAppealOnlyToken),
                legal_status: user.legal_status ?? null,
                legal_acceptance: user.legal_acceptance ?? null,
                auth_legal_loaded: true
            }

            next()
        } catch (error) {
            if (
                error instanceof jwt.JsonWebTokenError ||
                error instanceof jwt.NotBeforeError ||
                error instanceof jwt.TokenExpiredError
            ) {
                return response.status(401).send({
                    ok: false,
                    status: 401,
                    message: 'Auth token is invalid!'
                })
            }

            if (error.status) {
                return response.status(error.status).send({
                    ok: false,
                    status: error.status,
                    message: error.message,
                    ...(error.code ? { code: error.code } : {})
                })
            }

            console.error('[Middleware de Error]:', error.stack || error.message || error)
            return response.status(500).send({
                ok: false,
                status: 500,
                message: 'Internal server error'
            })
        }
    }
}

const authMiddleware = createAuthMiddleware({ allowSuspendedAppeal: false })
export const authMiddlewareAllowSuspended = createAuthMiddleware({ allowSuspendedAppeal: true })

export default authMiddleware