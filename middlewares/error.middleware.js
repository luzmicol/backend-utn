// Middleware centralizado de errores de LOOP.
// Garantiza que nunca se filtren stack traces ni detalles internos en respuestas HTTP.
function errorHandlerMiddleware(error, _request, response, _next) {
    // Payload demasiado grande (express.json limit)
    if (error?.type === 'entity.too.large' || error?.status === 413) {
        return response.status(413).send({
            ok: false,
            status: 413,
            message: 'El cuerpo de la solicitud excede el tamano maximo permitido'
        })
    }

    // JSON malformado en el body
    if (error instanceof SyntaxError && error.status === 400 && 'body' in error) {
        return response.status(400).send({
            ok: false,
            status: 400,
            message: 'JSON malformado en el cuerpo de la solicitud'
        })
    }

    // Error esperable del sistema (ServerError)
    if (error?.status) {
        const body = {
            ok: false,
            status: error.status,
            message: error.message
        }

        if (error.code) {
            body.code = error.code
        }

        return response.status(error.status).send(body)
    }

    // Error inesperado: loguear solo en servidor, responder generico al cliente
    console.error('[Middleware de Error]:', error?.stack || error?.message || error)
    return response.status(500).send({
        ok: false,
        status: 500,
        message: 'Internal server error'
    })
}

export default errorHandlerMiddleware
