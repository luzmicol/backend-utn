import { fileURLToPath } from 'url'
import path from 'path'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

export const LOOP_EMAIL_LOGO_CID = 'loop-email-logo'
export const LOOP_EMAIL_LOGO_ATTACHMENT = {
    filename: 'loop-email-logo.png',
    path: path.join(__dirname, 'assets', 'loop-email-logo.png'),
    cid: LOOP_EMAIL_LOGO_CID,
    contentDisposition: 'inline'
}

/*
Sistema visual compartido para los correos transaccionales de LOOP.
Construido con tablas HTML y estilos inline para maxima compatibilidad con
Gmail, Outlook y clientes moviles.
*/
export function renderLoopEmail({
    documentTitle,
    preheader,
    logoUrl = `cid:${LOOP_EMAIL_LOGO_CID}`,
    badgeLabel,
    heading,
    bodyText,
    ctaLabel,
    ctaUrl,
    fallbackLabel,
    expiryNotice,
    footerNote
}) {
    const headerLogoMarkup = `<img src="${logoUrl}" alt="LOOP" width="148" height="51" style="display:block; width:148px; height:51px; max-width:100%; border:0; outline:none; text-decoration:none; margin:0 auto; font-family:'Inter','-apple-system','Segoe UI',Arial,sans-serif; font-size:24px; font-weight:800; letter-spacing:0.14em; color:#f5f3ff;" />`

    return `<!DOCTYPE html>
<html lang="es" xmlns="http://www.w3.org/1999/xhtml">
<head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta http-equiv="X-UA-Compatible" content="IE=edge" />
    <meta name="x-apple-disable-message-reformatting" />
    <title>${documentTitle}</title>
</head>
<body bgcolor="#09090d" style="margin:0; padding:0; background-color:#09090d; color:#f5f3ff; -webkit-font-smoothing:antialiased; -webkit-text-size-adjust:100%; -ms-text-size-adjust:100%;">

    <!-- Preheader oculto para vista previa en bandeja de entrada -->
    <div style="display:none; max-height:0; max-width:0; overflow:hidden; opacity:0; font-size:1px; line-height:1px; color:#09090d; mso-hide:all;">
        ${preheader}
    </div>

    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#09090d" style="width:100%; background-color:#09090d; border-collapse:collapse;">
        <tr>
            <td align="center" style="padding:28px 14px;">

                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%; max-width:540px; border-collapse:collapse;">

                    <!-- Encabezado con logo LOOP -->
                    <tr>
                        <td align="center" style="padding:0 0 18px;">
                            ${headerLogoMarkup}
                        </td>
                    </tr>

                    <!-- Tarjeta principal OLED -->
                    <tr>
                        <td bgcolor="#12121a" style="background-color:#12121a; border:1px solid #27253a; border-radius:16px;">

                            <!-- Franja superior violeta -->
                            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%; border-collapse:collapse;">
                                <tr>
                                    <td height="4" bgcolor="#8b5cf6" style="height:4px; line-height:4px; font-size:0; background-color:#8b5cf6; border-radius:16px 16px 0 0;">&nbsp;</td>
                                </tr>
                            </table>

                            <!-- Contenido interior -->
                            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%; border-collapse:collapse;">
                                <tr>
                                    <td style="padding:26px 24px 24px;">

                                        <p style="margin:0 0 8px; font-family:'Inter','-apple-system','Segoe UI',Arial,sans-serif; font-size:11px; font-weight:700; letter-spacing:0.1em; text-transform:uppercase; color:#c4b5fd;">
                                            ${badgeLabel}
                                        </p>

                                        <h1 style="margin:0 0 12px; font-family:'Inter','-apple-system','Segoe UI',Arial,sans-serif; font-size:22px; line-height:1.3; font-weight:700; color:#ffffff;">
                                            ${heading}
                                        </h1>

                                        <p style="margin:0 0 22px; font-family:'Inter','-apple-system','Segoe UI',Arial,sans-serif; font-size:15px; line-height:1.6; color:#c7c4d8;">
                                            ${bodyText}
                                        </p>

                                        <!-- Boton principal compatible con Gmail, Outlook y Apple Mail -->
                                        <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 22px; border-collapse:collapse;">
                                            <tr>
                                                <td align="center" bgcolor="#7c3aed" style="background-color:#7c3aed; border-radius:999px;">
                                                    <a href="${ctaUrl}" target="_blank" rel="noopener noreferrer"
                                                        style="display:inline-block; padding:13px 30px; border:1px solid #8b5cf6; border-radius:999px; font-family:'Inter','-apple-system','Segoe UI',Arial,sans-serif; font-size:15px; font-weight:600; color:#ffffff; text-decoration:none; mso-padding-alt:0;">
                                                        ${ctaLabel}
                                                    </a>
                                                </td>
                                            </tr>
                                        </table>

                                        <!-- Aviso de vencimiento -->
                                        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%; margin:0 0 18px; border-collapse:collapse;">
                                            <tr>
                                                <td bgcolor="#1a1828" style="background-color:#1a1828; border:1px solid #2e2a45; border-radius:10px; padding:12px 14px;">
                                                    <p style="margin:0; font-family:'Inter','-apple-system','Segoe UI',Arial,sans-serif; font-size:13px; line-height:1.5; color:#d8ccff;">
                                                        ${expiryNotice}
                                                    </p>
                                                </td>
                                            </tr>
                                        </table>

                                        <!-- Enlace alternativo clicable y copiable -->
                                        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%; border-collapse:collapse;">
                                            <tr>
                                                <td style="border-top:1px solid #27253a; padding-top:16px;">
                                                    <p style="margin:0 0 8px; font-family:'Inter','-apple-system','Segoe UI',Arial,sans-serif; font-size:12px; line-height:1.5; color:#a9a5bd;">
                                                        Si el bot&oacute;n no funciona, abr&iacute; o copi&aacute; este enlace en tu navegador:
                                                    </p>
                                                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%; border-collapse:collapse;">
                                                        <tr>
                                                            <td bgcolor="#09090d" style="background-color:#09090d; border:1px solid #27253a; border-radius:8px; padding:10px 12px;">
                                                                <a href="${ctaUrl}" target="_blank" rel="noopener noreferrer"
                                                                    style="font-family:Consolas,'Courier New',monospace; font-size:12px; line-height:1.5; color:#c4b5fd; text-decoration:underline; word-break:break-all; overflow-wrap:anywhere;">
                                                                    ${ctaUrl}
                                                                </a>
                                                            </td>
                                                        </tr>
                                                    </table>
                                                </td>
                                            </tr>
                                        </table>

                                    </td>
                                </tr>
                            </table>

                        </td>
                    </tr>

                    <!-- Pie compacto con identidad LOOP -->
                    <tr>
                        <td align="center" style="padding:18px 8px 0;">
                            <p style="margin:0 0 6px; font-family:'Inter','-apple-system','Segoe UI',Arial,sans-serif; font-size:11px; font-weight:700; letter-spacing:0.12em; text-transform:uppercase; color:#c4b5fd;">
                                CONECT&Aacute;. COMPART&Iacute;. DESCUBR&Iacute;.
                            </p>
                            <p style="margin:0 0 6px; font-family:'Inter','-apple-system','Segoe UI',Arial,sans-serif; font-size:12px; line-height:1.5; color:#a9a5bd;">
                                ${footerNote}
                            </p>
                            <p style="margin:0; font-family:'Inter','-apple-system','Segoe UI',Arial,sans-serif; font-size:11px; line-height:1.45; color:#88849e;">
                                &copy; LOOP &middot; Mensaje autom&aacute;tico, no respondas a este correo.
                            </p>
                        </td>
                    </tr>

                </table>

            </td>
        </tr>
    </table>

</body>
</html>`
}
