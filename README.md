# LOOP — Backend API

API REST y servidor de eventos en tiempo real de **LOOP**, una red social Full Stack desarrollada como proyecto de portfolio profesional (React, Vite, Express, MongoDB, Socket.IO, Upstash Redis, Vercel Blob y Cloudinary).

> **Alcance del proyecto:** LOOP es una beta funcional de portfolio diseñada con estándares reales de seguridad, privacidad, moderación y experiencia de usuario, manteniendo una infraestructura proporcional al proyecto (Vercel Serverless + MongoDB Atlas + Upstash Redis opcional con fallback en memoria).

---

## 1. Funcionalidades principales

- **Autenticación, sesiones y seguridad:**
  - Registro con validación de edad mínima (`>= 16` años), verificación de email con Nodemailer, recuperación de contraseña de un solo uso (`password_reset_jti`) y cierre de todas las sesiones (`token_version` + `POST /api/auth/logout-all`).
  - JWT Bearer con validación de estado de cuenta en MongoDB, revocación de sesiones y token restringido `appeal_only` para que cuentas suspendidas puedan apelar sin recuperar acceso social.
  - Rate limiting distribuido vía Upstash Redis REST con fallback local acotado y circuit breaker con backoff exponencial.
  - Helmet, CORS configurable, IP blacklist/whitelist opcionales, sanitización anti-NoSQL injection y middleware centralizado de errores sin fuga de stack traces.
- **Publicaciones y multimedia:**
  - Publicaciones con texto, menciones `@username`, carrusel de hasta 5 imágenes/GIFs (optimizadas con `sharp` y almacenadas en Vercel Blob) o video horizontal vía Cloudinary con validación de intents y dominios confiables.
  - Edición con indicador `editado` / `fecha_edicion`, eliminación lógica con limpieza en cascada de assets no referenciados y búsqueda real de publicaciones (`GET /api/posts/search`).
- **Interacciones sociales, privacidad y bloqueos:**
  - Likes, comentarios, reposts, guardados (bookmarks) y seguimiento.
  - Bloqueos bidireccionales aplicados en backend en publicaciones, likes, comentarios, reposts, búsquedas, perfiles, seguimiento, mensajería, notificaciones y salas Socket.IO.
  - Silencios independientes: silenciar publicaciones (`mute_posts`), silenciar notificaciones de usuario (`mute_notifications`) y silenciar conversaciones (`silenciada_por`).
  - Privacidad de mensajes directos (`dm_privacy`: `all`, `following`, `none`) evaluada en backend y protección de menores de 16–17 años (`assertMinorMessagingSafety`).
- **Explorar y comunidades:**
  - Tendencias de 7 días con caché Redis + LRU local, protección contra cache stampede (`inFlightTrending`), `allowDiskUse` y `maxTimeMS`.
  - Recomendaciones *Para vos*, búsqueda paginada de personas, publicaciones y comunidades (`GET /api/communities?q=&page=&limit=`).
  - Comunidades con roles (`owner`, `user`), publicación fijada, membresías y limpieza en cascada.
- **Mensajería y tiempo real:**
  - Conversaciones 1-a-1 y grupales con roles (`owner`, `admin`, `member`), solicitudes pendientes, respuestas con cita, reenvío, compartir publicaciones, estados `entregado_a`/`leido_por`, eliminación individual (`eliminada_por`) con reaparición al recibir mensajes nuevos y eventos Socket.IO (presencia, typing, mensajes y notificaciones).
- **Notificaciones:**
  - Preferencias granulares in-app (`likes`, `comments`, `mentions`, `follows`, `messages`, `reposts`), deduplicación de comentarios/menciones, paginación y contadores en vivo.
- **Moderación, Trust & Safety y cumplimiento legal:**
  - Jerarquía estricta de roles (`user`, `moderator`, `admin`, `superadmin`) mediante `permissions.util.js`.
  - Denuncias sobre publicaciones, comentarios, usuarios, comunidades, mensajes y conversaciones; sanciones temporales (con reactivación automática segura diferenciada de desactivaciones administrativas) y permanentes, apelaciones, alertas y logs de auditoría.
  - Control de aceptación legal versionada (`legal.middleware.js`).

---

## 2. Stack técnico

- **Runtime y Framework:** Node.js (ESM), Express `^5.2.1`
- **Base de datos y ODM:** MongoDB, Mongoose `^9.10.1`
- **Tiempo real:** Socket.IO `^4.8.4`
- **Caché / Rate Limit:** Upstash Redis REST API (opcional, con fallback en memoria)
- **Seguridad y Auth:** `jsonwebtoken`, `bcrypt`, `helmet`, `cors`, `express-rate-limit`
- **Multimedia y correo:** `multer`, `sharp`, `@vercel/blob`, Cloudinary (REST), `nodemailer`
- **Documentación API:** `swagger-jsdoc`, `swagger-ui-express`

---

## 3. Arquitectura

```text
Request → routes/ → middlewares/ → controllers/ → services/ → repositories/ → models/ (MongoDB)
```

```text
Backend/
├── config/               # MongoDB (pool/reconexión), Redis REST, Socket.IO, CORS, entorno y correo
├── controllers/          # Controladores HTTP por módulo
├── docs/                 # Configuración OpenAPI/Swagger y colección Postman
├── middlewares/          # Auth JWT, legal, roles, rate limit distribuido, errores, IP access y Multer
├── models/               # Esquemas Mongoose e índices
├── repositories/         # Consultas lean/paginadas y agregaciones con maxTimeMS
├── routes/               # Routers Express por módulo
├── services/             # Lógica de negocio, permisos, bloqueos, moderación y multimedia
├── tests/                # Suite de 100 tests automatizados aislados (node:test, sin escrituras en Atlas)
├── utils/                # Permisos, validación legal, menciones, bcrypt, errores y plantillas
└── main.js               # Punto de entrada HTTP + Socket.IO (local y Vercel)
```

---

## 4. Instalación y ejecución local

```bash
# 1. Instalar dependencias
npm install

# 2. Configurar variables de entorno (nunca subir .env al repositorio)
cp .env.example .env

# 3. Desarrollo con recarga automática
npm run dev

# 4. Ejecución normal
npm start
```

El servidor escucha por defecto en `http://localhost:8080`.

---

## 5. Variables de entorno

Usar placeholders locales en `.env` (referencia en [`.env.example`](./.env.example)):

| Variable | Obligatoria | Descripción | Ejemplo |
| :--- | :---: | :--- | :--- |
| `PORT` | No | Puerto local de Express (default `8080`). | `8080` |
| `NODE_ENV` | No | Entorno (`development` \| `production`). | `development` |
| `MONGO_DB_URI` | Sí | URI de conexión a MongoDB. | `mongodb+srv://USER:PASS@CLUSTER.mongodb.net/` |
| `MONGO_DB_NAME` | Sí | Nombre de la base de datos. | `loop_db` |
| `JWT_SECRET_KEY` | Sí | Secreto para firmar tokens JWT. | `reemplazar_por_secreto_largo` |
| `GMAIL_USER` | Sí | Cuenta SMTP remitente. | `tu_correo@ejemplo.com` |
| `GMAIL_PASSWORD` | Sí | App Password SMTP. | `xxxx_xxxx_xxxx_xxxx` |
| `URL_FRONTEND` | Sí | URL base del frontend (CORS y enlaces). | `http://localhost:5173` |
| `CORS_ORIGINS` | No | Orígenes adicionales permitidos (CSV). | `https://preview.ejemplo.app` |
| `BLOB_READ_WRITE_TOKEN` | Opcional* | Token de Vercel Blob (*imágenes/avatares). | `vercel_blob_rw_placeholder` |
| `CLOUDINARY_CLOUD_NAME` / `API_KEY` / `API_SECRET` | Opcional* | Credenciales Cloudinary (*videos). | `placeholder` |
| `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` | No | Caché y rate limit distribuido (si falta, usa fallback local). | `https://placeholder.upstash.io` |
| `IP_BLACKLIST` / `IP_WHITELIST` | No | Control opcional de IPs (CSV). | `127.0.0.1,::1` |
| `API_KEY` | No | Clave para `GET /api/system/status` (`x-api-key`). | `clave_api_placeholder` |

---

## 6. Tests y comandos disponibles

```bash
npm test      # Ejecuta la suite completa (100 tests aislados con mocks vía node --test)
npm run dev   # Inicia el servidor en modo watch
npm start     # Inicia el servidor
```

Documentación interactiva local: `http://localhost:8080/api/docs` y `http://localhost:8080/api/docs.json`.

---

## 7. Limitaciones conocidas (entorno portfolio / Vercel Serverless)

- **Socket.IO en multi-instancia serverless:** El estado de presencia (`onlineSocketsByUser`, `lastSeenByUser`) vive en memoria por instancia (sin Redis Adapter). La seguridad ante revocación de sesiones y suspensiones se garantiza mediante revalidación contra MongoDB (`revalidateSocketSession` y `authMiddleware`) y desconexión al reconectar.
- **Búsquedas sin motor externo:** Las búsquedas de publicaciones y comunidades utilizan consultas MongoDB escapadas y paginadas con `maxTimeMS(8000)`, proporcionales al volumen de una beta de portfolio.
- **Dependencias transitivas:** Existen avisos transitivos conocidos (`zod` bajo `@vercel/blob@2.9.0` y `glob`/`minimatch` bajo `swagger-jsdoc@6.3.0`) cuya resolución requiere upgrades breaking (`@vercel/blob@3` / downgrade de `swagger-jsdoc`), por lo que no se aplican con `--force`.
