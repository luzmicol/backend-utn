import test from 'node:test'
import assert from 'node:assert/strict'
import mongoose from 'mongoose'

import explore_service, { invalidateTrendingCache } from '../services/explore.services.js'
import explore_repository from '../repositories/explore.repository.js'
import conversation_service from '../services/conversation.services.js'
import conversation_repository from '../repositories/conversation.repository.js'
import message_repository from '../repositories/message.repository.js'
import follow_service from '../services/follow.services.js'
import block_repository from '../repositories/block.repository.js'
import user_repository from '../repositories/user.repository.js'
import post_service from '../services/post.services.js'
import post_repository from '../repositories/post.repository.js'
import like_repository from '../repositories/like.repository.js'
import comment_repository from '../repositories/comment.repository.js'
import repost_repository from '../repositories/repost.repository.js'
import bookmark_repository from '../repositories/bookmark.repository.js'
import community_repository from '../repositories/community.repository.js'
import notification_service from '../services/notification.services.js'
import storage_service from '../services/storage.services.js'
import { setRedisFetchForTests, resetRedisCircuitForTests } from '../config/redis.config.js'

test('Explore trending cache: reutiliza caché en memoria y se invalida con invalidateTrendingCache()', async () => {
    const origTrending = explore_repository.getTrendingPosts
    const prevUrl = process.env.UPSTASH_REDIS_REST_URL
    const prevToken = process.env.UPSTASH_REDIS_REST_TOKEN
    const prevKvUrl = process.env.KV_REST_API_URL
    const prevKvToken = process.env.KV_REST_API_TOKEN
    delete process.env.UPSTASH_REDIS_REST_URL
    delete process.env.UPSTASH_REDIS_REST_TOKEN
    delete process.env.KV_REST_API_URL
    delete process.env.KV_REST_API_TOKEN
    invalidateTrendingCache()

    let dbCalls = 0
    explore_repository.getTrendingPosts = async ({ page, limit }) => {
        dbCalls += 1
        return { posts: [{ _id: `p-${dbCalls}` }], pagination: { page, limit, total: 1, has_more: false } }
    }

    try {
        const first = await explore_service.getTrendingPosts({ page: 1, limit: 15 })
        const second = await explore_service.getTrendingPosts({ page: 1, limit: 15 })
        assert.equal(dbCalls, 1)
        assert.deepEqual(first, second)

        invalidateTrendingCache()
        const third = await explore_service.getTrendingPosts({ page: 1, limit: 15 })
        assert.equal(dbCalls, 2)
        assert.equal(third.posts[0]._id, 'p-2')
    } finally {
        explore_repository.getTrendingPosts = origTrending
        invalidateTrendingCache()
        if (prevUrl !== undefined) process.env.UPSTASH_REDIS_REST_URL = prevUrl
        if (prevToken !== undefined) process.env.UPSTASH_REDIS_REST_TOKEN = prevToken
        if (prevKvUrl !== undefined) process.env.KV_REST_API_URL = prevKvUrl
        if (prevKvToken !== undefined) process.env.KV_REST_API_TOKEN = prevKvToken
    }
})

test('Explore trending cache con Redis mockeado: lee de Redis sin golpear MongoDB', async () => {
    const origTrending = explore_repository.getTrendingPosts
    const prevUrl = process.env.UPSTASH_REDIS_REST_URL
    const prevToken = process.env.UPSTASH_REDIS_REST_TOKEN
    process.env.UPSTASH_REDIS_REST_URL = 'https://mock-upstash.example.com'
    process.env.UPSTASH_REDIS_REST_TOKEN = 'mock-token'
    resetRedisCircuitForTests()

    let dbCalls = 0
    explore_repository.getTrendingPosts = async () => {
        dbCalls += 1
        return { posts: [], pagination: { page: 1, limit: 15, total: 0, has_more: false } }
    }

    const cachedPayload = JSON.stringify({
        posts: [{ _id: 'from-redis' }],
        pagination: { page: 1, limit: 15, total: 1, has_more: false }
    })

    setRedisFetchForTests(async (_url, opts) => {
        const cmd = JSON.parse(opts.body)
        if (cmd[0] === 'GET' && cmd[1].endsWith(':ver')) {
            return { ok: true, status: 200, async json() { return { result: '3' } } }
        }
        return { ok: true, status: 200, async json() { return { result: cachedPayload } } }
    })

    try {
        const res = await explore_service.getTrendingPosts({ page: 1, limit: 15 })
        assert.equal(dbCalls, 0)
        assert.equal(res.posts[0]._id, 'from-redis')
    } finally {
        explore_repository.getTrendingPosts = origTrending
        setRedisFetchForTests(null)
        resetRedisCircuitForTests()
        if (prevUrl === undefined) delete process.env.UPSTASH_REDIS_REST_URL
        else process.env.UPSTASH_REDIS_REST_URL = prevUrl
        if (prevToken === undefined) delete process.env.UPSTASH_REDIS_REST_TOKEN
        else process.env.UPSTASH_REDIS_REST_TOKEN = prevToken
    }
})

test('Mensajería getUnreadCount: no ejecuta markDeliveredForUser cuando unreadCount === 0, sí cuando > 0', async () => {
    const origGetIds = conversation_repository.getIdsByUserId
    const origCount = message_repository.countUnreadByConversationIds
    const origMark = message_repository.markDeliveredForUser

    let markCalls = 0
    conversation_repository.getIdsByUserId = async () => ['conv-1']
    message_repository.markDeliveredForUser = async () => { markCalls += 1 }

    try {
        message_repository.countUnreadByConversationIds = async () => 0
        const countZero = await conversation_service.getUnreadCount('user-1')
        assert.equal(countZero, 0)
        assert.equal(markCalls, 0)

        message_repository.countUnreadByConversationIds = async () => 3
        const countThree = await conversation_service.getUnreadCount('user-1')
        assert.equal(countThree, 3)
        assert.equal(markCalls, 1)
    } finally {
        conversation_repository.getIdsByUserId = origGetIds
        message_repository.countUnreadByConversationIds = origCount
        message_repository.markDeliveredForUser = origMark
    }
})

test('Bloqueo en followUser: rechaza con 403 si existe bloqueo bidireccional', async () => {
    const origGetPublic = user_repository.getPublicById
    const origIsBlocked = block_repository.isBlockedEitherWay

    const userA = new mongoose.Types.ObjectId().toString()
    const userB = new mongoose.Types.ObjectId().toString()

    user_repository.getPublicById = async () => ({ _id: userB, activo: true, email_verificado: true })
    block_repository.isBlockedEitherWay = async () => true

    try {
        await assert.rejects(() => follow_service.followUser(userA, userB), { status: 403 })
    } finally {
        user_repository.getPublicById = origGetPublic
        block_repository.isBlockedEitherWay = origIsBlocked
    }
})

test('Eliminación de post: borra todas las imágenes no referenciadas y preserva las compartidas', async () => {
    const origGetActive = post_repository.getActiveById
    const origSoftDelete = post_repository.softDeleteById
    const origGetRefs = post_repository.getReferencedImageUrls
    const origLikeDel = like_repository.deleteByPostId
    const origCommentDel = comment_repository.softDeleteByPostId
    const origRepostDel = repost_repository.deleteByPostId
    const origBookmarkDel = bookmark_repository.deleteByPostId
    const origPinClear = community_repository.clearPinnedPostByPostId
    const origNotifDel = notification_service.deleteByPostId
    const origBlobDel = storage_service.deleteImageByUrl

    const userId = new mongoose.Types.ObjectId()
    const postId = new mongoose.Types.ObjectId().toString()
    const deletedUrls = []

    post_repository.getActiveById = async () => ({
        _id: postId,
        fk_id_usuario: { _id: userId },
        imagen_url: 'https://blob.test/img1.webp',
        imagenes: [
            { url: 'https://blob.test/img1.webp' },
            { url: 'https://blob.test/img2.webp' },
            { url: 'https://blob.test/shared.webp' }
        ]
    })
    post_repository.softDeleteById = async () => ({ _id: postId, activo: false })
    post_repository.getReferencedImageUrls = async () => new Set(['https://blob.test/shared.webp'])
    like_repository.deleteByPostId = async () => {}
    comment_repository.softDeleteByPostId = async () => {}
    repost_repository.deleteByPostId = async () => {}
    bookmark_repository.deleteByPostId = async () => {}
    community_repository.clearPinnedPostByPostId = async () => {}
    notification_service.deleteByPostId = async () => {}
    storage_service.deleteImageByUrl = async (url) => { deletedUrls.push(url) }

    try {
        await post_service.remove(postId, userId.toString())
        assert.deepEqual(deletedUrls.sort(), [
            'https://blob.test/img1.webp',
            'https://blob.test/img2.webp'
        ])
    } finally {
        post_repository.getActiveById = origGetActive
        post_repository.softDeleteById = origSoftDelete
        post_repository.getReferencedImageUrls = origGetRefs
        like_repository.deleteByPostId = origLikeDel
        comment_repository.softDeleteByPostId = origCommentDel
        repost_repository.deleteByPostId = origRepostDel
        bookmark_repository.deleteByPostId = origBookmarkDel
        community_repository.clearPinnedPostByPostId = origPinClear
        notification_service.deleteByPostId = origNotifDel
        storage_service.deleteImageByUrl = origBlobDel
    }
})
