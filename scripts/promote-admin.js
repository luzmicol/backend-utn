/**
 * Script CLI seguro (solo ejecucion controlada con acceso a .env) para designar
 * al primer administrador o superadministrador sin exponer endpoints publicos.
 *
 * Uso:
 *   node scripts/promote-admin.js <email_o_username> [--role=admin|superadmin] [--dry-run]
 */
import mongoose from 'mongoose'
import connectMongoDB from '../config/mongo.config.js'
import User from '../models/user.model.js'

const rawArgs = process.argv.slice(2)
const identifier = (rawArgs.find((a) => !a.startsWith('--')) || '').trim().toLowerCase()
const roleArg = rawArgs.find((a) => a.startsWith('--role='))
const targetRole = roleArg ? roleArg.split('=')[1].trim().toLowerCase() : 'admin'
const dryRun = rawArgs.includes('--dry-run')

if (!identifier || !['admin', 'superadmin'].includes(targetRole)) {
    console.error('Uso: node scripts/promote-admin.js <email_o_username> [--role=admin|superadmin] [--dry-run]')
    process.exit(1)
}

async function run() {
    await connectMongoDB()
    const user = await User.findOne({
        $or: [{ email: identifier }, { username: identifier }],
        activo: true
    })

    if (!user) {
        console.error(`Usuario activo no encontrado para: ${identifier}`)
        process.exit(1)
    }

    if (!user.email_verificado) {
        console.error(`El usuario debe tener su email verificado antes de ser promovido a ${targetRole}.`)
        process.exit(1)
    }

    if (dryRun) {
        console.log(`[DRY-RUN] Se promoveria a ${user.email} (${user._id}) de "${user.rol}" a "${targetRole}" e invalidarian sus sesiones.`)
        await mongoose.disconnect()
        return
    }

    user.rol = targetRole
    user.token_version = (user.token_version || 0) + 1
    await user.save()

    console.log(`Usuario promovido a ${targetRole} correctamente: ${user.email} (${user._id})`)
    await mongoose.disconnect()
}

run().catch((err) => {
    console.error('Error promoviendo administrador:', err?.message || err)
    process.exit(1)
})
