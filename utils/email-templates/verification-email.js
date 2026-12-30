import { renderLoopEmail } from './loop-email-layout.js'

/*
Plantilla HTML y texto plano del correo de verificacion de cuenta de LOOP.
*/
export function verificationEmailText(verification_link) {
    return [
        'LOOP — Verificación de cuenta',
        '',
        'Recibiste este correo porque se inició el registro de una cuenta en LOOP con esta dirección.',
        '',
        'Para confirmar tu correo y activar tu cuenta, abrí el siguiente enlace (válido por 24 horas):',
        verification_link,
        '',
        'Si no iniciaste este registro, podés ignorar este correo con tranquilidad.',
        '',
        'LOOP · Mensaje automático, no respondas a este correo.'
    ].join('\n')
}

export default function verificationEmail(verification_link, { logoUrl } = {}) {
    return renderLoopEmail({
        documentTitle: 'LOOP — Verifica tu cuenta',
        preheader: 'Confirmá tu correo electrónico para activar tu cuenta en LOOP.',
        logoUrl,
        badgeLabel: 'Verificación de cuenta',
        heading: '¡Hola! Verificá tu cuenta en LOOP',
        bodyText:
            'Recibiste este correo porque iniciaste el registro de una cuenta en LOOP. Para confirmar tu dirección y activar tu cuenta, tocá el botón de abajo.',
        ctaLabel: 'Verificar mi correo',
        ctaUrl: verification_link,
        fallbackLabel: 'Verificar mi cuenta en LOOP',
        expiryNotice: 'Este enlace de verificación vence en 24 horas.',
        footerNote:
            'Si no iniciaste el registro en LOOP, podés ignorar este correo con tranquilidad.'
    })
}
