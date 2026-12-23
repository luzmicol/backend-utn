/**
 * Verifica la presencia de variables de entorno requeridas y opcionales de LOOP
 * usando los nombres exactos de config/environment.config.js, sin imprimir jamas sus valores.
 *
 * Uso: node scripts/check-env-config.js
 */
import 'dotenv/config'

const REQUIRED_VARS = [
    'MONGO_DB_URI',
    'MONGO_DB_NAME',
    'JWT_SECRET_KEY',
    'URL_FRONTEND'
]

const OPTIONAL_GROUPS = [
    { name: 'Upstash Redis / Vercel KV', vars: ['UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN', 'KV_REST_API_URL', 'KV_REST_API_TOKEN'] },
    { name: 'Email SMTP (Gmail)', vars: ['GMAIL_USER', 'GMAIL_PASSWORD'] },
    { name: 'Vercel Blob', vars: ['BLOB_READ_WRITE_TOKEN'] },
    { name: 'Cloudinary', vars: ['CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET'] },
    { name: 'Cloudflare Turnstile', vars: ['TURNSTILE_SECRET_KEY'] }
]

let missingRequired = 0
console.log('=== LOOP ENV READINESS CHECK (solo nombres, nunca valores) ===')
for (const key of REQUIRED_VARS) {
    const present = Boolean(process.env[key] && String(process.env[key]).trim())
    console.log(`[REQ] ${key}: ${present ? 'OK' : 'MISSING'}`)
    if (!present) missingRequired += 1
}

for (const group of OPTIONAL_GROUPS) {
    const configured = group.vars.filter((k) => Boolean(process.env[k] && String(process.env[k]).trim()))
    console.log(`[OPT] ${group.name}: ${configured.length > 0 ? `${configured.length}/${group.vars.length} vars configuradas` : 'no configurado'}`)
}

if (missingRequired > 0) {
    console.error(`Faltan ${missingRequired} variables obligatorias.`)
    process.exit(1)
}
console.log('Todas las variables obligatorias estan presentes.')
