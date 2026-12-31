import mongoose from "mongoose"

/* 
mongoose trabaja con schemas, basicamente nos permite definir que tipo de dato/estructura guardara un documento en una coleccion
*/
const userSchema = new mongoose.Schema(
    {
        nombre: {
            type: String,
            required: true,
        },
        username: {
            type: String,
            trim: true,
            lowercase: true,
            unique: true,
            sparse: true
        },
        username_last_changed_at: {
            type: Date,
            default: null
        },
        avatar_url: {
            type: String,
            default: ''
        },
        bio: {
            type: String,
            default: '',
            trim: true,
            maxlength: 160
        },
        email: {
            type: String,
            required: true,
            unique: true,
            trim: true,
            lowercase: true
        },
        password: {
            type: String,
            required: true
        },
        fecha_creacion: {
            type: Date,
            default: Date.now
        },
        activo: {
            type: Boolean,
            default: true
        },
        inactivation_reason: {
            type: String,
            enum: [null, 'temp_suspension', 'perm_suspension', 'admin_deactivation', 'self_deleted'],
            default: null
        },
        rol: {
            type: String,
            enum: ['user', 'community_moderator', 'analyst', 'junior_moderator', 'moderator', 'admin', 'superadmin'],
            default: 'user'
        },
        ultima_actividad: {
            type: Date,
            default: null
        },
        fecha_nacimiento: {
            type: Date,
            default: null
        },
        bajo_observacion: {
            type: Boolean,
            default: false
        },
        legal_acceptance: {
            terms_version: { type: String, default: '' },
            privacy_version: { type: String, default: '' },
            guidelines_version: { type: String, default: '' },
            accepted_at: { type: Date, default: null }
        },
        legal_status: {
            state: { type: String, enum: ['accepted', 'pending', 'rejected'], default: 'pending' },
            rejected_at: { type: Date, default: null },
            grace_deadline: { type: Date, default: null }
        },
        dm_privacy: {
            type: String,
            enum: ['all', 'following', 'none'],
            default: 'all'
        },
        notification_preferences: {
            likes: { type: Boolean, default: true },
            comments: { type: Boolean, default: true },
            mentions: { type: Boolean, default: true },
            follows: { type: Boolean, default: true },
            messages: { type: Boolean, default: true },
            reposts: { type: Boolean, default: true }
        },
        muted_users: {
            type: [{
                usuario: { type: mongoose.Schema.Types.ObjectId, ref: 'Usuario', required: true },
                mute_posts: { type: Boolean, default: true },
                mute_notifications: { type: Boolean, default: true },
                fecha: { type: Date, default: Date.now }
            }],
            default: []
        },
        notas_internas: {
            type: [{
                fk_id_autor: { type: mongoose.Schema.Types.ObjectId, ref: 'Usuario', required: true },
                contenido: { type: String, required: true, trim: true, maxlength: 1000 },
                fecha: { type: Date, default: Date.now }
            }],
            default: []
        },
        token_version: {
            type: Number,
            default: 0
        },
        email_verificado: {
            type: Boolean,
            default: false
        },
        /*
        jti del ultimo mail de recuperacion enviado.
        Es la base del uso unico del token: al pedir uno nuevo se sobrescribe
        (queda invalidado el anterior) y al usarse se pone en null.
        */
        password_reset_jti: {
            type: String,
            default: null
        },
        active_conversation_id: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'Conversacion',
            default: null
        },
        active_conversation_at: {
            type: Date,
            default: null
        },
        active_conversation_sessions: {
            type: [
                {
                    session_id: { type: String, required: true },
                    conversation_id: {
                        type: mongoose.Schema.Types.ObjectId,
                        ref: 'Conversacion',
                        required: true
                    },
                    updated_at: { type: Date, required: true }
                }
            ],
            default: []
        }
    },
    {
        toJSON: {
            transform: (_doc, ret) => {
                delete ret.password
                delete ret.password_reset_jti
                delete ret.token_version
                delete ret.active_conversation_id
                delete ret.active_conversation_at
                delete ret.active_conversation_sessions
                delete ret.notas_internas
                delete ret.bajo_observacion
                delete ret.fecha_nacimiento
                delete ret.inactivation_reason
                if (ret.bio === undefined || ret.bio === null) {
                    ret.bio = ''
                }
                return ret
            }
        }
    }
)

userSchema.index({ activo: 1, fecha_creacion: -1, _id: -1 })
userSchema.index({ activo: 1, email_verificado: 1, fecha_creacion: -1, _id: -1 })
userSchema.index({ email_verificado: 1, fecha_creacion: 1 })

export const USER_COLLECTION_NAME = 'Usuario'
const User = mongoose.model(USER_COLLECTION_NAME, userSchema)

export default User 