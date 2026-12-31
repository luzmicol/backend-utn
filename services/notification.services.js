import mongoose from "mongoose"
import User from "../models/user.model.js"
import Conversation from "../models/conversation.model.js"
import notification_repository from "../repositories/notification.repository.js"
import block_repository from "../repositories/block.repository.js"
import { emitToUser } from "../config/socket.config.js"
import ServerError from "../utils/error.util.js"

const TYPE_TO_PREF_KEY = {
    like: 'likes',
    comment: 'comments',
    mention: 'mentions',
    follow: 'follows',
    message: 'messages',
    repost: 'reposts'
}

async function notify({
    recipient_id,
    actor_id,
    tipo,
    post_id = null,
    comment_id = null,
    conversation_id = null,
    message_id = null,
    report_id = null,
    titulo = '',
    mensaje = '',
    url_destino = '',
    allow_self = false
}) {
    if (!recipient_id || !actor_id) return null
    if (!allow_self && String(recipient_id) === String(actor_id)) return null

    const isModerationNotif = String(tipo || '').startsWith('moderation_')
    if (!isModerationNotif) {
        try {
            const blocked = await block_repository.isBlockedEitherWay(recipient_id, actor_id)
            if (blocked) return null
        } catch {
            // Si falla la comprobacion, no bloquear la ruta principal
        }

        // Respetar preferencias de notificaciones in-app y usuarios silenciados del destinatario
        try {
            const recipientPrefs = await User.findById(recipient_id)
                .select('notification_preferences muted_users')
                .lean()

            const prefKey = TYPE_TO_PREF_KEY[tipo]
            if (prefKey && recipientPrefs?.notification_preferences?.[prefKey] === false) {
                return null
            }

            if (Array.isArray(recipientPrefs?.muted_users) && recipientPrefs.muted_users.length > 0) {
                const isActorMuted = recipientPrefs.muted_users.some(
                    (entry) =>
                        String(entry?.usuario) === String(actor_id) &&
                        entry?.mute_notifications !== false
                )
                if (isActorMuted) return null
            }

            if (tipo === 'message' && conversation_id) {
                const conv = await Conversation.findById(conversation_id)
                    .select('silenciada_por')
                    .lean()
                const isConvMuted = Array.isArray(conv?.silenciada_por) && conv.silenciada_por.some(
                    (uid) => String(uid) === String(recipient_id)
                )
                if (isConvMuted) return null
            }
        } catch {
            // No interrumpir flujo principal si falla la lectura de preferencias
        }
    }

    try {
        const created = await notification_repository.create({
            recipient_id,
            actor_id,
            tipo,
            post_id,
            comment_id,
            conversation_id,
            message_id,
            report_id,
            titulo,
            mensaje,
            url_destino
        })
        if (created) {
            emitToUser(String(recipient_id), 'notification:new', {
                notification_id: String(created._id),
                tipo
            })
        }
        return created
    } catch (error) {
        console.error('[Notification] Error creando notificacion:', error?.message || error)
        return null
    }
}

async function notifyMentions({
    actor_id,
    menciones = [],
    post_id = null,
    comment_id = null,
    exclude_recipient_ids = []
}) {
    if (!Array.isArray(menciones) || menciones.length === 0) return

    const notifiedIds = new Set(
        Array.isArray(exclude_recipient_ids) ? exclude_recipient_ids.map(String) : []
    )

    for (const item of menciones) {
        const targetId = item?.fk_id_usuario?._id || item?.fk_id_usuario
        if (!targetId) continue
        const targetStr = String(targetId)
        if (targetStr === String(actor_id) || notifiedIds.has(targetStr)) continue

        notifiedIds.add(targetStr)
        await notify({
            recipient_id: targetId,
            actor_id,
            tipo: 'mention',
            post_id,
            comment_id
        })
    }
}

async function getMyNotifications(user_id, { page, limit } = {}) {
    return await notification_repository.getPaginatedByRecipient(user_id, { page, limit })
}

async function getUnreadCount(user_id) {
    const unread_count = await notification_repository.countUnreadByRecipient(user_id)
    return { unread_count }
}

async function markAsRead(notification_id, user_id) {
    if (!mongoose.Types.ObjectId.isValid(notification_id)) {
        throw new ServerError("Notification id invalido", 400)
    }

    const updated = await notification_repository.markAsReadByIdAndRecipient(
        notification_id,
        user_id
    )

    if (!updated) {
        throw new ServerError("Notificacion no encontrada", 404)
    }

    return updated
}

async function markAllAsRead(user_id) {
    await notification_repository.markAllAsReadByRecipient(user_id)
    return { unread_count: 0 }
}

async function deleteNotification(notification_id, user_id) {
    if (!mongoose.Types.ObjectId.isValid(notification_id)) {
        throw new ServerError("Notification id invalido", 400)
    }

    const deleted = await notification_repository.deleteByIdAndRecipient(
        notification_id,
        user_id
    )

    if (!deleted) {
        throw new ServerError("Notificacion no encontrada", 404)
    }

    return deleted
}

async function deleteAllNotifications(user_id) {
    const result = await notification_repository.deleteAllByRecipient(user_id)
    return {
        deleted_count: result?.deletedCount ?? 0,
        unread_count: 0
    }
}

const notification_service = {
    notify,
    notifyMentions,
    getMyNotifications,
    getUnreadCount,
    markAsRead,
    markAllAsRead,
    markMessageNotificationsAsReadByConversation: (conversation_id, user_id) =>
        notification_repository.markMessageNotificationsAsReadByConversation(conversation_id, user_id),
    deleteNotification,
    deleteAllNotifications,
    deleteByPostId: (post_id) => notification_repository.deleteByPostId(post_id),
    deleteByPostIds: (post_ids) => notification_repository.deleteByPostIds(post_ids),
    deleteByCommentId: (comment_id) => notification_repository.deleteByCommentId(comment_id),
    deleteByMessageId: (message_id) => notification_repository.deleteByMessageId(message_id),
    deleteByActorAndPostAndType: (actor_id, post_id, tipo) =>
        notification_repository.deleteByActorAndPostAndType(actor_id, post_id, tipo),
    deleteByActorAndRecipientAndType: (actor_id, recipient_id, tipo) =>
        notification_repository.deleteByActorAndRecipientAndType(actor_id, recipient_id, tipo)
}

export default notification_service
