/**
 * Script controlado de inspeccion y sincronizacion de indices de MongoDB/Mongoose.
 * Por defecto opera en modo --dry-run (solo lectura / inventario de esquemas locales).
 * Para aplicar cambios en un entorno controlado se requiere: --apply --confirm
 *
 * Uso:
 *   node scripts/inspect-and-sync-indexes.js --dry-run
 *   node scripts/inspect-and-sync-indexes.js --apply --confirm
 */
import mongoose from 'mongoose'
import connectMongoDB from '../config/mongo.config.js'
import User from '../models/user.model.js'
import Report from '../models/report.model.js'
import Sanction from '../models/sanction.model.js'
import Appeal from '../models/appeal.model.js'
import ModerationLog from '../models/moderationLog.model.js'
import TrustAlert from '../models/trustAlert.model.js'
import SuspiciousEvent from '../models/suspiciousEvent.model.js'
import Policy from '../models/policy.model.js'

const MODELS = [User, Report, Sanction, Appeal, ModerationLog, TrustAlert, SuspiciousEvent, Policy]

const args = new Set(process.argv.slice(2))
const shouldApply = args.has('--apply') && args.has('--confirm')

async function run() {
    console.log(`=== LOOP INDEX INSPECTOR (mode=${shouldApply ? 'APPLY' : 'DRY-RUN'}) ===`)
    for (const Model of MODELS) {
        const declared = Model.schema.indexes()
        console.log(`- ${Model.modelName}: ${declared.length} indices declarados en schema`)
    }

    if (!shouldApply) {
        console.log('Modo dry-run finalizado. No se establecio conexion ni se modifico ninguna base de datos.')
        return
    }

    await connectMongoDB()
    for (const Model of MODELS) {
        const dropped = await Model.syncIndexes()
        console.log(`  syncIndexes(${Model.modelName}) completado. Indices eliminados: ${dropped.length}`)
    }
    await mongoose.disconnect()
}

run().catch((err) => {
    console.error('Error en inspect-and-sync-indexes:', err?.message || err)
    process.exit(1)
})
