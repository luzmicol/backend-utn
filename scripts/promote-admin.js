/**
 * Script CLI seguro (solo ejecucion local / servidor con acceso a .env) para designar
 * al primer administrador sin exponer ningun endpoint publico de autoasignacion.
 *
 * Uso:
 *   node scripts/promote-admin.js <email_o_username>
 */
import mongoose from 'mongoose'
import connectMongoDB from '../config/mongo.config.js'
import User from '../models/user.model.js'

const identifier = (process.argv[2] || '').trim().toLowerCase()

if (!identifier) {
    console.error('Uso: node scripts/promote-admin.js <email_o_username>')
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
        console.error('El usuario debe tener su email verificado antes de ser promovido a admin.')
        process.exit(1)
    }

    user.rol = 'admin'
    user.token_version = (user.token_version || 0) + 1
    await user.save()

    console.log(`Usuario promovido a admin correctamente: ${user.email} (${user._id})`)
    await mongoose.disconnect()
}

run().catch((err) => {
    console.error('Error promoviendo administrador:', err?.message || err)
    process.exit(1)
})
