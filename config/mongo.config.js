import mongoose from 'mongoose'
import ENVIRONMENT from './environment.config.js'

let connectionPromise = null
let listenersRegistered = false

export function getMongoConnectOptions() {
    const isServerless = Boolean(process.env.VERCEL)
    return {
        dbName: ENVIRONMENT.MONGO_DB_NAME,
        maxPoolSize: isServerless ? 10 : 15,
        minPoolSize: 0,
        serverSelectionTimeoutMS: 8000,
        socketTimeoutMS: 45000,
        connectTimeoutMS: 10000
    }
}

export function resetMongoConnectionStateForTests() {
    connectionPromise = null
}

function ensureConnectionListeners() {
    if (listenersRegistered || !mongoose.connection?.on) return
    listenersRegistered = true
    mongoose.connection.on('disconnected', () => {
        connectionPromise = null
    })
    mongoose.connection.on('error', () => {
        if (mongoose.connection.readyState !== 1) {
            connectionPromise = null
        }
    })
}

const connectMongoDB = async () => {
    ensureConnectionListeners()

    if (mongoose.connection.readyState === 1) {
        return mongoose.connection
    }

    // Si la conexion cayo (0 = disconnected, 3 = disconnecting), descartar promesas viejas para permitir reconexion
    if (mongoose.connection.readyState === 0 || mongoose.connection.readyState === 3) {
        connectionPromise = null
    }

    if (!connectionPromise) {
        connectionPromise = mongoose
            .connect(ENVIRONMENT.MONGO_DB_URI, getMongoConnectOptions())
            .then((db) => {
                console.log('MongoDB Conectado exitosamente')
                return db.connection
            })
            .catch((error) => {
                connectionPromise = null
                console.error('Error conectando MongoDB:', error.message || error)
                throw error
            })
    }

    return await connectionPromise
}

export default connectMongoDB
