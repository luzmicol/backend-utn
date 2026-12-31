import express from 'express'
import {
    checkUsernameAvailability,
    deleteMyAvatar,
    getMe,
    getUserById,
    getUsers,
    searchUsers,
    updateMe,
    updateMyPreferences,
    getMutedUsers,
    muteUser,
    unmuteUser,
    updateMyUsername,
    uploadMyAvatar
} from '../controllers/user.controller.js'
import {
    followUser,
    unfollowUser,
    getFollowers,
    getFollowing,
    getFollowStatus
} from '../controllers/follow.controller.js'
import { getUserReposts } from '../controllers/repost.controller.js'
import { getMyBookmarks } from '../controllers/bookmark.controller.js'
import { blockUser, unblockUser, getBlockedUsers } from '../controllers/block.controller.js'
import { buildLegalAcceptanceRecord } from '../utils/legal.util.js'
import User from '../models/user.model.js'
import authMiddleware, { authMiddlewareAllowSuspended } from '../middlewares/auth.middleware.js'
import { requireLegalNotRejected } from '../middlewares/legal.middleware.js'
import { requireNoRestriction } from '../middlewares/sanction.middleware.js'
import { disconnectUserSockets } from '../config/socket.config.js'
import { trackSuspiciousActivity } from '../services/suspiciousActivity.services.js'
import { uploadSingleImage } from '../middlewares/upload.middleware.js'
import {
    usernameAvailabilityLimiter,
    searchExploreLimiter,
    uploadLimiter,
    interactionLimiter
} from '../middlewares/rateLimit.middleware.js'

const user_router = express.Router()

/**
 * @openapi
 * /api/users:
 *   get:
 *     summary: Trae la lista de todos los usuarios
 *     description: >
 *       Devuelve todos los usuarios de la DB en formato publico (sin password ni campos sensibles).
 *       Requiere estar autenticado con JWT.
 *     tags: [Users]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       '200':
 *         description: Lista de usuarios obtenida
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 ok:
 *                   type: boolean
 *                   example: true
 *                 status:
 *                   type: integer
 *                   example: 200
 *                 message:
 *                   type: string
 *                   example: Get users list
 *                 data:
 *                   type: object
 *                   properties:
 *                     users:
 *                       type: array
 *                       items:
 *                         $ref: '#/components/schemas/UserPublic'
 *             examples:
 *               lista_usuarios:
 *                 summary: Lista de usuarios
 *                 value:
 *                   ok: true
 *                   status: 200
 *                   message: Get users list
 *                   data:
 *                     users:
 *                       - _id: 691f2a1b8c9d3e4f5a6b7c8d
 *                         nombre: Juan Perez
 *                         email: juan.perez@mail.com
 *                         fecha_creacion: 2026-11-17T12:00:00.000Z
 *                         activo: true
 *                         email_verificado: true
 *       '400':
 *         description: Header Authorization ausente o malformado
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *       '401':
 *         $ref: '#/components/responses/Unauthorized'
 *       '500':
 *         $ref: '#/components/responses/InternalError'
 *       '503':
 *         $ref: '#/components/responses/ServiceUnavailable'
 */
user_router.get(
    '/',
    authMiddleware,
    requireLegalNotRejected,
    getUsers
)

/**
 * @openapi
 * /api/users/username-availability:
 *   get:
 *     summary: Verifica si un username esta disponible
 *     tags: [Users]
 *     parameters:
 *       - name: username
 *         in: query
 *         required: true
 *         description: Nombre de usuario a consultar (sin @)
 *         schema:
 *           type: string
 *     responses:
 *       '200':
 *         description: Resultado de disponibilidad del username
 *       '400':
 *         $ref: '#/components/responses/BadRequest'
 */
user_router.get(
    '/username-availability',
    usernameAvailabilityLimiter,
    checkUsernameAvailability
)

/**
 * @openapi
 * /api/users/search:
 *   get:
 *     summary: Busca usuarios por nombre o username
 *     tags: [Users]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: q
 *         in: query
 *         required: false
 *         description: Texto de busqueda por nombre o username
 *         schema:
 *           type: string
 *       - name: limit
 *         in: query
 *         required: false
 *         description: Cantidad maxima de resultados
 *         schema:
 *           type: integer
 *     responses:
 *       '200':
 *         description: Resultados de busqueda obtenidos correctamente
 *       '401':
 *         $ref: '#/components/responses/Unauthorized'
 */
user_router.get(
    '/search',
    authMiddleware,
    requireLegalNotRejected,
    searchExploreLimiter,
    searchUsers
)

/**
 * @openapi
 * /api/users/me:
 *   get:
 *     summary: Obtiene el perfil propio del usuario autenticado (incluye email)
 *     tags: [Users]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       '200':
 *         description: Perfil del usuario autenticado obtenido
 *       '401':
 *         $ref: '#/components/responses/Unauthorized'
 */
user_router.get(
    '/me',
    authMiddlewareAllowSuspended,
    getMe
)

user_router.post(
    '/me/legal-acceptance',
    authMiddleware,
    async (request, response, next) => {
        try {
            const record = buildLegalAcceptanceRecord()
            await User.findByIdAndUpdate(request.user.id, {
                $set: {
                    legal_acceptance: record,
                    legal_status: { state: 'accepted', rejected_at: null, grace_deadline: null }
                }
            })
            return response.status(200).send({
                ok: true,
                status: 200,
                message: 'Aceptacion de condiciones legales registrada correctamente',
                data: { legal_acceptance: record }
            })
        } catch (error) {
            return next(error)
        }
    }
)

user_router.post(
    '/me/legal-rejection',
    authMiddleware,
    async (request, response, next) => {
        try {
            const now = new Date()
            const graceDays = 30
            const graceDeadline = new Date(now.getTime() + graceDays * 86400000)
            const legalStatus = { state: 'rejected', rejected_at: now, grace_deadline: graceDeadline }
            await User.findByIdAndUpdate(request.user.id, { $set: { legal_status: legalStatus } })
            return response.status(200).send({
                ok: true,
                status: 200,
                message: 'Rechazo registrado. Tenes un plazo de gracia para aceptar las condiciones vigentes o eliminar tu cuenta.',
                data: { legal_status: legalStatus, grace_days: graceDays }
            })
        } catch (error) {
            return next(error)
        }
    }
)

/**
 * Eliminacion autogestionada de cuenta (strictly self-only, anti-IDOR).
 * Requiere frase exacta de confirmacion: "quiero eliminar mi cuenta".
 * Anonimiza PII, revoca sesiones (token_version) y preserva integridad de auditoria/moderacion.
 */
user_router.delete(
    '/me',
    authMiddleware,
    async (request, response, next) => {
        try {
            const phrase = typeof request.body?.confirmation_phrase === 'string'
                ? request.body.confirmation_phrase.trim()
                : ''
            if (phrase !== 'quiero eliminar mi cuenta') {
                return response.status(400).send({
                    ok: false,
                    status: 400,
                    message: 'Debes escribir exactamente "quiero eliminar mi cuenta" para confirmar la eliminacion'
                })
            }

            const userId = request.user.id
            const anonymizedEmail = `deleted_${userId}@deleted.loop.invalid`

            await User.findByIdAndUpdate(userId, {
                $set: {
                    activo: false,
                    inactivation_reason: 'self_deleted',
                    nombre: 'Usuario eliminado',
                    username: null,
                    email: anonymizedEmail,
                    avatar_url: '',
                    bio: '',
                    fecha_nacimiento: null,
                    password_reset_jti: null
                },
                $inc: { token_version: 1 }
            })

            disconnectUserSockets(userId, 'ACCOUNT_DELETED')

            return response.status(200).send({
                ok: true,
                status: 200,
                message: 'Tu cuenta fue eliminada y anonimizada correctamente. Todas tus sesiones fueron cerradas.'
            })
        } catch (error) {
            return next(error)
        }
    }
)

/**
 * @openapi
 * /api/users/me/bookmarks:
 *   get:
 *     summary: Lista las publicaciones guardadas del usuario autenticado (privado y paginado)
 *     tags: [Bookmarks]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - name: page
 *         in: query
 *         required: false
 *         schema:
 *           type: integer
 *           default: 1
 *       - name: limit
 *         in: query
 *         required: false
 *         schema:
 *           type: integer
 *           default: 20
 *           maximum: 50
 *     responses:
 *       '200':
 *         description: Publicaciones guardadas obtenidas correctamente
 *       '401':
 *         $ref: '#/components/responses/Unauthorized'
 */
user_router.get(
    '/me/bookmarks',
    authMiddleware,
    requireLegalNotRejected,
    getMyBookmarks
)

/**
 * @openapi
 * /api/users/me/username:
 *   put:
 *     summary: Actualiza el username del usuario autenticado
 *     tags: [Users]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [username]
 *             properties:
 *               username:
 *                 type: string
 *                 example: juan_perez
 *     responses:
 *       '200':
 *         description: Username actualizado correctamente
 *       '400':
 *         $ref: '#/components/responses/BadRequest'
 *       '401':
 *         $ref: '#/components/responses/Unauthorized'
 *       '409':
 *         description: El username ya esta en uso
 */
user_router.put(
    '/me/username',
    authMiddleware,
    requireLegalNotRejected,
    updateMyUsername
)

/**
 * @openapi
 * /api/users/me:
 *   put:
 *     summary: Actualiza el nombre del usuario autenticado
 *     tags: [Users]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [nombre]
 *             properties:
 *               nombre:
 *                 type: string
 *                 minLength: 2
 *                 maxLength: 50
 *     responses:
 *       '200':
 *         description: Perfil actualizado correctamente
 *       '400':
 *         $ref: '#/components/responses/BadRequest'
 *       '401':
 *         $ref: '#/components/responses/Unauthorized'
 */
user_router.put(
    '/me',
    authMiddleware,
    requireLegalNotRejected,
    updateMe
)

user_router.put(
    '/me/preferences',
    authMiddleware,
    requireLegalNotRejected,
    updateMyPreferences
)

user_router.get(
    '/me/muted',
    authMiddleware,
    requireLegalNotRejected,
    getMutedUsers
)

user_router.post(
    '/:user_id/mute',
    authMiddleware,
    requireLegalNotRejected,
    interactionLimiter,
    muteUser
)

user_router.delete(
    '/:user_id/mute',
    authMiddleware,
    requireLegalNotRejected,
    interactionLimiter,
    unmuteUser
)

/**
 * @openapi
 * /api/users/me/avatar:
 *   post:
 *     summary: Sube o reemplaza la foto de perfil del usuario autenticado
 *     tags: [Users]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             required: [avatar]
 *             properties:
 *               avatar:
 *                 type: string
 *                 format: binary
 *     responses:
 *       '200':
 *         description: Avatar actualizado correctamente
 *       '400':
 *         $ref: '#/components/responses/BadRequest'
 *       '401':
 *         $ref: '#/components/responses/Unauthorized'
 *       '503':
 *         $ref: '#/components/responses/ServiceUnavailable'
 */
user_router.post(
    '/me/avatar',
    authMiddleware,
    requireLegalNotRejected,
    requireNoRestriction('no_upload_media'),
    uploadLimiter,
    uploadSingleImage('avatar'),
    uploadMyAvatar
)

/**
 * @openapi
 * /api/users/me/avatar:
 *   delete:
 *     summary: Elimina la foto de perfil del usuario autenticado
 *     tags: [Users]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       '200':
 *         description: Avatar eliminado correctamente
 *       '401':
 *         $ref: '#/components/responses/Unauthorized'
 */
user_router.delete(
    '/me/avatar',
    authMiddleware,
    requireLegalNotRejected,
    deleteMyAvatar
)

/**
 * @openapi
 * /api/users/{user_id}:
 *   get:
 *     summary: Trae los datos de un usuario por id
 *     description: >
 *       Devuelve el detalle de un usuario segun su ObjectId de MongoDB en formato publico
 *       (sin password ni campos sensibles). Requiere estar autenticado con JWT.
 *     tags: [Users]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/user_id'
 *     responses:
 *       '200':
 *         description: Usuario encontrado
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 ok:
 *                   type: boolean
 *                   example: true
 *                 status:
 *                   type: integer
 *                   example: 200
 *                 message:
 *                   type: string
 *                   example: Get user details successfully
 *                 data:
 *                   type: object
 *                   properties:
 *                     user:
 *                       $ref: '#/components/schemas/UserPublic'
 *             examples:
 *               usuario_encontrado:
 *                 summary: Detalle del usuario
 *                 value:
 *                   ok: true
 *                   status: 200
 *                   message: Get user details successfully
 *                   data:
 *                     user:
 *                       _id: 691f2a1b8c9d3e4f5a6b7c8d
 *                       nombre: Juan Perez
 *                       email: juan.perez@mail.com
 *                       fecha_creacion: 2026-11-17T12:00:00.000Z
 *                       activo: true
 *                       email_verificado: true
 *       '400':
 *         description: ID de usuario invalido o header Authorization ausente/malformado
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *       '401':
 *         $ref: '#/components/responses/Unauthorized'
 *       '404':
 *         description: Usuario no encontrado
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *             examples:
 *               no_encontrado:
 *                 summary: No existe un usuario con ese id
 *                 value:
 *                   ok: false
 *                   status: 404
 *                   message: User not found
 *       '500':
 *         $ref: '#/components/responses/InternalError'
 *       '503':
 *         $ref: '#/components/responses/ServiceUnavailable'
 */
user_router.get(
    '/:user_id',
    authMiddleware,
    requireLegalNotRejected,
    getUserById
)

/**
 * @openapi
 * /api/users/{user_id}/follow:
 *   post:
 *     summary: Sigue a otro usuario
 *     tags: [Follows]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/user_id'
 *     responses:
 *       '201':
 *         description: Ahora sigues a este usuario
 *       '400':
 *         $ref: '#/components/responses/BadRequest'
 *       '401':
 *         $ref: '#/components/responses/Unauthorized'
 *       '404':
 *         $ref: '#/components/responses/NotFound'
 */
user_router.post(
    '/:user_id/follow',
    authMiddleware,
    requireLegalNotRejected,
    requireNoRestriction('no_follow'),
    trackSuspiciousActivity('mass_following'),
    followUser
)

/**
 * @openapi
 * /api/users/{user_id}/follow:
 *   delete:
 *     summary: Deja de seguir a un usuario
 *     tags: [Follows]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/user_id'
 *     responses:
 *       '200':
 *         description: Has dejado de seguir a este usuario
 *       '400':
 *         $ref: '#/components/responses/BadRequest'
 *       '401':
 *         $ref: '#/components/responses/Unauthorized'
 *       '404':
 *         $ref: '#/components/responses/NotFound'
 */
user_router.delete(
    '/:user_id/follow',
    authMiddleware,
    requireLegalNotRejected,
    unfollowUser
)

/**
 * @openapi
 * /api/users/{user_id}/follow:
 *   get:
 *     summary: Consulta si el usuario autenticado sigue a otro usuario
 *     tags: [Follows]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/user_id'
 *     responses:
 *       '200':
 *         description: Estado de seguimiento obtenido correctamente
 *       '400':
 *         $ref: '#/components/responses/BadRequest'
 *       '401':
 *         $ref: '#/components/responses/Unauthorized'
 *       '404':
 *         $ref: '#/components/responses/NotFound'
 */
user_router.get(
    '/:user_id/follow',
    authMiddleware,
    requireLegalNotRejected,
    getFollowStatus
)

/**
 * @openapi
 * /api/users/{user_id}/followers:
 *   get:
 *     summary: Lista los seguidores de un usuario
 *     tags: [Follows]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/user_id'
 *     responses:
 *       '200':
 *         description: Seguidores obtenidos correctamente
 *       '400':
 *         $ref: '#/components/responses/BadRequest'
 *       '401':
 *         $ref: '#/components/responses/Unauthorized'
 *       '404':
 *         $ref: '#/components/responses/NotFound'
 */
user_router.get(
    '/:user_id/followers',
    authMiddleware,
    requireLegalNotRejected,
    getFollowers
)

/**
 * @openapi
 * /api/users/{user_id}/following:
 *   get:
 *     summary: Lista los usuarios que sigue un usuario
 *     tags: [Follows]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/user_id'
 *     responses:
 *       '200':
 *         description: Usuarios seguidos obtenidos correctamente
 *       '400':
 *         $ref: '#/components/responses/BadRequest'
 *       '401':
 *         $ref: '#/components/responses/Unauthorized'
 *       '404':
 *         $ref: '#/components/responses/NotFound'
 */
user_router.get(
    '/:user_id/following',
    authMiddleware,
    requireLegalNotRejected,
    getFollowing
)

/**
 * @openapi
 * /api/users/{user_id}/reposts:
 *   get:
 *     summary: Lista las publicaciones reposteadas por un usuario
 *     tags: [Reposts]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/user_id'
 *     responses:
 *       '200':
 *         description: Reposts del usuario obtenidos correctamente
 *       '400':
 *         $ref: '#/components/responses/BadRequest'
 *       '401':
 *         $ref: '#/components/responses/Unauthorized'
 *       '404':
 *         $ref: '#/components/responses/NotFound'
 */
user_router.get(
    '/me/blocked',
    authMiddleware,
    requireLegalNotRejected,
    getBlockedUsers
)

user_router.post(
    '/:user_id/block',
    authMiddleware,
    requireLegalNotRejected,
    interactionLimiter,
    blockUser
)

user_router.delete(
    '/:user_id/block',
    authMiddleware,
    requireLegalNotRejected,
    interactionLimiter,
    unblockUser
)

user_router.get(
    '/:user_id/reposts',
    authMiddleware,
    requireLegalNotRejected,
    getUserReposts
)

export default user_router
