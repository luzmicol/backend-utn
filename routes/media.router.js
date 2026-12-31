import express from 'express'
import authMiddleware from '../middlewares/auth.middleware.js'
import { requireLegalNotRejected } from '../middlewares/legal.middleware.js'
import { requireNoRestriction } from '../middlewares/sanction.middleware.js'
import { uploadLimiter } from '../middlewares/rateLimit.middleware.js'
import {
    createUploadIntent,
    confirmUploadIntent,
    cancelUploadIntent,
    getUploadIntentStatus
} from '../controllers/media.controller.js'

const media_router = express.Router()

media_router.use(authMiddleware)
media_router.use(requireLegalNotRejected)

// Solicitar autorizacion de carga directa (Vercel Blob para image/gif, Cloudflare Stream para video)
media_router.post('/intents', requireNoRestriction('no_upload_media'), uploadLimiter, createUploadIntent)

// Confirmar carga contra el proveedor y registrar metadatos verificados
media_router.post('/intents/:upload_id/confirm', requireNoRestriction('no_upload_media'), uploadLimiter, confirmUploadIntent)

// Cancelar carga en curso o abandonada y liberar reserva
media_router.post('/intents/:upload_id/cancel', cancelUploadIntent)

// Consultar estado de procesamiento de una carga propia
media_router.get('/intents/:upload_id', getUploadIntentStatus)

export default media_router
