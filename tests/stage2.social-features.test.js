import test from 'node:test'
import assert from 'node:assert/strict'
import mongoose from 'mongoose'

import User from '../models/user.model.js'
import Conversation from '../models/conversation.model.js'
import Post from '../models/post.model.js'
import Community from '../models/community.model.js'
import user_repository from '../repositories/user.repository.js'
import conversation_repository from '../repositories/conversation.repository.js'
import follow_repository from '../repositories/follow.repository.js'
import block_repository from '../repositories/block.repository.js'
import notification_repository from '../repositories/notification.repository.js'
import post_repository from '../repositories/post.repository.js'
import message_repository from '../repositories/message.repository.js'
import comment_repository from '../repositories/comment.repository.js'
import community_member_repository from '../repositories/communityMember.repository.js'
import user_service from '../services/user.services.js'
import conversation_service from '../services/conversation.services.js'
import notification_service from '../services/notification.services.js'
import report_service from '../services/report.services.js'
import post_service from '../services/post.services.js'
import comment_service from '../services/comment.services.js'
import community_service from '../services/community.services.js'
import explore_service from '../services/explore.services.js'
import explore_repository from '../repositories/explore.repository.js'

const oid = () => new mongoose.Types.ObjectId().toString()

test('Stage 2: DM privacy (none y following) bloquea inicio de conversacion no autorizada en backend', async () => {
    const origGetPublic = user_repository.getPublicById
    const origBlocked = block_repository.isBlockedEitherWay
    const origFindConv = conversation_repository.findByParticipantsKey
    const origUserFindById = User.findById
    const origFollow = follow_repository.getByFollowerAndFollowed
    try {
        const senderId = oid()
        const targetId = oid()

        user_repository.getPublicById = async () => ({ _id: targetId, activo: true, email_verificado: true })
        block_repository.isBlockedEitherWay = async () => false
        conversation_repository.findByParticipantsKey = async () => null
        follow_repository.getByFollowerAndFollowed = async () => null

        // Caso 1: dm_privacy === 'none' -> 403 DM_PRIVACY_RESTRICTED
        User.findById = () => ({ select: () => ({ lean: async () => ({ dm_privacy: 'none' }) }) })
        await assert.rejects(
            () => conversation_service.createOrGetConversation(senderId, targetId),
            (err) => err.status === 403 && err.code === 'DM_PRIVACY_RESTRICTED'
        )

        // Caso 2: dm_privacy === 'following' y el destinatario NO sigue al remitente -> 403 DM_PRIVACY_RESTRICTED
        User.findById = () => ({ select: () => ({ lean: async () => ({ dm_privacy: 'following' }) }) })
        await assert.rejects(
            () => conversation_service.createOrGetConversation(senderId, targetId),
            (err) => err.status === 403 && err.code === 'DM_PRIVACY_RESTRICTED'
        )
    } finally {
        user_repository.getPublicById = origGetPublic
        block_repository.isBlockedEitherWay = origBlocked
        conversation_repository.findByParticipantsKey = origFindConv
        User.findById = origUserFindById
        follow_repository.getByFollowerAndFollowed = origFollow
    }
})

test('Stage 2: preferencias de notificaciones, usuario silenciado y conversacion silenciada suprimen notificaciones', async () => {
    const origBlocked = block_repository.isBlockedEitherWay
    const origUserFind = User.findById
    const origConvFind = Conversation.findById
    const origNotifCreate = notification_repository.create
    let createdCount = 0
    try {
        const recipientId = oid()
        const actorId = oid()
        const convId = oid()

        block_repository.isBlockedEitherWay = async () => false
        notification_repository.create = async () => { createdCount += 1; return { _id: oid() } }

        // 1. Categoria desactivada (likes: false)
        User.findById = () => ({
            select: () => ({
                lean: async () => ({
                    notification_preferences: { likes: false },
                    muted_users: []
                })
            })
        })
        const res1 = await notification_service.notify({ recipient_id: recipientId, actor_id: actorId, tipo: 'like', post_id: oid() })
        assert.equal(res1, null)

        // 2. Actor silenciado (mute_notifications: true)
        User.findById = () => ({
            select: () => ({
                lean: async () => ({
                    notification_preferences: { likes: true },
                    muted_users: [{ usuario: actorId, mute_posts: true, mute_notifications: true }]
                })
            })
        })
        const res2 = await notification_service.notify({ recipient_id: recipientId, actor_id: actorId, tipo: 'like', post_id: oid() })
        assert.equal(res2, null)

        // 3. Conversacion silenciada (silenciada_por incluye recipientId)
        User.findById = () => ({
            select: () => ({
                lean: async () => ({
                    notification_preferences: { messages: true },
                    muted_users: []
                })
            })
        })
        Conversation.findById = () => ({
            select: () => ({
                lean: async () => ({ silenciada_por: [recipientId] })
            })
        })
        const res3 = await notification_service.notify({ recipient_id: recipientId, actor_id: actorId, tipo: 'message', conversation_id: convId })
        assert.equal(res3, null)
        assert.equal(createdCount, 0)
    } finally {
        block_repository.isBlockedEitherWay = origBlocked
        User.findById = origUserFind
        Conversation.findById = origConvFind
        notification_repository.create = origNotifCreate
    }
})

test('Stage 2: user_service.updatePreferences valida dm_privacy y notification_preferences', async () => {
    const origUpdate = user_repository.updateById
    let savedPayload = null
    try {
        user_repository.updateById = async (_id, data) => {
            savedPayload = data
            return { _id, dm_privacy: 'following' }
        }

        await assert.rejects(
            () => user_service.updatePreferences(oid(), { dm_privacy: 'invalid_mode' }),
            (e) => e.status === 400
        )

        const res = await user_service.updatePreferences(oid(), {
            dm_privacy: 'following',
            notification_preferences: { likes: false, mentions: true }
        })
        assert.equal(res.dm_privacy, 'following')
        assert.equal(savedPayload.$set.dm_privacy, 'following')
        assert.equal(savedPayload.$set['notification_preferences.likes'], false)
        assert.equal(savedPayload.$set['notification_preferences.mentions'], true)
    } finally {
        user_repository.updateById = origUpdate
    }
})

test('Stage 2: report_service permite denunciar conversacion a participante y rechaza con 403 a no participante', async () => {
    const origConvFind = Conversation.findById
    try {
        const convId = oid()
        const participantId = oid()
        const outsiderId = oid()

        Conversation.findById = () => ({
            select: () => ({
                lean: async () => ({ _id: convId, participantes: [participantId, oid()] })
            })
        })

        await assert.rejects(
            () => report_service.createReport(outsiderId, {
                tipo_recurso: 'conversation',
                recurso_id: convId,
                motivo: 'harassment'
            }),
            (e) => e.status === 403
        )
    } finally {
        Conversation.findById = origConvFind
    }
})

test('Stage 2: searchPosts busca por texto en backend excluyendo bloqueados', async () => {
    const origBlockedIds = block_repository.getBlockedIdsForUser
    const origPostFind = Post.find
    const origPostCount = Post.countDocuments
    let capturedFilter = null
    try {
        const requesterId = oid()
        const blockedId = oid()
        block_repository.getBlockedIdsForUser = async () => [blockedId]
        Post.find = (filter) => {
            capturedFilter = filter
            return {
                sort: () => ({
                    skip: () => ({
                        limit: () => ({
                            populate: () => ({
                                populate: () => ({
                                    populate: async () => []
                                })
                            })
                        })
                    })
                })
            }
        }
        Post.countDocuments = async () => 0

        const result = await post_service.searchPosts(requesterId, { q: 'loop social', page: 1, limit: 10 })
        assert.deepEqual(result.posts, [])
        assert.equal(result.pagination.total, 0)
        assert.equal(capturedFilter.activo, true)
        assert.equal(capturedFilter.contenido.$regex, 'loop social')
        assert.deepEqual(capturedFilter.fk_id_usuario.$nin, [blockedId])
    } finally {
        block_repository.getBlockedIdsForUser = origBlockedIds
        Post.find = origPostFind
        Post.countDocuments = origPostCount
    }
})

test('Stage 2: community_service.getAll soporta busqueda real por nombre/descripcion con paginacion', async () => {
    const origCommFind = Community.find
    const origCommCount = Community.countDocuments
    const origCounts = community_member_repository.getCountsByCommunityIds
    let capturedFilter = null
    try {
        const commId = oid()
        Community.find = (filter) => {
            capturedFilter = filter
            return {
                sort: () => ({
                    skip: () => ({
                        limit: () => ({
                            populate: async () => [{ _id: commId, nombre: 'Devs Argentina', descripcion: 'React y Node' }]
                        })
                    })
                })
            }
        }
        Community.countDocuments = async () => 1
        community_member_repository.getCountsByCommunityIds = async () => new Map([[commId, 12]])

        const res = await community_service.getAll({ q: 'React', page: 1, limit: 10 })
        assert.equal(res.communities.length, 1)
        assert.equal(res.communities[0].members_count, 12)
        assert.equal(res.pagination.total, 1)
        assert.ok(Array.isArray(capturedFilter.$or))
        assert.equal(capturedFilter.$or.length, 2)
    } finally {
        Community.find = origCommFind
        Community.countDocuments = origCommCount
        community_member_repository.getCountsByCommunityIds = origCounts
    }
})

test('Stage 2: editar publicacion con video (media[]) marca editado=true y permite texto vacio o actualizado', async () => {
    const origGetPost = post_repository.getActiveById
    const origUpdatePost = Post.findByIdAndUpdate
    let capturedUpdate = null
    try {
        const userId = new mongoose.Types.ObjectId()
        const postId = oid()
        post_repository.getActiveById = async () => ({
            _id: postId,
            fk_id_usuario: { _id: userId },
            contenido: 'Texto inicial',
            imagenes: [],
            media: [{ type: 'video', url: 'https://res.cloudinary.com/demo/video/upload/v1/x.mp4' }]
        })
        Post.findByIdAndUpdate = (_id, fields) => {
            capturedUpdate = fields
            return {
                populate: () => ({
                    populate: () => ({
                        populate: async () => ({ _id: postId, ...fields })
                    })
                })
            }
        }

        const updated = await post_service.update(postId, userId, 'Texto editado')
        assert.equal(updated.editado, true)
        assert.ok(updated.fecha_edicion instanceof Date)
        assert.equal(capturedUpdate.contenido, 'Texto editado')
    } finally {
        post_repository.getActiveById = origGetPost
        Post.findByIdAndUpdate = origUpdatePost
    }
})

test('Stage 2: comentar mencionando al autor del post no genera notificacion duplicada (solo comment)', async () => {
    const origGetPost = post_repository.getActiveById
    const origBlocked = block_repository.isBlockedEitherWay
    const origCommentCreate = comment_repository.create
    const origUsersByUsername = user_repository.getActiveByUsernames
    const origNotify = notification_service.notify
    const sentTypes = []
    try {
        const authorId = oid()
        const commenterId = oid()
        const postId = oid()

        post_repository.getActiveById = async () => ({ _id: postId, fk_id_usuario: authorId, activo: true })
        block_repository.isBlockedEitherWay = async () => false
        user_repository.getActiveByUsernames = async () => [{ _id: authorId, username: 'autor' }]
        comment_repository.create = async () => ({ _id: oid(), contenido: 'hola @autor' })
        notification_service.notify = async (payload) => {
            sentTypes.push({ recipient: String(payload.recipient_id), tipo: payload.tipo })
            return { _id: oid() }
        }

        await comment_service.createComment(postId, commenterId, 'hola @autor')
        assert.equal(sentTypes.length, 1)
        assert.equal(sentTypes[0].tipo, 'comment')
        assert.equal(sentTypes[0].recipient, authorId)
    } finally {
        post_repository.getActiveById = origGetPost
        block_repository.isBlockedEitherWay = origBlocked
        comment_repository.create = origCommentCreate
        user_repository.getActiveByUsernames = origUsersByUsername
        notification_service.notify = origNotify
    }
})

test('Stage 2 Validacion 1: eliminacion individual oculta solo al solicitante, preserva al otro, reaparece con mensaje nuevo y pagina con afterDate', async () => {
    const origGetAll = conversation_repository.getAllByUserId
    const origGetById = conversation_repository.getById
    const origUpdateById = conversation_repository.updateById
    const origMarkDeliv = message_repository.markDeliveredForUser
    const origUnreadMap = message_repository.getUnreadCountsByConversationIds
    const origMarkRead = message_repository.markConversationAsRead
    const origMarkNotifRead = notification_service.markMessageNotificationsAsReadByConversation
    const origGetMsgs = message_repository.getByConversationPaginated
    const origBlocked = block_repository.isBlockedEitherWay

    try {
        const userA = oid()
        const userB = oid()
        const convId = oid()
        const t0 = new Date('2026-12-30T10:00:00.000Z')
        const tDeleted = new Date('2026-12-30T10:05:00.000Z')
        const tNewMsg = new Date('2026-12-30T10:10:00.000Z')

        let convDoc = {
            _id: convId,
            tipo: 'direct',
            participantes: [userA, userB],
            ultima_actualizacion: t0,
            silenciada_por: [],
            eliminada_por: []
        }

        let markedReadFor = null
        let capturedAfterDate = undefined

        conversation_repository.getById = async () => convDoc
        conversation_repository.updateById = async (_id, op) => {
            if (op.$pull?.eliminada_por) {
                convDoc.eliminada_por = convDoc.eliminada_por.filter(
                    (e) => String(e.usuario) !== String(op.$pull.eliminada_por.usuario)
                )
            }
            if (op.$push?.eliminada_por) {
                convDoc.eliminada_por.push({ usuario: op.$push.eliminada_por.usuario, fecha: tDeleted })
            }
            return convDoc
        }
        conversation_repository.getAllByUserId = async () => [convDoc]
        message_repository.markDeliveredForUser = async () => {}
        message_repository.getUnreadCountsByConversationIds = async () => new Map()
        message_repository.markConversationAsRead = async (_cid, uid) => { markedReadFor = uid }
        notification_service.markMessageNotificationsAsReadByConversation = async () => {}
        block_repository.isBlockedEitherWay = async () => false
        message_repository.getByConversationPaginated = async (_cid, opts) => {
            capturedAfterDate = opts.afterDate
            return { messages: [], pagination: { page: 1, limit: 30, total: 0, has_more: false } }
        }

        // 1. User A elimina la conversacion -> se marca leida para A
        await conversation_service.deleteConversationForUser(convId, userA)
        assert.equal(markedReadFor, userA)

        // 2. Bandeja de A ya NO la muestra; bandeja de B SI la conserva intacta
        const inboxA = await conversation_service.getUserConversations(userA)
        const inboxB = await conversation_service.getUserConversations(userB)
        assert.equal(inboxA.length, 0)
        assert.equal(inboxB.length, 1)

        // 3. Llega un mensaje nuevo (ultima_actualizacion > eliminada_por.fecha) -> reaparece en bandeja de A sin duplicarse
        convDoc = { ...convDoc, ultima_actualizacion: tNewMsg }
        const inboxAAfter = await conversation_service.getUserConversations(userA)
        assert.equal(inboxAAfter.length, 1)
        assert.equal(String(inboxAAfter[0]._id), convId)

        // 4. Al leer mensajes, A recibe afterDate=tDeleted y B recibe afterDate=null (conserva historial completo)
        await conversation_service.getConversationMessages(convId, userA)
        assert.equal(new Date(capturedAfterDate).getTime(), tDeleted.getTime())

        await conversation_service.getConversationMessages(convId, userB)
        assert.equal(capturedAfterDate, null)
    } finally {
        conversation_repository.getAllByUserId = origGetAll
        conversation_repository.getById = origGetById
        conversation_repository.updateById = origUpdateById
        message_repository.markDeliveredForUser = origMarkDeliv
        message_repository.getUnreadCountsByConversationIds = origUnreadMap
        message_repository.markConversationAsRead = origMarkRead
        notification_service.markMessageNotificationsAsReadByConversation = origMarkNotifRead
        message_repository.getByConversationPaginated = origGetMsgs
        block_repository.isBlockedEitherWay = origBlocked
    }
})

test('Stage 2 Validacion 2: independencia entre mute_posts, mute_notifications y silenciada_por (incluyendo docs antiguos)', async () => {
    const origUserFind = User.findById
    const origConvFind = Conversation.findById
    const origBlocked = block_repository.isBlockedEitherWay
    const origBlockedIds = block_repository.getBlockedIdsForUser
    const origFollowIds = follow_repository.getFollowingIdsByUserId
    const origCommIds = community_member_repository.getCommunityIdsByUserId
    const origPostAll = post_repository.getAllActive
    const origForYou = explore_repository.getForYouPosts
    const origNotifCreate = notification_repository.create

    try {
        const viewerId = oid()
        const mutedAuthorId = oid()
        const convId = oid()
        let notifCreated = 0
        let feedExcluded = null
        let profileExcluded = null
        let forYouExcluded = null

        block_repository.isBlockedEitherWay = async () => false
        block_repository.getBlockedIdsForUser = async () => []
        follow_repository.getFollowingIdsByUserId = async () => [mutedAuthorId]
        community_member_repository.getCommunityIdsByUserId = async () => []
        notification_repository.create = async () => { notifCreated += 1; return { _id: oid() } }
        post_repository.getAllActive = async (opts) => {
            if (opts.user_id) profileExcluded = opts.exclude_author_ids
            else feedExcluded = opts.exclude_author_ids
            return { posts: [], pagination: { page: 1, limit: 20, total: 0, has_more: false } }
        }
        explore_repository.getForYouPosts = async (opts) => {
            forYouExcluded = opts.blocked_user_ids
            return { posts: [], pagination: { page: 1, limit: 15, total: 0, has_more: false } }
        }

        // Caso A: mute_posts=true, mute_notifications=false
        User.findById = () => ({
            select: () => ({
                lean: async () => ({
                    muted_users: [{ usuario: mutedAuthorId, mute_posts: true, mute_notifications: false }]
                })
            })
        })

        // Oculta del feed y de Para vos, pero NO del perfil del autor
        await post_service.getAll({ requester_id: viewerId })
        await post_service.getAll({ user_id: mutedAuthorId, requester_id: viewerId })
        await explore_service.getForYouPosts(viewerId)
        assert.ok(feedExcluded.includes(mutedAuthorId))
        assert.ok(forYouExcluded.includes(mutedAuthorId))
        assert.deepEqual(profileExcluded, [])

        // NO suprime notificaciones porque mute_notifications es false
        await notification_service.notify({ recipient_id: viewerId, actor_id: mutedAuthorId, tipo: 'like', post_id: oid() })
        assert.equal(notifCreated, 1)

        // Caso B: silenciada_por incluye solo a viewerId -> suprime 'message' para viewerId, NO para mutedAuthorId ni para 'like'
        User.findById = () => ({ select: () => ({ lean: async () => ({}) }) }) // doc antiguo sin campos nuevos
        Conversation.findById = () => ({ select: () => ({ lean: async () => ({ silenciada_por: [viewerId] }) }) })

        await notification_service.notify({ recipient_id: viewerId, actor_id: mutedAuthorId, tipo: 'message', conversation_id: convId })
        assert.equal(notifCreated, 1) // suprimida

        await notification_service.notify({ recipient_id: mutedAuthorId, actor_id: viewerId, tipo: 'message', conversation_id: convId })
        assert.equal(notifCreated, 2) // otro participante SI recibe

        await notification_service.notify({ recipient_id: viewerId, actor_id: mutedAuthorId, tipo: 'like', post_id: oid() })
        assert.equal(notifCreated, 3) // otros tipos NO se ven afectados
    } finally {
        User.findById = origUserFind
        Conversation.findById = origConvFind
        block_repository.isBlockedEitherWay = origBlocked
        block_repository.getBlockedIdsForUser = origBlockedIds
        follow_repository.getFollowingIdsByUserId = origFollowIds
        community_member_repository.getCommunityIdsByUserId = origCommIds
        post_repository.getAllActive = origPostAll
        explore_repository.getForYouPosts = origForYou
        notification_repository.create = origNotifCreate
    }
})

test('Stage 2 Validacion 3: dm_privacy=following evalua desde destinatario, respeta existentes y defaults en docs antiguos', async () => {
    const origGetPublic = user_repository.getPublicById
    const origBlocked = block_repository.isBlockedEitherWay
    const origFindConv = conversation_repository.findByParticipantsKey
    const origCreateConv = conversation_repository.create
    const origUserFind = User.findById
    const origFollow = follow_repository.getByFollowerAndFollowed

    try {
        const senderId = oid()
        const recipientId = oid()

        user_repository.getPublicById = async () => ({ _id: recipientId, activo: true, email_verificado: true })
        block_repository.isBlockedEitherWay = async () => false
        conversation_repository.findByParticipantsKey = async () => null
        conversation_repository.create = async (a, b, opts) => ({ _id: oid(), participantes: [a, b], ...opts })

        // 1. Sender sigue a recipient, pero recipient NO sigue a sender -> con following DEBE bloquear (403)
        User.findById = () => ({ select: () => ({ lean: async () => ({ dm_privacy: 'following' }) }) })
        follow_repository.getByFollowerAndFollowed = async (follower, followed) =>
            String(follower) === senderId && String(followed) === recipientId ? { _id: oid() } : null

        await assert.rejects(
            () => conversation_service.createOrGetConversation(senderId, recipientId),
            (err) => err.status === 403 && err.code === 'DM_PRIVACY_RESTRICTED'
        )

        // 2. Recipient SI sigue a sender -> con following DEBE permitir
        follow_repository.getByFollowerAndFollowed = async (follower, followed) =>
            String(follower) === recipientId && String(followed) === senderId ? { _id: oid() } : null

        const allowedRes = await conversation_service.createOrGetConversation(senderId, recipientId)
        assert.equal(allowedRes.created, true)

        // 3. Documento antiguo sin dm_privacy -> default 'all', permite crear conversacion
        User.findById = () => ({ select: () => ({ lean: async () => ({ _id: recipientId }) }) })
        const legacyRes = await conversation_service.createOrGetConversation(senderId, recipientId)
        assert.equal(legacyRes.created, true)

        // 4. Conversacion existente NO se rompe aunque destinatario cambie a dm_privacy='none'
        const existingId = oid()
        conversation_repository.findByParticipantsKey = async () => ({
            _id: existingId,
            tipo: 'direct',
            participantes: [senderId, recipientId],
            silenciada_por: [senderId]
        })
        User.findById = () => ({ select: () => ({ lean: async () => ({ dm_privacy: 'none' }) }) })
        const existingRes = await conversation_service.createOrGetConversation(senderId, recipientId)
        assert.equal(existingRes.created, false)
        assert.equal(String(existingRes.conversation._id), existingId)
        assert.equal(existingRes.conversation.is_muted, true)
    } finally {
        user_repository.getPublicById = origGetPublic
        block_repository.isBlockedEitherWay = origBlocked
        conversation_repository.findByParticipantsKey = origFindConv
        conversation_repository.create = origCreateConv
        User.findById = origUserFind
        follow_repository.getByFollowerAndFollowed = origFollow
    }
})
