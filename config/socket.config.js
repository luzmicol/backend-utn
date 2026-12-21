import { Server } from 'socket.io'
import jwt from 'jsonwebtoken'
import mongoose from 'mongoose'
import ENVIRONMENT from './environment.config.js'
import corsOptions from './cors.config.js'
import user_repository from '../repositories/user.repository.js'
import conversation_repository from '../repositories/conversation.repository.js'

let ioInstance = null
const onlineSocketsByUser = new Map()
const lastSeenByUser = new Map()

export function resetPresenceForTests() {
    onlineSocketsByUser.clear()
    lastSeenByUser.clear()
}

export function isUserOnline(userId) {
    const set = onlineSocketsByUser.get(String(userId))
    return Boolean(set && set.size > 0)
}

export function getUserPresence(userId) {
    const key = String(userId)
    return {
        user_id: key,
        online: isUserOnline(key),
        last_seen: lastSeenByUser.get(key) || null
    }
}

export async function authenticateSocket(socket, next) {
    try {
        const rawAuth = socket.handshake?.auth?.token || socket.handshake?.headers?.authorization || ''
        const token = typeof rawAuth === 'string' && rawAuth.startsWith('Bearer ')
            ? rawAuth.slice(7).trim()
            : String(rawAuth).trim()

        if (!token) {
            return next(new Error('AUTH_REQUIRED'))
        }

        const payload = jwt.verify(token, ENVIRONMENT.JWT_SECRET_KEY)
        if (!payload || payload.purpose || !payload.id || !mongoose.Types.ObjectId.isValid(payload.id)) {
            return next(new Error('AUTH_INVALID'))
        }

        const user = await user_repository.getAuthStatusById(payload.id)
        if (!user || !user.activo || !user.email_verificado) {
            return next(new Error('AUTH_INVALID'))
        }

        const tokenVersion = typeof payload.tv === 'number' ? payload.tv : 0
        const currentVersion = typeof user.token_version === 'number' ? user.token_version : 0
        if (tokenVersion !== currentVersion) {
            return next(new Error('SESSION_REVOKED'))
        }

        socket.user = {
            id: String(user._id),
            name: user.nombre,
            email: user.email,
            rol: user.rol || 'user'
        }

        return next()
    } catch {
        return next(new Error('AUTH_INVALID'))
    }
}

export function initSocketServer(httpServer) {
    if (ioInstance) return ioInstance

    ioInstance = new Server(httpServer, {
        cors: {
            origin: corsOptions.origin,
            methods: ['GET', 'POST'],
            credentials: false
        },
        // Soporta websocket directo (obligatorio en Vercel Functions) y polling como fallback local
        transports: ['websocket', 'polling']
    })

    ioInstance.use(authenticateSocket)

    ioInstance.on('connection', (socket) => {
        const userId = socket.user.id
        const userRoom = `user:${userId}`
        socket.join(userRoom)

        let sockets = onlineSocketsByUser.get(userId)
        const wasOffline = !sockets || sockets.size === 0
        if (!sockets) {
            sockets = new Set()
            onlineSocketsByUser.set(userId, sockets)
        }
        sockets.add(socket.id)

        if (wasOffline) {
            socket.broadcast.emit('presence:update', {
                user_id: userId,
                online: true,
                last_seen: null
            })
        }

        socket.on('conversation:join', async (conversationId, ack) => {
            try {
                if (!conversationId || !mongoose.Types.ObjectId.isValid(conversationId)) {
                    if (typeof ack === 'function') ack({ ok: false, message: 'ID de conversacion invalido' })
                    return
                }
                const conv = await conversation_repository.getById(conversationId)
                const isParticipant = conv && (conv.participantes || []).some(
                    (p) => String(p._id || p) === userId
                )
                if (!isParticipant) {
                    if (typeof ack === 'function') ack({ ok: false, message: 'No autorizado' })
                    return
                }

                socket.join(`conv:${conversationId}`)
                if (typeof ack === 'function') ack({ ok: true })
            } catch {
                if (typeof ack === 'function') ack({ ok: false, message: 'Error al unirse a la sala' })
            }
        })

        socket.on('conversation:leave', (conversationId) => {
            if (conversationId) {
                socket.leave(`conv:${conversationId}`)
            }
        })

        socket.on('typing:start', ({ conversation_id } = {}) => {
            if (!conversation_id) return
            const room = `conv:${conversation_id}`
            if (!socket.rooms.has(room)) return
            socket.to(room).emit('typing:start', {
                conversation_id: String(conversation_id),
                user_id: userId,
                name: socket.user.name
            })
        })

        socket.on('typing:stop', ({ conversation_id } = {}) => {
            if (!conversation_id) return
            const room = `conv:${conversation_id}`
            if (!socket.rooms.has(room)) return
            socket.to(room).emit('typing:stop', {
                conversation_id: String(conversation_id),
                user_id: userId
            })
        })

        socket.on('presence:check', (userIds, ack) => {
            if (typeof ack !== 'function') return
            const list = Array.isArray(userIds) ? userIds.slice(0, 100) : []
            const statuses = {}
            for (const id of list) {
                statuses[String(id)] = getUserPresence(id)
            }
            ack({ ok: true, statuses })
        })

        socket.on('disconnect', () => {
            const set = onlineSocketsByUser.get(userId)
            if (set) {
                set.delete(socket.id)
                if (set.size === 0) {
                    onlineSocketsByUser.delete(userId)
                    const nowIso = new Date().toISOString()
                    lastSeenByUser.set(userId, nowIso)
                    socket.broadcast.emit('presence:update', {
                        user_id: userId,
                        online: false,
                        last_seen: nowIso
                    })
                }
            }
        })
    })

    return ioInstance
}

export function emitToConversation(conversationId, event, payload) {
    if (!ioInstance || !conversationId) return
    ioInstance.to(`conv:${conversationId}`).emit(event, payload)
}

export function emitToUser(userId, event, payload) {
    if (!ioInstance || !userId) return
    ioInstance.to(`user:${userId}`).emit(event, payload)
}

export function getSocketServer() {
    return ioInstance
}
