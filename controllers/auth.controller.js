/* 
El controller maneja la parte HTTP de cada endpoint:
lee los datos que llegan en el request (body, params, query), los delega a los services
y arma la response con el status code correspondiente

Aqui NO va la logica de negocio: esa vive en ../services/auth.services.js
*/

import auth_service from "../services/auth.services.js"

/* 
Para enviar en una request HTTP info a una API usamos el body

Las consultas (request) tipo GET NO TIENEN body
El body puede ser de distintos tipos de dato:
    Hoy vamos a usar JSON, para poder usar JSON nuestra API debe estar preparada para recibir ese tipo de informacion
*/

export async function register(request, response) {

    const { username, email, password, fecha_nacimiento, accepted_terms, website, turnstile_token, cf_turnstile_response } = request.body || {}

    // Honeypot anti-bot silencioso: un usuario humano nunca completa este campo oculto
    if (typeof website === 'string' && website.trim().length > 0) {
        return response.status(400).send({
            ok: false,
            status: 400,
            message: 'Solicitud de registro invalida'
        })
    }

    const { verification_email_sent } = await auth_service.register(username, email, password, {
        fechaNacimiento: fecha_nacimiento,
        acceptedTerms: accepted_terms,
        turnstileToken: turnstile_token || cf_turnstile_response || null,
        remoteIp: request.ip || null
    })

    return response.status(201).send({
        ok: true,
        status: 201,
        message: verification_email_sent
            ? "User registered successfully"
            : "User registered, but verification email could not be sent",
        data: {
            verification_email_sent
        }
    })
}

export async function login(request, response) {
    const { email, password } = request.body || {}

    const loginResult = await auth_service.login(email, password)

    return response.status(200).send({
        ok: true,
        status: 200,
        message: loginResult.suspended
            ? "Tu cuenta se encuentra suspendida. Solo puedes consultar tus sanciones o presentar una apelacion."
            : "You have logged in successfully",
        data: loginResult
    })
}

/* 
El usuario llega a esta pantalla desde el link del mail
En el body recibimos el verification_token que se firma en el register
*/
export async function verify(request, response) {
    const { verification_token } = request.body || {}

    await auth_service.verify(verification_token)

    return response.status(200).send({
        ok: true,
        status: 200,
        message: "Email verified successfully"
    })
}

/* 
El usuario llega desde la pantalla /resend-email-verification del FRONTEND
El email viaja en los params porque es un tipo GET
*/
export async function resend(request, response) {
    const email = request.body?.email ?? request.params?.email

    const { message } = await auth_service.resend(email)

    return response.status(200).send({
        ok: true,
        status: 200,
        message: message
    })
}

/*
El usuario solicita recuperar su contraseña.
Recibimos el email desde el body y delegamos el envío del mail al service.
*/
export async function forgotPassword(request, response) {
    const { email } = request.body || {}

    const { message } = await auth_service.forgotPassword(email)

    return response.status(200).send({
        ok: true,
        status: 200,
        message: message
    })
}

/*
El usuario llega desde el link del mail de recuperación.
Recibimos el token y la nueva contraseña desde el body.
*/
export async function resetPassword(request, response) {
    const { reset_token, password } = request.body || {}

    const { message } = await auth_service.resetPassword(reset_token, password)

    return response.status(200).send({
        ok: true,
        status: 200,
        message: message
    })
}

export async function logoutAll(request, response) {
    const { message } = await auth_service.logoutAllSessions(request.user.id)

    return response.status(200).send({
        ok: true,
        status: 200,
        message: message
    })
}