import media_service from '../services/media/media.services.js'

export async function createUploadIntent(request, response) {
    const { media_type, mime_type, size_bytes, trim_start, trim_end, mute } = request.body || {}
    const result = await media_service.createUploadIntent(request.user.id, {
        media_type,
        mime_type,
        size_bytes,
        trim_start,
        trim_end,
        mute
    })

    return response.status(201).send({
        ok: true,
        status: 201,
        message: 'Autorizacion de carga multimedia generada correctamente',
        data: result
    })
}

export async function confirmUploadIntent(request, response) {
    const { upload_id } = request.params
    const { url, width, height, poster_time, poster_url } = request.body || {}
    const intent = await media_service.confirmUploadIntent(request.user.id, upload_id, {
        url,
        width,
        height,
        poster_time,
        poster_url
    })

    return response.status(200).send({
        ok: true,
        status: 200,
        message: 'Carga multimedia confirmada correctamente',
        data: { intent }
    })
}

export async function cancelUploadIntent(request, response) {
    const { upload_id } = request.params
    const result = await media_service.cancelUploadIntent(request.user.id, upload_id)

    return response.status(200).send({
        ok: true,
        status: 200,
        message: 'Carga multimedia cancelada correctamente',
        data: result
    })
}

export async function getUploadIntentStatus(request, response) {
    const { upload_id } = request.params
    const intent = await media_service.getUploadIntentStatus(request.user.id, upload_id)

    return response.status(200).send({
        ok: true,
        status: 200,
        message: 'Estado de carga multimedia obtenido correctamente',
        data: { intent }
    })
}
