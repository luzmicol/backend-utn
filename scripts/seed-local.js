import bcrypt from 'bcrypt'
import mongoose from 'mongoose'
import ENVIRONMENT from '../config/environment.config.js'
import connectMongoDB from '../config/mongo.config.js'
import User from '../models/user.model.js'
import Follow from '../models/follow.model.js'
import Community from '../models/community.model.js'
import CommunityMember from '../models/communityMember.model.js'
import Post from '../models/post.model.js'
import Comment from '../models/comment.model.js'
import Like from '../models/like.model.js'
import Conversation from '../models/conversation.model.js'
import Message from '../models/message.model.js'
import Notification from '../models/notification.model.js'

const ALLOWED_LOCAL_HOSTS = new Set(['localhost', '127.0.0.1'])
const REQUIRED_DB_NAME = '2026_ut_backend'
const SEED_PASSWORD_PLAIN = 'LoopLocal123!'

// ObjectIds hexadecimales determinísticos exclusivos del seed local (prefijo 5eed10ca1)
const IDS = {
    users: {
        ana: new mongoose.Types.ObjectId('5eed10ca1000000000000001'),
        bruno: new mongoose.Types.ObjectId('5eed10ca1000000000000002'),
        carla: new mongoose.Types.ObjectId('5eed10ca1000000000000003')
    },
    communities: {
        dev: new mongoose.Types.ObjectId('5eed10ca1000000000000101'),
        music: new mongoose.Types.ObjectId('5eed10ca1000000000000102')
    },
    posts: [
        new mongoose.Types.ObjectId('5eed10ca1000000000000201'),
        new mongoose.Types.ObjectId('5eed10ca1000000000000202'),
        new mongoose.Types.ObjectId('5eed10ca1000000000000203'),
        new mongoose.Types.ObjectId('5eed10ca1000000000000204'),
        new mongoose.Types.ObjectId('5eed10ca1000000000000205'),
        new mongoose.Types.ObjectId('5eed10ca1000000000000206'),
        new mongoose.Types.ObjectId('5eed10ca1000000000000207'),
        new mongoose.Types.ObjectId('5eed10ca1000000000000208')
    ],
    comments: [
        new mongoose.Types.ObjectId('5eed10ca1000000000000301'),
        new mongoose.Types.ObjectId('5eed10ca1000000000000302'),
        new mongoose.Types.ObjectId('5eed10ca1000000000000303'),
        new mongoose.Types.ObjectId('5eed10ca1000000000000304')
    ],
    conversation: new mongoose.Types.ObjectId('5eed10ca1000000000000401'),
    messages: [
        new mongoose.Types.ObjectId('5eed10ca1000000000000501'),
        new mongoose.Types.ObjectId('5eed10ca1000000000000502'),
        new mongoose.Types.ObjectId('5eed10ca1000000000000503')
    ],
    notifications: [
        new mongoose.Types.ObjectId('5eed10ca1000000000000601'),
        new mongoose.Types.ObjectId('5eed10ca1000000000000602'),
        new mongoose.Types.ObjectId('5eed10ca1000000000000603'),
        new mongoose.Types.ObjectId('5eed10ca1000000000000604')
    ]
}

function assertLocalUriBeforeConnect() {
    const uri = (ENVIRONMENT.MONGO_DB_URI || '').trim()
    const dbName = (ENVIRONMENT.MONGO_DB_NAME || '').trim()

    if (!uri) {
        throw new Error('ABORTADO: MONGO_DB_URI no está definida en el entorno.')
    }
    if (uri.startsWith('mongodb+srv://') || uri.toLowerCase().includes('mongodb.net')) {
        throw new Error('ABORTADO: Se detectó una URI de MongoDB Atlas o remota. Este script solo permite MongoDB local.')
    }

    let parsed
    try {
        parsed = new URL(uri)
    } catch {
        throw new Error('ABORTADO: MONGO_DB_URI no tiene un formato de URL válido.')
    }

    const host = (parsed.hostname || '').toLowerCase()
    const port = parsed.port || '27017'
    if (parsed.protocol !== 'mongodb:' || !ALLOWED_LOCAL_HOSTS.has(host) || port !== '27017') {
        throw new Error(`ABORTADO: Host/puerto no permitido (${host}:${port}). Solo se permite localhost:27017 o 127.0.0.1:27017.`)
    }

    if (dbName !== REQUIRED_DB_NAME) {
        throw new Error(`ABORTADO: MONGO_DB_NAME es "${dbName}", pero debe ser exactamente "${REQUIRED_DB_NAME}".`)
    }

    return { host, port, dbName }
}

function assertLocalConnectionAfterConnect() {
    const connHost = (mongoose.connection.host || '').toLowerCase()
    const connDbName = mongoose.connection.name || ''

    if (!ALLOWED_LOCAL_HOSTS.has(connHost)) {
        throw new Error(`ABORTADO POST-CONEXIÓN: Host activo "${connHost}" no es local.`)
    }
    if (connDbName !== REQUIRED_DB_NAME) {
        throw new Error(`ABORTADO POST-CONEXIÓN: Base activa "${connDbName}" distinta de "${REQUIRED_DB_NAME}".`)
    }
}

async function upsertMany(Model, items, getFilter) {
    let created = 0
    let updated = 0
    for (const item of items) {
        const filter = getFilter(item)
        const { _id, ...fields } = item
        const updateDoc = _id ? { $set: fields, $setOnInsert: { _id } } : { $set: fields }
        const res = await Model.updateOne(filter, updateDoc, { upsert: true })
        if (res.upsertedCount > 0) created += 1
        else updated += 1
    }
    return { created, updated }
}

async function runSeed() {
    console.log('=== LOOP SEED LOCAL (MODO DESARROLLO EXCLUSIVO) ===')

    const { host, port, dbName } = assertLocalUriBeforeConnect()
    console.log(`Destino verificado: ${host}:${port} / base: ${dbName}`)

    await connectMongoDB()
    assertLocalConnectionAfterConnect()

    const now = Date.now()
    const hoursAgo = (h) => new Date(now - h * 60 * 60 * 1000)
    const passwordHash = await bcrypt.hash(SEED_PASSWORD_PLAIN, 10)

    const summary = {}

    // 1. Usuarios (3)
    const users = [
        {
            _id: IDS.users.ana,
            nombre: 'Ana Martínez',
            username: 'ana_loop',
            email: 'ana.seed@loop.local',
            password: passwordHash,
            bio: 'Diseñadora y desarrolladora frontend probando LOOP en local.',
            avatar_url: 'https://api.dicebear.com/9.x/initials/svg?seed=Ana%20Martinez',
            activo: true,
            email_verificado: true,
            fecha_creacion: hoursAgo(120)
        },
        {
            _id: IDS.users.bruno,
            nombre: 'Bruno Gómez',
            username: 'bruno_dev',
            email: 'bruno.seed@loop.local',
            password: passwordHash,
            bio: 'Backend Node.js, cafés largos y música electrónica.',
            avatar_url: 'https://api.dicebear.com/9.x/initials/svg?seed=Bruno%20Gomez',
            activo: true,
            email_verificado: true,
            fecha_creacion: hoursAgo(110)
        },
        {
            _id: IDS.users.carla,
            nombre: 'Carla Ruiz',
            username: 'carla_music',
            email: 'carla.seed@loop.local',
            password: passwordHash,
            bio: 'Curadora de playlists, vinilos y comunidades creativas.',
            avatar_url: 'https://api.dicebear.com/9.x/initials/svg?seed=Carla%20Ruiz',
            activo: true,
            email_verificado: true,
            fecha_creacion: hoursAgo(100)
        }
    ]
    summary.Usuario = await upsertMany(User, users, (u) => ({ _id: u._id }))

    // 2. Seguidores (4)
    const follows = [
        { fk_id_seguidor: IDS.users.ana, fk_id_seguido: IDS.users.bruno, fecha_creacion: hoursAgo(90) },
        { fk_id_seguidor: IDS.users.bruno, fk_id_seguido: IDS.users.ana, fecha_creacion: hoursAgo(88) },
        { fk_id_seguidor: IDS.users.ana, fk_id_seguido: IDS.users.carla, fecha_creacion: hoursAgo(80) },
        { fk_id_seguidor: IDS.users.carla, fk_id_seguido: IDS.users.ana, fecha_creacion: hoursAgo(75) }
    ]
    summary.Follow = await upsertMany(Follow, follows, (f) => ({
        fk_id_seguidor: f.fk_id_seguidor,
        fk_id_seguido: f.fk_id_seguido
    }))

    // 3. Comunidades (2)
    const communities = [
        {
            _id: IDS.communities.dev,
            nombre: 'LOOP Dev Lab',
            descripcion: 'Espacio local para compartir avances de React, Node.js y arquitectura web.',
            imagen_url: '',
            fk_id_creador: IDS.users.bruno,
            activa: true,
            fecha_creacion: hoursAgo(95)
        },
        {
            _id: IDS.communities.music,
            nombre: 'Rotación Musical',
            descripcion: 'Discos de la semana, recomendaciones indie y electrónica nocturna.',
            imagen_url: '',
            fk_id_creador: IDS.users.carla,
            activa: true,
            fecha_creacion: hoursAgo(85)
        }
    ]
    summary.Comunidad = await upsertMany(Community, communities, (c) => ({ _id: c._id }))

    // 4. Membresías de comunidades (4)
    const memberships = [
        { fk_id_usuario: IDS.users.bruno, fk_id_comunidad: IDS.communities.dev, rol: 'owner', fecha_creacion: hoursAgo(95) },
        { fk_id_usuario: IDS.users.ana, fk_id_comunidad: IDS.communities.dev, rol: 'user', fecha_creacion: hoursAgo(92) },
        { fk_id_usuario: IDS.users.carla, fk_id_comunidad: IDS.communities.dev, rol: 'user', fecha_creacion: hoursAgo(91) },
        { fk_id_usuario: IDS.users.carla, fk_id_comunidad: IDS.communities.music, rol: 'owner', fecha_creacion: hoursAgo(85) }
    ]
    summary.MiembroComunidad = await upsertMany(CommunityMember, memberships, (m) => ({
        fk_id_usuario: m.fk_id_usuario,
        fk_id_comunidad: m.fk_id_comunidad
    }))

    // 5. Publicaciones (8)
    const posts = [
        {
            _id: IDS.posts[0],
            contenido: 'Primer post de prueba en el entorno local de LOOP. Todo listo para iterar rápido.',
            imagen_url: '',
            imagenes: [],
            fk_id_usuario: IDS.users.ana,
            fk_id_comunidad: null,
            activo: true,
            fecha_creacion: hoursAgo(48)
        },
        {
            _id: IDS.posts[1],
            contenido: 'Probando optimizaciones de caché en memoria para que navegar entre Perfil y Explorar sea instantáneo.',
            imagen_url: '',
            imagenes: [],
            fk_id_usuario: IDS.users.bruno,
            fk_id_comunidad: IDS.communities.dev,
            activo: true,
            fecha_creacion: hoursAgo(40)
        },
        {
            _id: IDS.posts[2],
            contenido: '¿Qué disco están escuchando hoy mientras programan? Dejo abierta la ronda de recomendaciones.',
            imagen_url: '',
            imagenes: [],
            fk_id_usuario: IDS.users.carla,
            fk_id_comunidad: IDS.communities.music,
            activo: true,
            fecha_creacion: hoursAgo(32)
        },
        {
            _id: IDS.posts[3],
            contenido: 'Ajustando detalles de tipografía y contraste OLED para la próxima evolución visual.',
            imagen_url: '',
            imagenes: [],
            fk_id_usuario: IDS.users.ana,
            fk_id_comunidad: IDS.communities.dev,
            activo: true,
            fecha_creacion: hoursAgo(24)
        },
        {
            _id: IDS.posts[4],
            contenido: 'Tip rápido de Mongoose: usar índices compuestos en consultas paginadas reduce muchísimo la latencia.',
            imagen_url: '',
            imagenes: [],
            fk_id_usuario: IDS.users.bruno,
            fk_id_comunidad: IDS.communities.dev,
            activo: true,
            fecha_creacion: hoursAgo(18)
        },
        {
            _id: IDS.posts[5],
            contenido: 'Escuchando synthwave y revisando animaciones sutiles en CSS con prefers-reduced-motion.',
            imagen_url: '',
            imagenes: [],
            fk_id_usuario: IDS.users.carla,
            fk_id_comunidad: null,
            activo: true,
            fecha_creacion: hoursAgo(12)
        },
        {
            _id: IDS.posts[6],
            contenido: 'Buen día comunidad, hoy seguimos probando el feed, comentarios y notificaciones en local.',
            imagen_url: '',
            imagenes: [],
            fk_id_usuario: IDS.users.ana,
            fk_id_comunidad: null,
            activo: true,
            fecha_creacion: hoursAgo(6)
        },
        {
            _id: IDS.posts[7],
            contenido: 'Cerrando la jornada con pruebas de mensajería 1:1 y refresco en tiempo real.',
            imagen_url: '',
            imagenes: [],
            fk_id_usuario: IDS.users.bruno,
            fk_id_comunidad: null,
            activo: true,
            fecha_creacion: hoursAgo(2)
        }
    ]
    summary.Publicacion = await upsertMany(Post, posts, (p) => ({ _id: p._id }))

    // 6. Comentarios (4)
    const comments = [
        {
            _id: IDS.comments[0],
            contenido: '¡Excelente iniciativa! Se nota mucho la diferencia al navegar.',
            fk_id_usuario: IDS.users.bruno,
            fk_id_publicacion: IDS.posts[0],
            activo: true,
            fecha_creacion: hoursAgo(46)
        },
        {
            _id: IDS.comments[1],
            contenido: 'Totalmente de acuerdo, la caché con TTL de 30s quedó súper fluida.',
            fk_id_usuario: IDS.users.ana,
            fk_id_publicacion: IDS.posts[1],
            activo: true,
            fecha_creacion: hoursAgo(38)
        },
        {
            _id: IDS.comments[2],
            contenido: 'Hoy estoy con Daft Punk y algo de lo-fi para concentrarme.',
            fk_id_usuario: IDS.users.ana,
            fk_id_publicacion: IDS.posts[2],
            activo: true,
            fecha_creacion: hoursAgo(30)
        },
        {
            _id: IDS.comments[3],
            contenido: 'Me sumo a probar las notificaciones apenas levante el front.',
            fk_id_usuario: IDS.users.carla,
            fk_id_publicacion: IDS.posts[6],
            activo: true,
            fecha_creacion: hoursAgo(5)
        }
    ]
    summary.Comentario = await upsertMany(Comment, comments, (c) => ({ _id: c._id }))

    // 7. Likes (6)
    const likes = [
        { fk_id_usuario: IDS.users.bruno, fk_id_publicacion: IDS.posts[0], fecha_creacion: hoursAgo(47) },
        { fk_id_usuario: IDS.users.carla, fk_id_publicacion: IDS.posts[0], fecha_creacion: hoursAgo(45) },
        { fk_id_usuario: IDS.users.ana, fk_id_publicacion: IDS.posts[1], fecha_creacion: hoursAgo(39) },
        { fk_id_usuario: IDS.users.ana, fk_id_publicacion: IDS.posts[2], fecha_creacion: hoursAgo(31) },
        { fk_id_usuario: IDS.users.bruno, fk_id_publicacion: IDS.posts[6], fecha_creacion: hoursAgo(5) },
        { fk_id_usuario: IDS.users.carla, fk_id_publicacion: IDS.posts[7], fecha_creacion: hoursAgo(1) }
    ]
    summary.Like = await upsertMany(Like, likes, (l) => ({
        fk_id_usuario: l.fk_id_usuario,
        fk_id_publicacion: l.fk_id_publicacion
    }))

    // 8. Conversación 1:1 (1) y Mensajes (3)
    const participantesKey = [IDS.users.ana.toString(), IDS.users.bruno.toString()].sort().join('_')
    const conversation = {
        _id: IDS.conversation,
        tipo: 'direct',
        nombre: '',
        imagen_url: '',
        participantes: [IDS.users.ana, IDS.users.bruno],
        miembros_grupo: [],
        participantes_key: participantesKey,
        ultimo_mensaje: '¡Genial! Ahora lo pruebo en local y te cuento.',
        estado: 'accepted',
        solicitada_por: null,
        fecha_creacion: hoursAgo(10),
        ultima_actualizacion: hoursAgo(1)
    }
    summary.Conversacion = await upsertMany(Conversation, [conversation], (c) => ({ _id: c._id }))

    const messages = [
        {
            _id: IDS.messages[0],
            fk_id_conversacion: IDS.conversation,
            fk_id_remitente: IDS.users.ana,
            tipo: 'text',
            contenido: 'Hola Bruno, ¿ya probaste el nuevo entorno local?',
            activo: true,
            entregado_a: [IDS.users.ana, IDS.users.bruno],
            leido_por: [IDS.users.ana, IDS.users.bruno],
            fecha_creacion: hoursAgo(10)
        },
        {
            _id: IDS.messages[1],
            fk_id_conversacion: IDS.conversation,
            fk_id_remitente: IDS.users.bruno,
            tipo: 'text',
            contenido: 'Sí, levantó en el puerto 8080 contra MongoDB local sin problemas.',
            activo: true,
            entregado_a: [IDS.users.ana, IDS.users.bruno],
            leido_por: [IDS.users.ana, IDS.users.bruno],
            fecha_creacion: hoursAgo(9)
        },
        {
            _id: IDS.messages[2],
            fk_id_conversacion: IDS.conversation,
            fk_id_remitente: IDS.users.ana,
            tipo: 'text',
            contenido: '¡Genial! Ahora lo pruebo en local y te cuento.',
            activo: true,
            entregado_a: [IDS.users.ana, IDS.users.bruno],
            leido_por: [IDS.users.ana],
            fecha_creacion: hoursAgo(1)
        }
    ]
    summary.Mensaje = await upsertMany(Message, messages, (m) => ({ _id: m._id }))

    // 9. Notificaciones (4)
    const notifications = [
        {
            _id: IDS.notifications[0],
            fk_id_destinatario: IDS.users.ana,
            fk_id_emisor: IDS.users.bruno,
            tipo: 'follow',
            fk_id_publicacion: null,
            fk_id_comentario: null,
            fk_id_conversacion: null,
            fk_id_mensaje: null,
            leida: true,
            fecha_creacion: hoursAgo(88)
        },
        {
            _id: IDS.notifications[1],
            fk_id_destinatario: IDS.users.ana,
            fk_id_emisor: IDS.users.bruno,
            tipo: 'like',
            fk_id_publicacion: IDS.posts[0],
            fk_id_comentario: null,
            fk_id_conversacion: null,
            fk_id_mensaje: null,
            leida: false,
            fecha_creacion: hoursAgo(47)
        },
        {
            _id: IDS.notifications[2],
            fk_id_destinatario: IDS.users.ana,
            fk_id_emisor: IDS.users.carla,
            tipo: 'comment',
            fk_id_publicacion: IDS.posts[6],
            fk_id_comentario: IDS.comments[3],
            fk_id_conversacion: null,
            fk_id_mensaje: null,
            leida: false,
            fecha_creacion: hoursAgo(5)
        },
        {
            _id: IDS.notifications[3],
            fk_id_destinatario: IDS.users.bruno,
            fk_id_emisor: IDS.users.ana,
            tipo: 'message',
            fk_id_publicacion: null,
            fk_id_comentario: null,
            fk_id_conversacion: IDS.conversation,
            fk_id_mensaje: IDS.messages[2],
            leida: false,
            fecha_creacion: hoursAgo(1)
        }
    ]
    summary.Notificacion = await upsertMany(Notification, notifications, (n) => ({ _id: n._id }))

    console.log('\nResumen de operaciones (creados / actualizados):')
    for (const [collection, stats] of Object.entries(summary)) {
        console.log(`- ${collection}: ${stats.created} creados, ${stats.updated} actualizados`)
    }
    console.log('\nCredenciales ficticias de prueba (todas las cuentas):')
    console.log('- ana.seed@loop.local / bruno.seed@loop.local / carla.seed@loop.local')
    console.log(`- Password: ${SEED_PASSWORD_PLAIN}`)
}

runSeed()
    .catch((error) => {
        console.error('\nError en seed-local.js:', error.message || error)
        process.exitCode = 1
    })
    .finally(async () => {
        if (mongoose.connection.readyState !== 0) {
            await mongoose.connection.close()
            console.log('Conexión a MongoDB local cerrada correctamente.')
        }
    })
