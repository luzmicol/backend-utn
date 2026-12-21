import mongoose from 'mongoose'
import connectMongoDB from '../config/mongo.config.js'
import { cleanupExpiredUnverifiedAccounts } from '../services/unverifiedAccountCleanup.services.js'

function parseArgs(argv) {
    const dryRun = argv.includes('--dry-run')
    const hoursArg = argv.find((arg) => arg.startsWith('--hours='))
    const limitArg = argv.find((arg) => arg.startsWith('--limit='))

    return {
        dryRun,
        retentionHours: hoursArg ? Number(hoursArg.split('=')[1]) : 72,
        limit: limitArg ? Number(limitArg.split('=')[1]) : 100
    }
}

async function main() {
    const options = parseArgs(process.argv.slice(2))
    await connectMongoDB()
    try {
        const result = await cleanupExpiredUnverifiedAccounts(options)
        console.log(JSON.stringify(result, null, 2))
    } finally {
        await mongoose.disconnect()
    }
}

main().catch((error) => {
    console.error('[UnverifiedCleanupCLI] Error fatal:', error?.message || error)
    process.exit(1)
})
