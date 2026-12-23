import http from 'http'
import express from 'express'
import helmet from 'helmet'
import connectMongoDB from "./config/mongo.config.js";
import { initSocketServer } from "./config/socket.config.js";
import errorHandlerMiddleware from "./middlewares/error.middleware.js";
import loggerMiddleware from "./middlewares/logger.middleware.js";
import { ipBlacklistMiddleware, ipWhitelistMiddleware } from "./middlewares/ipAccess.middleware.js";
import apiKeyMiddleware from "./middlewares/apiKey.middleware.js";
import auth_router from "./routes/auth.router.js";
import user_router from "./routes/user.router.js";
import post_router from "./routes/post.router.js";
import community_router from "./routes/community.router.js";
import conversation_router from "./routes/conversation.router.js";
import message_router from "./routes/message.router.js";
import notification_router from "./routes/notification.router.js";
import explore_router from "./routes/explore.router.js";
import report_router from "./routes/report.router.js";
import trust_safety_router from "./routes/trustSafety.router.js";
import media_router from "./routes/media.router.js";
import cors from 'cors'
import corsOptions from "./config/cors.config.js";
import ENVIRONMENT from "./config/environment.config.js";
import swaggerUi from 'swagger-ui-express'
import swagger_options from "./docs/swagger.config.js";
import swaggerJsdoc from 'swagger-jsdoc'

//Se genera el spec OpenAPI juntando la base + los comentarios @openapi
const openapi_spec = swaggerJsdoc(swagger_options)

const PORT = ENVIRONMENT.PORT || 8080;
const app = express()

app.use(cors(corsOptions))

app.set('trust proxy', 1)

const isProduction = (process.env.NODE_ENV || ENVIRONMENT.NODE_ENV) === 'production'
app.use(helmet({
    // Permite que el frontend en otro origen consuma recursos/API y que Swagger UI cargue sus assets
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
    contentSecurityPolicy: {
        useDefaults: true,
        directives: {
            defaultSrc: ["'self'"],
            imgSrc: ["'self'", 'data:', 'https:'],
            scriptSrc: ["'self'", "'unsafe-inline'"],
            styleSrc: ["'self'", "'unsafe-inline'"]
        }
    },
    hsts: isProduction
        ? { maxAge: 15552000, includeSubDomains: true }
        : false
}))

app.use(loggerMiddleware)
app.use(ipBlacklistMiddleware)
app.use(express.json({ limit: '256kb' }))

// Ruta raíz para evitar el "Cannot GET /"
app.get('/', (req, res) => {
    res.json({ message: 'API Backend UTN funcionando correctamente 🚀' })
})

/* Documentacion Swagger UI (protegible opcionalmente mediante IP_WHITELIST) */
app.use('/api/docs', ipWhitelistMiddleware, swaggerUi.serve, swaggerUi.setup(openapi_spec))
app.get('/api/docs.json', ipWhitelistMiddleware, (request, response) => {
    response.json(openapi_spec)
})

/**
 * @openapi
 * /api/system/status:
 *   get:
 *     summary: Estado tecnico del servicio LOOP
 *     description: Endpoint tecnico de integracion protegido mediante API Key en el header x-api-key.
 *     tags: [System]
 *     security:
 *       - apiKeyAuth: []
 *     responses:
 *       '200':
 *         description: Estado del servicio obtenido correctamente
 *       '401':
 *         description: API Key ausente o invalida
 *       '503':
 *         description: API Key no configurada en el servidor
 */
/* Endpoint tecnico de integracion protegido exclusivamente con API Key (header x-api-key) */
app.get('/api/system/status', apiKeyMiddleware, (_request, response) => {
    return response.status(200).send({
        ok: true,
        status: 200,
        message: 'Estado del servicio obtenido correctamente',
        data: {
            service: 'LOOP API',
            status: 'operational',
            timestamp: new Date().toISOString()
        }
    })
})

// Garantiza conexion a MongoDB antes de procesar cualquier request de negocio (local y serverless)
const ensureDatabaseConnection = async (request, response, next) => {
    try {
        await connectMongoDB()
        next()
    } catch (error) {
        return response.status(503).send({
            ok: false,
            status: 503,
            message: 'No se pudo conectar a la base de datos'
        })
    }
}

// Rutas de la API
app.use('/api/auth', ensureDatabaseConnection, auth_router)
app.use('/api/users', ensureDatabaseConnection, user_router)
app.use('/api/posts', ensureDatabaseConnection, post_router)
app.use('/api/communities', ensureDatabaseConnection, community_router)
app.use('/api/conversations', ensureDatabaseConnection, conversation_router)
app.use('/api/messages', ensureDatabaseConnection, message_router)
app.use('/api/notifications', ensureDatabaseConnection, notification_router)
app.use('/api/explore', ensureDatabaseConnection, explore_router)
app.use('/api/reports', ensureDatabaseConnection, report_router)
app.use('/api/trust-safety', ensureDatabaseConnection, trust_safety_router)
app.use('/api/media', ensureDatabaseConnection, media_router)

app.use(errorHandlerMiddleware)

const httpServer = http.createServer(app)
initSocketServer(httpServer)

// En local se inicia el servidor HTTP+WebSocket; en Vercel (Fluid Compute) se exporta httpServer
if (!process.env.VERCEL) {
    connectMongoDB()
        .then(() => {
            httpServer.listen(
                PORT,
                () => {
                    console.log(
                        `El servidor se esta escuchando correctamente en http://localhost:${PORT}`
                    )
                }
            )
        })
        .catch(() => {
            console.error('No se pudo iniciar el servidor porque fallo la conexion a MongoDB')
            process.exit(1)
        })
}

export default httpServer; // Exporta http.Server para soportar Express + Socket.IO en Vercel Functions