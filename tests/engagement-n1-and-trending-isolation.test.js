import test from 'node:test'
import assert from 'node:assert/strict'
import mongoose from 'mongoose'

import explore_service, { invalidateTrendingCache } from '../services/explore.services.js'
import explore_repository from '../repositories/explore.repository.js'
import follow_repository from '../repositories/follow.repository.js'
import post_service from '../services/post.services.js'
import post_repository from '../repositories/post.repository.js'
import repost_service from '../services/repost.services.js'
import repost_repository from '../repositories/repost.repository.js'
import like_repository from '../repositories/like.repository.js'
import bookmark_repository from '../repositories/bookmark.repository.js'
import block_service from '../services/block.services.js'
import User from '../models/user.model.js'

const USER_A = new mongoose.Types.ObjectId().toString()
const USER_B = new mongoose.Types.ObjectId().toString()
const AUTHOR_1 = new mongoose.Types.ObjectId().toString()
const AUTHOR_2 = new mongoose.Types.ObjectId().toString()
const POST_1 = new mongoose.Types.ObjectId().toString()
const POST_2 = new mongoose.Types.ObjectId().toString()

test('Etapa 1: explore_service.getForYouPosts enriquece engagement en lote (sin N+1)', async () => {
    const origFollow = follow_repository.getFollowingIdsByUserId
    const origBlocked = block_service.getBlockedIdSet
    const origUserFindById = User.findById
    const origForYou = explore_repository.getForYouPosts
    const origLikes = like_repository.getSummaryByPostIds
    const origReposts = repost_repository.getSummaryByPostIds
    const origBookmarks = bookmark_repository.getBookmarkedPostIdsByUser

    let likeSummaryCalls = 0
    let repostSummaryCalls = 0
    let bookmarkCalls = 0

    follow_repository.getFollowingIdsByUserId = async () => [AUTHOR_1]
    block_service.getBlockedIdSet = async () => new Set()
    User.findById = () => ({
        select() { return this },
        lean: async () => ({ muted_users: [] })
    })
    explore_repository.getForYouPosts = async ({ page, limit }) => ({
        posts: [
            { _id: POST_1, contenido: 'Post 1', fk_id_usuario: { _id: AUTHOR_1, nombre: 'Autor 1' } },
            { _id: POST_2, contenido: 'Post 2', fk_id_usuario: { _id: AUTHOR_2, nombre: 'Autor 2' } }
        ],
        pagination: { page, limit, total: 2, has_more: false }
    })
    like_repository.getSummaryByPostIds = async (ids, reqId) => {
        likeSummaryCalls += 1
        assert.equal(ids.length, 2)
        assert.equal(String(reqId), USER_A)
        return new Map([
            [POST_1, { likes_count: 7, liked_by_me: true }],
            [POST_2, { likes_count: 2, liked_by_me: false }]
        ])
    }
    repost_repository.getSummaryByPostIds = async (ids) => {
        repostSummaryCalls += 1
        assert.equal(ids.length, 2)
        return new Map([
            [POST_1, { reposts_count: 3, reposted_by_me: false, latest_repost_by: { _id: AUTHOR_2, nombre: 'Autor 2' } }],
            [POST_2, { reposts_count: 1, reposted_by_me: true, latest_repost_by: { _id: USER_A, nombre: 'User A' } }]
        ])
    }
    bookmark_repository.getBookmarkedPostIdsByUser = async (_uid, ids) => {
        bookmarkCalls += 1
        assert.equal(ids.length, 2)
        return new Set([POST_2])
    }

    try {
        const res = await explore_service.getForYouPosts(USER_A, { page: 1, limit: 15 })
        assert.equal(likeSummaryCalls, 1)
        assert.equal(repostSummaryCalls, 1)
        assert.equal(bookmarkCalls, 1)

        assert.equal(res.posts.length, 2)
        assert.equal(res.posts[0].likes_count, 7)
        assert.equal(res.posts[0].liked_by_me, true)
        assert.equal(res.posts[0].reposts_count, 3)
        assert.equal(res.posts[0].reposted_by_me, false)
        assert.equal(res.posts[0].latest_repost_by.nombre, 'Autor 2')
        assert.equal(res.posts[0].is_bookmarked, false)

        assert.equal(res.posts[1].likes_count, 2)
        assert.equal(res.posts[1].liked_by_me, false)
        assert.equal(res.posts[1].reposted_by_me, true)
        assert.equal(res.posts[1].is_bookmarked, true)
    } finally {
        follow_repository.getFollowingIdsByUserId = origFollow
        block_service.getBlockedIdSet = origBlocked
        User.findById = origUserFindById
        explore_repository.getForYouPosts = origForYou
        like_repository.getSummaryByPostIds = origLikes
        repost_repository.getSummaryByPostIds = origReposts
        bookmark_repository.getBookmarkedPostIdsByUser = origBookmarks
    }
})

test('Etapa 1: repost_service.getUserReposts devuelve engagement completo agrupado y filtra bloqueados', async () => {
    const origAssertNotBlocked = block_service.assertNotBlocked
    const origBlockedSet = block_service.getBlockedIdSet
    const origGetByUser = repost_repository.getByUserId
    const origLikes = like_repository.getSummaryByPostIds
    const origReposts = repost_repository.getSummaryByPostIds
    const origBookmarks = bookmark_repository.getBookmarkedPostIdsByUser

    let likeCalls = 0
    block_service.assertNotBlocked = async () => {}
    block_service.getBlockedIdSet = async () => new Set([AUTHOR_2])
    repost_repository.getByUserId = async () => [
        {
            _id: 'r1',
            fecha_creacion: new Date(),
            fk_id_publicacion: { _id: POST_1, contenido: 'Visible', fk_id_usuario: { _id: AUTHOR_1, nombre: 'Autor 1' } }
        },
        {
            _id: 'r2',
            fecha_creacion: new Date(),
            fk_id_publicacion: { _id: POST_2, contenido: 'Bloqueado', fk_id_usuario: { _id: AUTHOR_2, nombre: 'Autor 2' } }
        }
    ]
    like_repository.getSummaryByPostIds = async (ids) => {
        likeCalls += 1
        assert.deepEqual(ids, [POST_1])
        return new Map([[POST_1, { likes_count: 11, liked_by_me: true }]])
    }
    repost_repository.getSummaryByPostIds = async () => new Map([
        [POST_1, { reposts_count: 5, reposted_by_me: true, latest_repost_by: { _id: USER_A, nombre: 'User A' } }]
    ])
    bookmark_repository.getBookmarkedPostIdsByUser = async () => new Set([POST_1])

    try {
        const res = await repost_service.getUserReposts(AUTHOR_1, USER_A, { page: 1, limit: 20 })
        assert.equal(likeCalls, 1)
        assert.equal(res.length, 1)
        assert.equal(res[0].post._id, POST_1)
        assert.equal(res[0].post.likes_count, 11)
        assert.equal(res[0].post.liked_by_me, true)
        assert.equal(res[0].post.reposts_count, 5)
        assert.equal(res[0].post.reposted_by_me, true)
        assert.equal(res[0].post.is_bookmarked, true)
    } finally {
        block_service.assertNotBlocked = origAssertNotBlocked
        block_service.getBlockedIdSet = origBlockedSet
        repost_repository.getByUserId = origGetByUser
        like_repository.getSummaryByPostIds = origLikes
        repost_repository.getSummaryByPostIds = origReposts
        bookmark_repository.getBookmarkedPostIdsByUser = origBookmarks
    }
})

test('Etapa 1: post_service.getById devuelve engagement completo', async () => {
    const origGetActive = post_repository.getActiveById
    const origAssertNotBlocked = block_service.assertNotBlocked
    const origLikes = like_repository.getSummaryByPostIds
    const origReposts = repost_repository.getSummaryByPostIds
    const origBookmarks = bookmark_repository.getBookmarkedPostIdsByUser

    post_repository.getActiveById = async () => ({
        _id: POST_1,
        contenido: 'Detalle',
        fk_id_usuario: { _id: AUTHOR_1, nombre: 'Autor 1' }
    })
    block_service.assertNotBlocked = async () => {}
    like_repository.getSummaryByPostIds = async () => new Map([[POST_1, { likes_count: 9, liked_by_me: true }]])
    repost_repository.getSummaryByPostIds = async () => new Map([
        [POST_1, { reposts_count: 4, reposted_by_me: false, latest_repost_by: { _id: AUTHOR_2, nombre: 'Autor 2' } }]
    ])
    bookmark_repository.getBookmarkedPostIdsByUser = async () => new Set([POST_1])

    try {
        const post = await post_service.getById(POST_1, USER_A)
        assert.equal(post.likes_count, 9)
        assert.equal(post.liked_by_me, true)
        assert.equal(post.reposts_count, 4)
        assert.equal(post.reposted_by_me, false)
        assert.equal(post.latest_repost_by.nombre, 'Autor 2')
        assert.equal(post.is_bookmarked, true)
    } finally {
        post_repository.getActiveById = origGetActive
        block_service.assertNotBlocked = origAssertNotBlocked
        like_repository.getSummaryByPostIds = origLikes
        repost_repository.getSummaryByPostIds = origReposts
        bookmark_repository.getBookmarkedPostIdsByUser = origBookmarks
    }
})

test('Etapa 2: explore_service.getTrendingPosts conserva caché global y aísla flags personales y bloqueos entre 2 usuarios', async () => {
    const origTrending = explore_repository.getTrendingPosts
    const origBlockedSet = block_service.getBlockedIdSet
    const origLikedByUser = like_repository.getLikedPostIdsByUser
    const origRepostedByUser = repost_repository.getRepostedPostIdsByUser
    const origBookmarkedByUser = bookmark_repository.getBookmarkedPostIdsByUser

    const prevUrl = process.env.UPSTASH_REDIS_REST_URL
    const prevToken = process.env.UPSTASH_REDIS_REST_TOKEN
    const prevKvUrl = process.env.KV_REST_API_URL
    const prevKvToken = process.env.KV_REST_API_TOKEN
    delete process.env.UPSTASH_REDIS_REST_URL
    delete process.env.UPSTASH_REDIS_REST_TOKEN
    delete process.env.KV_REST_API_URL
    delete process.env.KV_REST_API_TOKEN
    invalidateTrendingCache()

    let trendingDbCalls = 0
    let likedUserCalls = 0
    let repostedUserCalls = 0
    let bookmarkedUserCalls = 0

    const cachedPost1 = {
        _id: POST_1,
        contenido: 'Trending #1',
        fk_id_usuario: { _id: AUTHOR_1, nombre: 'Autor 1' },
        likes_count: 50,
        comments_count: 10,
        reposts_count: 8,
        trending_score: 42.5
    }
    const cachedPost2 = {
        _id: POST_2,
        contenido: 'Trending #2',
        fk_id_usuario: { _id: AUTHOR_2, nombre: 'Autor 2' },
        likes_count: 20,
        comments_count: 4,
        reposts_count: 2,
        trending_score: 18.0
    }

    explore_repository.getTrendingPosts = async ({ page, limit }) => {
        trendingDbCalls += 1
        return {
            posts: [cachedPost1, cachedPost2],
            pagination: { page, limit, total: 2, has_more: false }
        }
    }

    block_service.getBlockedIdSet = async (uid) => {
        // USER_B bloqueó a AUTHOR_2, USER_A no bloqueó a nadie
        if (String(uid) === USER_B) return new Set([AUTHOR_2])
        return new Set()
    }

    like_repository.getLikedPostIdsByUser = async (uid) => {
        likedUserCalls += 1
        if (String(uid) === USER_A) return new Set([POST_1])
        return new Set()
    }
    repost_repository.getRepostedPostIdsByUser = async (uid) => {
        repostedUserCalls += 1
        if (String(uid) === USER_B) return new Set([POST_1])
        return new Set()
    }
    bookmark_repository.getBookmarkedPostIdsByUser = async (uid) => {
        bookmarkedUserCalls += 1
        if (String(uid) === USER_A) return new Set([POST_2])
        return new Set([POST_1])
    }

    try {
        const resA = await explore_service.getTrendingPosts({ page: 1, limit: 15, requester_id: USER_A })
        const resB = await explore_service.getTrendingPosts({ page: 1, limit: 15, requester_id: USER_B })

        // La consulta de ranking global a MongoDB solo se ejecutó 1 vez (caché compartida)
        assert.equal(trendingDbCalls, 1)
        // Consultas agrupadas: 1 llamada por usuario, no 1 por post
        assert.equal(likedUserCalls, 2)
        assert.equal(repostedUserCalls, 2)
        assert.equal(bookmarkedUserCalls, 2)

        // Usuario A ve ambos posts con sus flags personales
        assert.equal(resA.posts.length, 2)
        assert.equal(resA.posts[0]._id, POST_1)
        assert.equal(resA.posts[0].liked_by_me, true)
        assert.equal(resA.posts[0].reposted_by_me, false)
        assert.equal(resA.posts[0].is_bookmarked, false)
        assert.equal(resA.posts[1].is_bookmarked, true)

        // Usuario B no ve POST_2 (autor bloqueado) y recibe SUS propios flags para POST_1
        assert.equal(resB.posts.length, 1)
        assert.equal(resB.posts[0]._id, POST_1)
        assert.equal(resB.posts[0].liked_by_me, false)
        assert.equal(resB.posts[0].reposted_by_me, true)
        assert.equal(resB.posts[0].is_bookmarked, true)

        // Los objetos almacenados en la caché global NO fueron mutados con flags personales
        assert.equal('liked_by_me' in cachedPost1, false)
        assert.equal('reposted_by_me' in cachedPost1, false)
        assert.equal('is_bookmarked' in cachedPost1, false)
    } finally {
        explore_repository.getTrendingPosts = origTrending
        block_service.getBlockedIdSet = origBlockedSet
        like_repository.getLikedPostIdsByUser = origLikedByUser
        repost_repository.getRepostedPostIdsByUser = origRepostedByUser
        bookmark_repository.getBookmarkedPostIdsByUser = origBookmarkedByUser
        invalidateTrendingCache()
        if (prevUrl !== undefined) process.env.UPSTASH_REDIS_REST_URL = prevUrl
        if (prevToken !== undefined) process.env.UPSTASH_REDIS_REST_TOKEN = prevToken
        if (prevKvUrl !== undefined) process.env.KV_REST_API_URL = prevKvUrl
        if (prevKvToken !== undefined) process.env.KV_REST_API_TOKEN = prevKvToken
    }
})
