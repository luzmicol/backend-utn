import explore_repository from "../repositories/explore.repository.js"
import follow_repository from "../repositories/follow.repository.js"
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

async function getTrendingPosts({ page = 1, limit = DEFAULT_TRENDING_LIMIT } = {}) {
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
                return JSON.parse(redisRes.value)
            } catch {
                // Si el payload estuviera corrupto, recomputar
            }
        }
    } else {
        const cached = getCachedTrending(cacheKey)
        if (cached) {
            return cached
        }
    }

    const now_date = new Date()
    const since_date = new Date(now_date.getTime() - TRENDING_WINDOW_MS)

    const result = await explore_repository.getTrendingPosts({
        since_date,
        now_date,
        page: safePage,
        limit: safeLimit,
        gravity: TRENDING_GRAVITY,
        age_offset_hours: TRENDING_AGE_OFFSET_HOURS
    })

    if (redisKey) {
        await redisClient.set(redisKey, result, TRENDING_CACHE_TTL_SECONDS)
    } else {
        setCachedTrending(cacheKey, result)
    }
    return result
}

async function getForYouPosts(requester_id, { page = 1, limit = DEFAULT_FOR_YOU_LIMIT } = {}) {
    const parsedPage = Number.parseInt(page, 10)
    const safePage = Number.isFinite(parsedPage) && parsedPage >= 1 ? parsedPage : 1

    const parsedLimit = Number.parseInt(limit, 10)
    const safeLimit = Number.isFinite(parsedLimit) && parsedLimit >= 1
        ? Math.min(parsedLimit, MAX_FOR_YOU_LIMIT)
        : DEFAULT_FOR_YOU_LIMIT

    const followed_user_ids = await follow_repository.getFollowingIdsByUserId(requester_id)

    return await explore_repository.getForYouPosts({
        exclude_user_id: requester_id,
        followed_user_ids,
        page: safePage,
        limit: safeLimit
    })
}

const explore_service = {
    getTrendingPosts,
    getForYouPosts,
    computeTrendingScore,
    invalidateTrendingCache
}

export default explore_service
