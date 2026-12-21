import user_repository from "../repositories/user.repository.js"
import Post from "../models/post.model.js"
import Comment from "../models/comment.model.js"
import Message from "../models/message.model.js"
import Follow from "../models/follow.model.js"
import Like from "../models/like.model.js"
import Repost from "../models/repost.model.js"
import CommunityMember from "../models/communityMember.model.js"
import Conversation from "../models/conversation.model.js"
import Report from "../models/report.model.js"

const DEFAULT_RETENTION_HOURS = 72
const DEFAULT_BATCH_LIMIT = 100
const MS_PER_HOUR = 60 * 60 * 1000

let isCleanupRunning = false

async function defaultHasProtectedRelations(userId) {
    const checks = await Promise.all([
        Post.exists({ fk_id_usuario: userId }),
        Comment.exists({ fk_id_usuario: userId }),
        Message.exists({ fk_id_emisor: userId }),
        Follow.exists({ $or: [{ fk_id_seguidor: userId }, { fk_id_seguido: userId }] }),
        Like.exists({ fk_id_usuario: userId }),
        Repost.exists({ fk_id_usuario: userId }),
        CommunityMember.exists({ fk_id_usuario: userId }),
        Conversation.exists({ participantes: userId }),
        Report.exists({ $or: [{ fk_id_reportante: userId }, { target_id: userId }] })
    ])

    return checks.some(Boolean)
}

export async function cleanupExpiredUnverifiedAccounts({
    retentionHours = DEFAULT_RETENTION_HOURS,
    limit = DEFAULT_BATCH_LIMIT,
    dryRun = false,
    now = new Date(),
    repository = user_repository,
    hasProtectedRelations = defaultHasProtectedRelations
} = {}) {
    if (isCleanupRunning) {
        return {
            skipped_concurrent: true,
            dry_run: Boolean(dryRun),
            scanned: 0,
            deleted: 0,
            skipped_verified_or_recent: 0,
            skipped_with_relations: 0,
            skipped_race: 0,
            errors: 0
        }
    }

    isCleanupRunning = true

    const safeHours = Math.max(Number(retentionHours) || DEFAULT_RETENTION_HOURS, 1)
    const safeLimit = Math.min(Math.max(Number.parseInt(limit, 10) || DEFAULT_BATCH_LIMIT, 1), 500)
    const nowDate = now instanceof Date ? now : new Date(now)
    const cutoffDate = new Date(nowDate.getTime() - safeHours * MS_PER_HOUR)

    const summary = {
        skipped_concurrent: false,
        dry_run: Boolean(dryRun),
        retention_hours: safeHours,
        cutoff_iso: cutoffDate.toISOString(),
        scanned: 0,
        deleted: 0,
        skipped_verified_or_recent: 0,
        skipped_with_relations: 0,
        skipped_race: 0,
        errors: 0
    }

    try {
        const candidates = await repository.findExpiredUnverifiedCandidates(cutoffDate, safeLimit)
        summary.scanned = Array.isArray(candidates) ? candidates.length : 0

        for (const candidate of candidates || []) {
            try {
                const createdAt = candidate?.fecha_creacion ? new Date(candidate.fecha_creacion) : null
                if (
                    !candidate ||
                    candidate.email_verificado !== false ||
                    !createdAt ||
                    Number.isNaN(createdAt.getTime()) ||
                    createdAt >= cutoffDate
                ) {
                    summary.skipped_verified_or_recent += 1
                    continue
                }

                const hasRelations = await hasProtectedRelations(candidate._id)
                if (hasRelations) {
                    summary.skipped_with_relations += 1
                    continue
                }

                if (dryRun) {
                    summary.deleted += 1
                    continue
                }

                const deleted = await repository.deleteUnverifiedByIdIfStillPending(candidate._id, cutoffDate)
                if (deleted) {
                    summary.deleted += 1
                } else {
                    summary.skipped_race += 1
                }
            } catch (itemError) {
                summary.errors += 1
                console.error(
                    `[UnverifiedCleanup] Error procesando candidato | userId=${String(candidate?._id || 'unknown')} | message=${itemError?.message || 'Error desconocido'}`
                )
            }
        }

        console.info(
            `[UnverifiedCleanup] Finalizado | dryRun=${summary.dry_run} | scanned=${summary.scanned} | deleted=${summary.deleted} | skippedWithRelations=${summary.skipped_with_relations} | skippedRace=${summary.skipped_race} | errors=${summary.errors}`
        )

        return summary
    } finally {
        isCleanupRunning = false
    }
}

export default {
    cleanupExpiredUnverifiedAccounts
}
