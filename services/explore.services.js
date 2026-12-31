import User from "../models/user.model.js"
import explore_repository from "../repositories/explore.repository.js"
import follow_repository from "../repositories/follow.repository.js"
import like_repository from "../repositories/like.repository.js"
import repost_repository from "../repositories/repost.repository.js"
import bookmark_repository from "../repositories/bookmark.repository.js"
import block_service from "./block.services.js"
import { enrichPostsWithEngagement } from "./post.services.js"
import redisClient from "../config/redis.config.js"

const TRENDING_WINDOW_DAYS = 7
const TRENDING_WINDOW_MS = TRENDING_WINDOW_DAYS * 24 * 60 * 60 * 1000
const DEFAULT_TRENDING_LIMIT = 15
const MAX_TRENDING_LIMIT = 20
const DEFAULT_FOR_YOU_LIMIT = 15
const MAX_FOR_YOU_LIMIT = 20
const TRENDING_GRAVITY = 1.2
const TRENDING_AGE_OFFSET_HOURS = 2
const TRENDING_CACHE_TTL_MS = 60 * 1000
const TRENDING_CACHE_TTL_SECONDS = 60
const TRENDING_CACHE_MAX_ENTRIES = 50
const TRENDING_VERSION_KEY = 'loop:explore:trending:ver'

const trendingCache = new Map()
const inFlightTrending = new Map()

function getCachedTrending(cacheKey) {
    const entry = trendingCache.get(cacheKey)
    if (!entry) {
        return null
    }

    if (Date.now() >= entry.expiresAt) {
        trendingCache.delete(cacheKey)
        return null
    }

    // Refrescar recencia (LRU) para no expulsar claves calientes como 1:15
    trendingCache.delete(cacheKey)
    trendingCache.set(cacheKey, entry)
    return entry.value
}

function setCachedTrending(cacheKey, value) {
    const now = Date.now()
    if (trendingCache.size >= TRENDING_CACHE_MAX_ENTRIES && !trendingCache.has(cacheKey)) {
        for (const [key, entry] of trendingCache.entries()) {
            if (now >= entry.expiresAt) {
                trendingCache.delete(key)
            }
        }
    }

    if (trendingCache.size >= TRENDING_CACHE_MAX_ENTRIES && !trendingCache.has(cacheKey)) {
        const lruKey = trendingCache.keys().next().value
        if (lruKey !== undefined) {
            trendingCache.delete(lruKey)
        }
    }

    trendingCache.delete(cacheKey)
    trendingCache.set(cacheKey, {
        value,
        expiresAt: now + TRENDING_CACHE_TTL_MS
    })
}

export function invalidateTrendingCache() {
    trendingCache.clear()
    if (redisClient.isAvailable()) {
        redisClient.incr(TRENDING_VERSION_KEY).catch(() => {})
    }
}

async function getTrendingCacheVersion() {
    if (!redisClient.isAvailable()) return null
    const res = await redisClient.get(TRENDING_VERSION_KEY)
    if (!res.ok) return null
    return res.value ? String(res.value) : '1'
}

export function computeTrendingScore({
    likes = 0,
    comments = 0,
    reposts = 0,
    ageHours = 0
} = {}) {
    const safeAge = Math.max(0, Number(ageHours) || 0)
    const rawPoints =
        (Number(likes) || 0) * 1 +
        (Number(comments) || 0) * 2 +
        (Number(reposts) || 0) * 2

    return rawPoints / Math.pow(safeAge + TRENDING_AGE_OFFSET_HOURS, TRENDING_GRAVITY)
}

async function filterBlockedPosts(result, requester_id) {
    if (!requester_id || !Array.isArray(result?.posts) || result.posts.length === 0) {
        return result
    }
    const blockedSet = await block_service.getBlockedIdSet(requester_id)
    if (blockedSet.size === 0) return result
    return {
        ...result,
        posts: result.posts.filter((post) => {
            const authorId = String(post?.fk_id_usuario?._id || post?.fk_id_usuario || '')
            return !blockedSet.has(authorId)
        })
    }
}

async function personalizeTrendingPosts(result, requester_id) {
    const filtered = await filterBlockedPosts(result, requester_id)
    if (!requester_id || !Array.isArray(filtered?.posts) || filtered.posts.length === 0) {
        return filtered
    }

    const postIds = filtered.posts.map((post) => post._id).filter(Boolean)
    if (postIds.length === 0) return filtered

    const [likedSet, repostedSet, bookmarkedSet] = await Promise.all([
        like_repository.getLikedPostIdsByUser(requester_id, postIds),
        repost_repository.getRepostedPostIdsByUser(requester_id, postIds),
        bookmark_repository.getBookmarkedPostIdsByUser(requester_id, postIds)
    ])

    // Nunca mutar el objeto cacheado globalmente; construir copias con estado personal aislado
    return {
        ...filtered,
        posts: filtered.posts.map((post) => {
            const plain = typeof post?.toObject === 'function' ? post.toObject() : { ...post }
            const key = String(plain._id)
            return {
                ...plain,
                likes_count: plain.likes_count ?? 0,
                reposts_count: plain.reposts_count ?? 0,
                liked_by_me: likedSet.has(key),
                reposted_by_me: repostedSet.has(key),
                is_bookmarked: bookmarkedSet.has(key)
            }
        })
    }
}

async function getTrendingPosts({ page = 1, limit = DEFAULT_TRENDING_LIMIT, requester_id = null } = {}) {
    const parsedPage = Number.parseInt(page, 10)
    const safePage = Number.isFinite(parsedPage) && parsedPage >= 1 ? parsedPage : 1

    const parsedLimit = Number.parseInt(limit, 10)
    const safeLimit = Number.isFinite(parsedLimit) && parsedLimit >= 1
        ? Math.min(parsedLimit, MAX_TRENDING_LIMIT)
        : DEFAULT_TRENDING_LIMIT

    const cacheKey = `${safePage}:${safeLimit}`
    const redisVersion = await getTrendingCacheVersion()
    const redisKey = redisVersion ? `loop:explore:trending:v${redisVersion}:${cacheKey}` : null

    if (redisKey) {
        const redisRes = await redisClient.get(redisKey)
        if (redisRes.ok && redisRes.value) {
            try {
                const parsed = JSON.parse(redisRes.value)
                setCachedTrending(cacheKey, parsed)
                return await personalizeTrendingPosts(parsed, requester_id)
            } catch {
                // Si el payload estuviera corrupto, recomputar
            }
        }
        // Fallback a memoria local si Redis fallo durante la lectura
        if (!redisRes.ok) {
            const localFallback = getCachedTrending(cacheKey)
            if (localFallback) {
                return await personalizeTrendingPosts(localFallback, requester_id)
            }
        }
    } else {
        const cached = getCachedTrending(cacheKey)
        if (cached) {
            return await personalizeTrendingPosts(cached, requester_id)
        }
    }

    // Proteccion contra cache stampede: compartir una sola agregacion en vuelo por clave
    const flightKey = redisKey || cacheKey
    let pending = inFlightTrending.get(flightKey)
    if (!pending) {
        const now_date = new Date()
        const since_date = new Date(now_date.getTime() - TRENDING_WINDOW_MS)

        pending = explore_repository.getTrendingPosts({
            since_date,
            now_date,
            page: safePage,
            limit: safeLimit,
            gravity: TRENDING_GRAVITY,
            age_offset_hours: TRENDING_AGE_OFFSET_HOURS
        }).then(async (computed) => {
            setCachedTrending(cacheKey, computed)
            if (redisKey) {
                await redisClient.set(redisKey, computed, TRENDING_CACHE_TTL_SECONDS)
            }
            return computed
        }).finally(() => {
            inFlightTrending.delete(flightKey)
        })

        inFlightTrending.set(flightKey, pending)
    }

    const result = await pending
    return await personalizeTrendingPosts(result, requester_id)
}

async function getForYouPosts(requester_id, { page = 1, limit = DEFAULT_FOR_YOU_LIMIT } = {}) {
    const parsedPage = Number.parseInt(page, 10)
    const safePage = Number.isFinite(parsedPage) && parsedPage >= 1 ? parsedPage : 1

    const parsedLimit = Number.parseInt(limit, 10)
    const safeLimit = Number.isFinite(parsedLimit) && parsedLimit >= 1
        ? Math.min(parsedLimit, MAX_FOR_YOU_LIMIT)
        : DEFAULT_FOR_YOU_LIMIT

    const [followed_user_ids, blockedSet, requesterDoc] = await Promise.all([
        follow_repository.getFollowingIdsByUserId(requester_id),
        block_service.getBlockedIdSet(requester_id),
        User.findById(requester_id).select('muted_users').lean()
    ])

    const mutedPostIds = (requesterDoc?.muted_users || [])
        .filter((m) => m?.usuario && m.mute_posts !== false)
        .map((m) => String(m.usuario))

    const { posts, pagination } = await explore_repository.getForYouPosts({
        exclude_user_id: requester_id,
        followed_user_ids,
        blocked_user_ids: [...new Set([...blockedSet, ...mutedPostIds])],
        page: safePage,
        limit: safeLimit
    })

    const enriched_posts = await enrichPostsWithEngagement(posts, requester_id)
    return {
        posts: enriched_posts,
        pagination
    }
}

const explore_service = {
    getTrendingPosts,
    getForYouPosts,
    computeTrendingScore,
    invalidateTrendingCache
}

export default explore_service
