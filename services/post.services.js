import mongoose from "mongoose"
import User from "../models/user.model.js"
import post_repository from "../repositories/post.repository.js"
import like_repository from "../repositories/like.repository.js"
import comment_repository from "../repositories/comment.repository.js"
import repost_repository from "../repositories/repost.repository.js"
import bookmark_repository from "../repositories/bookmark.repository.js"
import follow_repository from "../repositories/follow.repository.js"
import community_repository from "../repositories/community.repository.js"
import community_member_repository from "../repositories/communityMember.repository.js"
import storage_service from "./storage.services.js"
import block_service from "./block.services.js"
import media_service from "./media/media.services.js"
import media_upload_intent_repository from "../repositories/mediaUploadIntent.repository.js"
import { invalidateTrendingCache } from "./explore.services.js"
import notification_service from "./notification.services.js"
import ServerError from "../utils/error.util.js"
import { resolveMentionsFromContent } from "../utils/mentions.util.js"
import { isStaffRole } from "../utils/permissions.util.js"

const MAX_POST_LENGTH = 2000
const POST_IMAGE_MAX_DIMENSION = 1200
const MAX_POST_IMAGES = 5
const ALLOWED_BLOB_HOST_SUFFIXES = [
    '.public.blob.vercel-storage.com',
    '.blob.vercel-storage.com'
]

function isOwnedPostBlobUrl(rawUrl, user_id) {
    if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false
    let parsed
    try {
        parsed = new URL(rawUrl.trim())
    } catch {
        return false
    }
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return false
    const host = parsed.hostname.toLowerCase()
    const validHost = ALLOWED_BLOB_HOST_SUFFIXES.some(
        (suffix) => host.endsWith(suffix) && host.length > suffix.length
    )
    if (!validHost) return false

    const safePrefix = String(user_id).replace(/[^a-zA-Z0-9_-]/g, '')
    return parsed.pathname.startsWith(`/posts/${safePrefix}-`)
}

function validatePreUploadedImages(rawImages, user_id) {
    if (!Array.isArray(rawImages) || rawImages.length === 0) return []
    const seen = new Set()
    const valid = []
    for (const item of rawImages) {
        const url = typeof item?.url === 'string' ? item.url.trim() : ''
        if (!isOwnedPostBlobUrl(url, user_id)) {
            throw new ServerError("Una de las imagenes enviadas no es valida o no pertenece a tu cuenta", 400)
        }
        if (seen.has(url)) continue
        seen.add(url)
        const width = Number.isInteger(item?.width) && item.width > 0 ? item.width : null
        const height = Number.isInteger(item?.height) && item.height > 0 ? item.height : null
        valid.push({ url, width, height })
    }
    return valid
}

async function uploadPostImage(user_id, file = null) {
    if (!file || !file.buffer) {
        throw new ServerError("El archivo de imagen es requerido", 400)
    }

    const uploaded = await storage_service.uploadImage(file.buffer, {
        folder: "posts",
        filenamePrefix: String(user_id),
        maxDimension: POST_IMAGE_MAX_DIMENSION,
        allowGif: true
    })

    return {
        url: uploaded.url,
        width: uploaded.width ?? null,
        height: uploaded.height ?? null,
        type: uploaded.type || 'image'
    }
}

function normalizeCurrentPostImages(post) {
    if (Array.isArray(post?.imagenes) && post.imagenes.length > 0) {
        return post.imagenes
            .filter((img) => img && typeof img.url === 'string' && img.url)
            .map((img) => ({
                url: img.url,
                width: img.width ?? null,
                height: img.height ?? null
            }))
    }
    if (post?.imagen_url) {
        return [
            {
                url: post.imagen_url,
                width: post.imagen_width ?? null,
                height: post.imagen_height ?? null
            }
        ]
    }
    return []
}

function validateOptionalContenido(contenido) {
    if (contenido === undefined || contenido === null) {
        return ""
    }

    if (typeof contenido !== 'string') {
        throw new ServerError("contenido debe ser un texto", 400)
    }

    const trimmed = contenido.trim()

    if (trimmed.length > MAX_POST_LENGTH) {
        throw new ServerError(`contenido no puede superar los ${MAX_POST_LENGTH} caracteres`, 400)
    }

    return trimmed
}

async function create(user_id, contenido, community_id, filesInput = null, { uploadedImages: preUploadedInput = [], mediaUploadIds = [] } = {}) {
    const valid_contenido = validateOptionalContenido(contenido)
    const files = Array.isArray(filesInput)
        ? filesInput.filter((f) => f && f.buffer)
        : filesInput && filesInput.buffer
            ? [filesInput]
            : []
    const preUploaded = validatePreUploadedImages(preUploadedInput, user_id)
    const cleanMediaIds = Array.isArray(mediaUploadIds)
        ? mediaUploadIds.filter((id) => typeof id === 'string' && id.trim())
        : []

    if (files.length + preUploaded.length > MAX_POST_IMAGES) {
        throw new ServerError(`Solo se permiten hasta ${MAX_POST_IMAGES} imagenes por publicacion`, 400)
    }

    if (cleanMediaIds.length > 0 && (files.length > 0 || preUploaded.length > 0)) {
        throw new ServerError("Una publicacion puede contener imagenes/GIFs o un video, no ambos", 400)
    }

    if (!valid_contenido && files.length === 0 && preUploaded.length === 0 && cleanMediaIds.length === 0) {
        throw new ServerError("Debes escribir un texto o adjuntar contenido multimedia para publicar", 400)
    }

    let resolved_community_id = null

    if (community_id !== undefined && community_id !== null && community_id !== '') {
        if (typeof community_id !== 'string' || !mongoose.Types.ObjectId.isValid(community_id)) {
            throw new ServerError("Community id invalido", 400)
        }

        const community = await community_repository.getActiveById(community_id)

        if (!community) {
            throw new ServerError("Comunidad no encontrada o inactiva", 404)
        }

        const membership = await community_member_repository.getByUserAndCommunity(
            user_id,
            community._id
        )

        if (!membership) {
            throw new ServerError("Debes ser miembro de la comunidad para publicar en ella", 403)
        }

        resolved_community_id = community._id
    }

    const uploadedImages = []
    try {
        for (const file of files) {
            const uploaded = await storage_service.uploadImage(file.buffer, {
                folder: "posts",
                filenamePrefix: String(user_id),
                maxDimension: POST_IMAGE_MAX_DIMENSION,
                allowGif: true
            })
            uploadedImages.push({
                url: uploaded.url,
                width: uploaded.width ?? null,
                height: uploaded.height ?? null,
                type: uploaded.type || 'image'
            })
        }

        const attachedMedia = cleanMediaIds.length > 0
            ? await media_service.validateIntentsForPostAttachment(user_id, cleanMediaIds)
            : []

        const allImages = [...preUploaded, ...uploadedImages]
        const firstImage = allImages[0] || null
        const menciones = await resolveMentionsFromContent(valid_contenido)
        const post_created = await post_repository.create(
            user_id,
            valid_contenido,
            resolved_community_id,
            menciones,
            firstImage ? firstImage.url : "",
            firstImage ? firstImage.width : null,
            firstImage ? firstImage.height : null,
            allImages,
            attachedMedia
        )

        if (cleanMediaIds.length > 0) {
            await media_upload_intent_repository.markAttachedToPost(cleanMediaIds, post_created._id)
        }

        await notification_service.notifyMentions({
            actor_id: user_id,
            menciones,
            post_id: post_created._id
        })

        return post_created
    } catch (error) {
        if (uploadedImages.length > 0) {
            await Promise.allSettled(
                uploadedImages.map((img) => storage_service.deleteImageByUrl(img.url))
            )
        }
        throw error
    }
}

async function enrichPostsWithEngagement(posts, requester_id = null) {
    if (!Array.isArray(posts) || posts.length === 0) {
        return []
    }

    const postIds = posts.map((post) => post._id)
    const [likesSummary, repostsSummary, bookmarkedPostIds] = await Promise.all([
        like_repository.getSummaryByPostIds(postIds, requester_id),
        repost_repository.getSummaryByPostIds(postIds, requester_id),
        requester_id
            ? bookmark_repository.getBookmarkedPostIdsByUser(requester_id, postIds)
            : Promise.resolve(new Set())
    ])

    return posts.map((post) => {
        const plain = typeof post.toObject === 'function' ? post.toObject() : { ...post }
        const key = String(plain._id)
        const likeInfo = likesSummary.get(key) || { likes_count: 0, liked_by_me: false }
        const repostInfo = repostsSummary.get(key) || {
            reposts_count: 0,
            reposted_by_me: false,
            latest_repost_by: null
        }

        return {
            ...plain,
            likes_count: likeInfo.likes_count,
            liked_by_me: likeInfo.liked_by_me,
            reposts_count: repostInfo.reposts_count,
            reposted_by_me: repostInfo.reposted_by_me,
            latest_repost_by: repostInfo.latest_repost_by,
            is_bookmarked: bookmarkedPostIds.has(key)
        }
    })
}

async function getAll({
    user_id = null,
    community_id = null,
    requester_id = null,
    page = 1,
    limit = 20
} = {}) {
    if (user_id && !mongoose.Types.ObjectId.isValid(user_id)) {
        throw new ServerError("User id invalido", 400)
    }

    if (community_id && !mongoose.Types.ObjectId.isValid(community_id)) {
        throw new ServerError("Community id invalido", 400)
    }

    if (user_id && requester_id && String(user_id) !== String(requester_id)) {
        await block_service.assertNotBlocked(requester_id, user_id, "Publicaciones no disponibles", 404)
    }

    let feed_author_ids = null
    let feed_community_ids = null
    let exclude_author_ids = []

    if (!user_id && !community_id && requester_id) {
        const [followedIds, communityIds, blockedSet, requesterDoc] = await Promise.all([
            follow_repository.getFollowingIdsByUserId(requester_id),
            community_member_repository.getCommunityIdsByUserId(requester_id),
            block_service.getBlockedIdSet(requester_id),
            User.findById(requester_id).select('muted_users').lean()
        ])

        const mutedPostIds = new Set(
            (requesterDoc?.muted_users || [])
                .filter((m) => m?.usuario && m.mute_posts !== false)
                .map((m) => String(m.usuario))
        )
        exclude_author_ids = [...new Set([...blockedSet, ...mutedPostIds])]

        const allowedFollowedIds = exclude_author_ids.length > 0
            ? followedIds.filter((id) => !blockedSet.has(String(id)) && !mutedPostIds.has(String(id)))
            : followedIds

        feed_author_ids = [requester_id, ...allowedFollowedIds]
        feed_community_ids = communityIds
    }

    const { posts, pagination } = await post_repository.getAllActive({
        user_id,
        community_id,
        feed_author_ids,
        feed_community_ids,
        exclude_author_ids,
        page,
        limit
    })
    const enriched_posts = await enrichPostsWithEngagement(posts, requester_id)

    return {
        posts: enriched_posts,
        pagination
    }
}

async function searchPosts(requester_id, { q = '', page = 1, limit = 20 } = {}) {
    const blockedIds = requester_id ? [...(await block_service.getBlockedIdSet(requester_id))] : []
    const { posts, pagination } = await post_repository.searchActive({
        q,
        exclude_author_ids: blockedIds,
        page,
        limit
    })
    const enriched_posts = await enrichPostsWithEngagement(posts, requester_id)
    return {
        posts: enriched_posts,
        pagination
    }
}

async function getById(post_id, requester_id = null, requester_rol = 'user') {
    if (!mongoose.Types.ObjectId.isValid(post_id)) {
        throw new ServerError("Post id invalido", 400)
    }

    const isStaff = isStaffRole(requester_rol)
    let post = await post_repository.getActiveById(post_id)

    if (!post && isStaff) {
        const { default: Post } = await import('../models/post.model.js')
        post = await Post.findById(post_id)
            .populate('fk_id_usuario', 'nombre username avatar_url activo')
            .populate('fk_id_comunidad', 'nombre')
            .lean()
    }

    if (!post) {
        throw new ServerError("Publicacion no encontrada", 404)
    }

    if (requester_id && !isStaff) {
        const authorId = post.fk_id_usuario?._id || post.fk_id_usuario
        await block_service.assertNotBlocked(requester_id, authorId, "Publicacion no encontrada", 404)
    }

    const plain = typeof post.toObject === 'function' ? post.toObject() : { ...post }
    const bookmarkedPostIds = requester_id
        ? await bookmark_repository.getBookmarkedPostIdsByUser(requester_id, [plain._id])
        : new Set()

    return {
        ...plain,
        is_bookmarked: bookmarkedPostIds.has(String(plain._id))
    }
}

async function update(
    post_id,
    user_id,
    contenido,
    { file = null, files = null, uploadedImages: preUploadedInput = [], removeImage = false, keepImageUrls = undefined } = {}
) {
    if (!mongoose.Types.ObjectId.isValid(post_id)) {
        throw new ServerError("Post id invalido", 400)
    }

    const post = await post_repository.getActiveById(post_id)

    if (!post) {
        throw new ServerError("Publicacion no encontrada", 404)
    }

    if (!post.fk_id_usuario._id.equals(user_id)) {
        throw new ServerError("No tienes permisos para editar esta publicacion", 403)
    }

    const valid_contenido =
        contenido !== undefined
            ? validateOptionalContenido(contenido)
            : (post.contenido || "")

    const newFiles = Array.isArray(files)
        ? files.filter((f) => f && f.buffer)
        : file && file.buffer
            ? [file]
            : []
    const preUploaded = validatePreUploadedImages(preUploadedInput, user_id)

    const currentImages = normalizeCurrentPostImages(post)
    const hasKeepSpec = Array.isArray(keepImageUrls)

    let keptImages = currentImages
    let shouldUpdateImages = false

    if (hasKeepSpec) {
        const currentByUrl = new Map(currentImages.map((img) => [img.url, img]))
        const seenUrls = new Set()
        keptImages = []
        for (const url of keepImageUrls) {
            if (typeof url === 'string' && currentByUrl.has(url) && !seenUrls.has(url)) {
                seenUrls.add(url)
                keptImages.push(currentByUrl.get(url))
            }
        }
        shouldUpdateImages = true
    } else if (newFiles.length > 0 || preUploaded.length > 0) {
        keptImages = []
        shouldUpdateImages = true
    } else if (removeImage && currentImages.length > 0) {
        keptImages = []
        shouldUpdateImages = true
    }

    if (keptImages.length + newFiles.length + preUploaded.length > MAX_POST_IMAGES) {
        throw new ServerError(`Solo se permiten hasta ${MAX_POST_IMAGES} imagenes por publicacion`, 400)
    }

    const willHaveImage = keptImages.length + newFiles.length + preUploaded.length > 0
    const willHaveMedia = Array.isArray(post.media) && post.media.length > 0

    if (!valid_contenido && !willHaveImage && !willHaveMedia) {
        throw new ServerError("La publicacion debe tener texto o contenido multimedia", 400)
    }

    const uploadedImages = []
    let updated_post

    try {
        for (const itemFile of newFiles) {
            const uploaded = await storage_service.uploadImage(itemFile.buffer, {
                folder: "posts",
                filenamePrefix: String(user_id),
                maxDimension: POST_IMAGE_MAX_DIMENSION,
                allowGif: true
            })
            uploadedImages.push({
                url: uploaded.url,
                width: uploaded.width ?? null,
                height: uploaded.height ?? null,
                type: uploaded.type || 'image'
            })
        }

        const nextImages = shouldUpdateImages ? [...keptImages, ...preUploaded, ...uploadedImages] : undefined
        const firstNext = Array.isArray(nextImages) ? (nextImages[0] || null) : undefined

        const menciones = await resolveMentionsFromContent(valid_contenido)
        updated_post = await post_repository.updateContentById(
            post_id,
            valid_contenido,
            menciones,
            nextImages !== undefined ? (firstNext ? firstNext.url : "") : undefined,
            nextImages !== undefined ? (firstNext ? firstNext.width : null) : undefined,
            nextImages !== undefined ? (firstNext ? firstNext.height : null) : undefined,
            nextImages
        )
    } catch (error) {
        if (uploadedImages.length > 0) {
            await Promise.allSettled(
                uploadedImages.map((img) => storage_service.deleteImageByUrl(img.url))
            )
        }
        throw error
    }

    if (shouldUpdateImages && currentImages.length > 0) {
        const keptUrlSet = new Set(keptImages.map((img) => img.url))
        const removedUrls = [
            ...new Set(
                currentImages
                    .map((img) => img.url)
                    .filter((url) => url && !keptUrlSet.has(url))
            )
        ]
        if (removedUrls.length > 0) {
            const referencedUrls = await post_repository.getReferencedImageUrls(removedUrls, [post_id])
            const urlsToDelete = removedUrls.filter((url) => !referencedUrls.has(url))
            if (urlsToDelete.length > 0) {
                const deleteResults = await Promise.allSettled(
                    urlsToDelete.map((url) => storage_service.deleteImageByUrl(url))
                )
                deleteResults.forEach((result) => {
                    if (result.status === 'rejected') {
                        console.error('[PostService.update] Error eliminando imagen en Blob:', result.reason?.message || result.reason)
                    }
                })
            }
        }
    }

    invalidateTrendingCache()
    return updated_post
}

async function remove(post_id, user_id) {
    if (!mongoose.Types.ObjectId.isValid(post_id)) {
        throw new ServerError("Post id invalido", 400)
    }

    const post = await post_repository.getActiveById(post_id)

    if (!post) {
        throw new ServerError("Publicacion no encontrada", 404)
    }

    if (!post.fk_id_usuario._id.equals(user_id)) {
        throw new ServerError("No tienes permisos para eliminar esta publicacion", 403)
    }

    const post_deleted = await post_repository.softDeleteById(post_id)
    invalidateTrendingCache()

    const cleanupTasks = [
        like_repository.deleteByPostId(post_id),
        comment_repository.softDeleteByPostId(post_id),
        repost_repository.deleteByPostId(post_id),
        bookmark_repository.deleteByPostId(post_id),
        community_repository.clearPinnedPostByPostId(post_id),
        notification_service.deleteByPostId(post_id)
    ]

    const candidateImageUrls = [
        ...new Set([
            post.imagen_url,
            ...(Array.isArray(post.imagenes) ? post.imagenes.map((img) => img?.url) : [])
        ].filter(Boolean))
    ]

    if (candidateImageUrls.length > 0) {
        const referencedUrls = await post_repository.getReferencedImageUrls(candidateImageUrls, [post_id])
        for (const url of candidateImageUrls) {
            if (!referencedUrls.has(url)) {
                cleanupTasks.push(storage_service.deleteImageByUrl(url))
            }
        }
    }

    if (Array.isArray(post.media) && post.media.length > 0) {
        for (const item of post.media) {
            if (item?.provider === 'cloudinary' && item?.upload_id) {
                cleanupTasks.push(media_service.deleteVideoAssetAndReleaseBudget(item.upload_id))
            }
        }
    }

    const cleanupResults = await Promise.allSettled(cleanupTasks)
    cleanupResults.forEach((result) => {
        if (result.status === 'rejected') {
            console.error('[PostService.remove] Error en limpieza en cascada:', result.reason?.message || result.reason)
        }
    })

    return post_deleted
}

const post_service = {
    uploadPostImage,
    create,
    getAll,
    searchPosts,
    getById,
    update,
    remove
}

export default post_service
