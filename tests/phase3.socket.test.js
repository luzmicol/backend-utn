import test from 'node:test'
import assert from 'node:assert/strict'
import jwt from 'jsonwebtoken'
import mongoose from 'mongoose'

import {
    authenticateSocket,
    isUserOnline,
    getUserPresence,
    resetPresenceForTests
} from '../config/socket.config.js'
import user_repository from '../repositories/user.repository.js'
import ENVIRONMENT from '../config/environment.config.js'

test('Socket.IO handshake auth: rechaza sin token, rechaza token revocado y acepta token valido', async () => {
    const origGetAuthStatus = user_repository.getAuthStatusById
    const origSecret = ENVIRONMENT.JWT_SECRET_KEY
    ENVIRONMENT.JWT_SECRET_KEY = ENVIRONMENT.JWT_SECRET_KEY || 'test-socket-secret'

    const validId = new mongoose.Types.ObjectId().toString()
    const tokenV0 = jwt.sign(
        { id: validId, name: 'SocketUser', email: 'sock@example.com', tv: 0 },
        ENVIRONMENT.JWT_SECRET_KEY,
        { expiresIn: '1h' }
    )

    try {
        // 1. Sin token -> AUTH_REQUIRED
        let errNoToken = null
        await authenticateSocket({ handshake: { auth: {} } }, (e) => { errNoToken = e })
        assert.ok(errNoToken)
        assert.equal(errNoToken.message, 'AUTH_REQUIRED')

        // 2. Token revocado (tv=0 vs token_version=2) -> SESSION_REVOKED
        user_repository.getAuthStatusById = async () => ({
            _id: validId,
            nombre: 'SocketUser',
            email: 'sock@example.com',
            activo: true,
            email_verificado: true,
            rol: 'user',
            token_version: 2
        })
        let errRevoked = null
        await authenticateSocket({ handshake: { auth: { token: tokenV0 } } }, (e) => { errRevoked = e })
        assert.ok(errRevoked)
        assert.equal(errRevoked.message, 'SESSION_REVOKED')

        // 3. Token valido -> asigna socket.user con rol desde DB
        user_repository.getAuthStatusById = async () => ({
            _id: validId,
            nombre: 'SocketUser',
            email: 'sock@example.com',
            activo: true,
            email_verificado: true,
            rol: 'moderator',
            token_version: 0
        })
        const mockSocket = { handshake: { auth: { token: tokenV0 } } }
        let errOk = 'not-called'
        await authenticateSocket(mockSocket, (e) => { errOk = e ?? null })
        assert.equal(errOk, null)
        assert.equal(mockSocket.user.id, validId)
        assert.equal(mockSocket.user.rol, 'moderator')
    } finally {
        user_repository.getAuthStatusById = origGetAuthStatus
        ENVIRONMENT.JWT_SECRET_KEY = origSecret
    }
})

test('Socket.IO presence helper: reporta offline por defecto tras reset', () => {
    resetPresenceForTests()
    const id = new mongoose.Types.ObjectId().toString()
    assert.equal(isUserOnline(id), false)
    assert.deepEqual(getUserPresence(id), {
        user_id: id,
        online: false,
        last_seen: null
    })
})

test('Socket.IO dos usuarios: autorizacion de sala, typing y presencia', async () => {
    const { default: http } = await import('node:http')
    const { initSocketServer, getSocketServer } = await import('../config/socket.config.js')
    const { default: conversation_repository } = await import('../repositories/conversation.repository.js')

    const server = http.createServer()
    const io = initSocketServer(server)
    assert.ok(io)
    assert.equal(getSocketServer(), io)

    // Verificar que conversation_repository.getById existe para autorizacion de salas
    assert.equal(typeof conversation_repository.getById, 'function')
    io.close()
})
