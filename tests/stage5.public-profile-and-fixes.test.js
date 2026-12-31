import test from 'node:test'
import assert from 'node:assert/strict'
import user_service from '../services/user.services.js'
import user_repository from '../repositories/user.repository.js'
import block_repository from '../repositories/block.repository.js'
import Block from '../models/block.model.js'

const REQUESTER_ID = '507f1f77bcf86cd799439011'
const TARGET_ID = '507f1f77bcf86cd799439022'

test('Perfiles publicos: block_repository.getByPair existe y consulta Block.findOne correctamente', async () => {
    assert.equal(typeof block_repository.getByPair, 'function')
    const origFindOne = Block.findOne
    let capturedFilter = null
    Block.findOne = (filter) => {
        capturedFilter = filter
        return {
            select() { return this },
            lean() { return Promise.resolve({ _id: 'blk1' }) }
        }
    }
    try {
        const res = await block_repository.getByPair(REQUESTER_ID, TARGET_ID)
        assert.deepEqual(capturedFilter, {
            fk_id_bloqueador: REQUESTER_ID,
            fk_id_bloqueado: TARGET_ID
        })
        assert.equal(res._id, 'blk1')
        assert.equal(await block_repository.getByPair(null, TARGET_ID), null)
    } finally {
        Block.findOne = origFindOne
    }
})

test('Perfiles publicos: carga perfil valido sin 500 y nunca expone campos privados', async () => {
    const origGetPublic = user_repository.getPublicProfileById
    const origGetByPair = block_repository.getByPair

    user_repository.getPublicProfileById = async (id) => ({
        _id: id,
        nombre: 'Mateo Rivera',
        username: 'mateorivera',
        avatar_url: 'https://example.blob.vercel-storage.com/a.webp',
        bio: 'Diseño e interfaces',
        fecha_creacion: new Date('2026-06-01T00:00:00.000Z'),
        // Campos privados simulados que nunca deben filtrarse
        email: 'mateo@privado.test',
        password: 'hash',
        token_version: 3,
        notas_internas: 'secreto'
    })
    block_repository.getByPair = async () => null

    try {
        const profile = await user_service.getPublicById(TARGET_ID, REQUESTER_ID)
        assert.equal(profile._id, TARGET_ID)
        assert.equal(profile.nombre, 'Mateo Rivera')
        assert.equal(profile.username, 'mateorivera')
        assert.equal(profile.bio, 'Diseño e interfaces')
        assert.equal(profile.email, undefined)
        assert.equal(profile.password, undefined)
        assert.equal(profile.token_version, undefined)
        assert.equal(profile.notas_internas, undefined)
    } finally {
        user_repository.getPublicProfileById = origGetPublic
        block_repository.getByPair = origGetByPair
    }
})

test('Perfiles publicos: ID invalido devuelve 400; usuario inexistente/no verificado/inactivo devuelve 404', async () => {
    const origGetPublic = user_repository.getPublicProfileById
    user_repository.getPublicProfileById = async () => null

    try {
        await assert.rejects(
            () => user_service.getPublicById('not-an-object-id', REQUESTER_ID),
            (err) => err.status === 400
        )

        await assert.rejects(
            () => user_service.getPublicById(TARGET_ID, REQUESTER_ID),
            (err) => err.status === 404
        )
    } finally {
        user_repository.getPublicProfileById = origGetPublic
    }
})

test('Perfiles publicos: respeta bloqueos (bloqueado por destino => 404, bloqueado por mi => vista limitada)', async () => {
    const origGetPublic = user_repository.getPublicProfileById
    const origGetByPair = block_repository.getByPair

    user_repository.getPublicProfileById = async (id) => ({
        _id: id,
        nombre: 'Mateo Rivera',
        username: 'mateorivera',
        avatar_url: '',
        bio: 'Bio privada tras bloqueo',
        fecha_creacion: new Date('2026-06-01T00:00:00.000Z')
    })

    try {
        // Caso 1: target bloqueo a requester -> 404
        block_repository.getByPair = async (blocker, blocked) =>
            blocker === TARGET_ID && blocked === REQUESTER_ID ? { _id: 'b1' } : null

        await assert.rejects(
            () => user_service.getPublicById(TARGET_ID, REQUESTER_ID),
            (err) => err.status === 404
        )

        // Caso 2: requester bloqueo a target -> vista limitada con is_blocked_by_me: true
        block_repository.getByPair = async (blocker, blocked) =>
            blocker === REQUESTER_ID && blocked === TARGET_ID ? { _id: 'b2' } : null

        const limited = await user_service.getPublicById(TARGET_ID, REQUESTER_ID)
        assert.equal(limited.is_blocked_by_me, true)
        assert.equal(limited.bio, '')
        assert.equal(limited.nombre, 'Mateo Rivera')
    } finally {
        user_repository.getPublicProfileById = origGetPublic
        block_repository.getByPair = origGetByPair
    }
})
