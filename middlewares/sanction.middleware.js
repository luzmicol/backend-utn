import Sanction from '../models/sanction.model.js'
import User from '../models/user.model.js'
import ServerError from '../utils/error.util.js'

const DELETED_EMAIL_REGEX = /@deleted\.loop\.invalid$/i

const RESTRICTION_MESSAGES = {
    no_post: 'Tu cuenta tiene una restriccion activa que impide crear publicaciones',
    no_comment: 'Tu cuenta tiene una restriccion activa que impide comentar',
    no_message: 'Tu cuenta tiene una restriccion activa que impide enviar mensajes',
    no_create_community: 'Tu cuenta tiene una restriccion activa que impide crear comunidades',
    no_invite: 'Tu cuenta tiene una restriccion activa que impide invitar usuarios',
    no_follow: 'Tu cuenta tiene una restriccion activa que impide seguir cuentas',
    no_react: 'Tu cuenta tiene una restriccion activa que impide reaccionar a publicaciones',
    no_upload_media: 'Tu cuenta tiene una restriccion activa que impide subir archivos multimedia'
}

/**
 * Expira de forma idempotente las sanciones temporales vencidas de un usuario
 * y reactiva la cuenta si ya no posee ninguna suspension activa (sin reactivar cuentas anonimizadas/eliminadas).
 * Disenado para entornos serverless (Vercel) sin depender de cron jobs residentes.
 */
export async function expireUserSanctions(userId, now = new Date()) {
    const result = await Sanction.updateMany(
        {
            fk_id_usuario: userId,
            estado: 'active',
            fecha_vencimiento: { $ne: null, $lte: now }
        },
        {
            $set: { estado: 'expired' },
            $push: {
                historial_cambios: {
                    accion: 'auto_expired',
                    actor_id: null,
                    nota: 'Sancion expirada automaticamente al cumplirse su vencimiento',
                    fecha: now
                }
            }
        }
    )

    const expiredCount = result?.modifiedCount ?? 0
    if (expiredCount > 0) {
        const remainingSuspension = await Sanction.findOne({
            fk_id_usuario: userId,
            estado: 'active',
            tipo: { $in: ['temp_suspension', 'perm_suspension'] },
            $or: [
                { fecha_vencimiento: null },
                { fecha_vencimiento: { $gt: now } }
            ]
        })
            .select('_id')
            .lean()

        if (!remainingSuspension) {
            // Reactiva la cuenta UNICAMENTE si la causa de inactivacion fue exclusivamente
            // una suspension temporal (nunca levanta admin_deactivation, perm_suspension ni self_deleted).
            await User.updateOne(
                {
                    _id: userId,
                    activo: false,
                    inactivation_reason: 'temp_suspension',
                    email: { $not: DELETED_EMAIL_REGEX }
                },
                { $set: { activo: true, inactivation_reason: null } }
            )
        }
    }

    return { expiredCount }
}

/**
 * Verifica si un usuario tiene una suspension temporal o permanente activa.
 * Expira primero sanciones vencidas (y reactiva la cuenta si correspondia).
 */
export async function getActiveSuspension(userId, now = new Date()) {
    await expireUserSanctions(userId, now)

    const activeSuspension = await Sanction.findOne({
        fk_id_usuario: userId,
        estado: 'active',
        tipo: { $in: ['temp_suspension', 'perm_suspension'] },
        $or: [
            { fecha_vencimiento: null },
            { fecha_vencimiento: { $gt: now } }
        ]
    })
        .select('_id tipo motivo fecha_vencimiento apelable')
        .lean()

    return activeSuspension || null
}

/**
 * Verifica si un usuario tiene una restriccion o suspension activa para una accion dada.
 */
export async function checkUserRestriction(userId, restrictionKey, now = new Date()) {
    await expireUserSanctions(userId, now)

    const activeSanction = await Sanction.findOne({
        fk_id_usuario: userId,
        estado: 'active',
        $and: [
            {
                $or: [
                    { fecha_vencimiento: null },
                    { fecha_vencimiento: { $gt: now } }
                ]
            },
            {
                $or: [
                    { tipo: { $in: ['temp_suspension', 'perm_suspension'] } },
                    { restricciones: restrictionKey }
                ]
            }
        ]
    })
        .select('tipo restricciones motivo fecha_vencimiento')
        .lean()

    return activeSanction
}

/**
 * Middleware Express que aplica sanciones reales en backend.
 * No alcanza con ocultar botones en frontend: valida directamente contra MongoDB.
 */
export function requireNoRestriction(restrictionKey) {
    return async function sanctionEnforcementMiddleware(request, _response, next) {
        try {
            if (!request.user?.id) {
                return next(new ServerError('Authentication required', 401))
            }

            const sanction = await checkUserRestriction(request.user.id, restrictionKey)
            if (sanction) {
                const msg =
                    sanction.tipo === 'temp_suspension' || sanction.tipo === 'perm_suspension'
                        ? 'Tu cuenta se encuentra suspendida y no puede realizar esta accion'
                        : RESTRICTION_MESSAGES[restrictionKey] || 'Tu cuenta tiene una restriccion activa'
                return next(new ServerError(msg, 403))
            }

            return next()
        } catch (error) {
            return next(error)
        }
    }
}

export default requireNoRestriction
