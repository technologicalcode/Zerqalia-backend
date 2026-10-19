# ZERQALIA backend

Visión de tus métricas en lenguaje humano. **Conecta. Pregunta. Comprende.**

API REST NestJS + worker BullMQ + PostgreSQL + Prisma. El frontend vive fuera de esta carpeta.

## Requisitos

- Node.js 22+
- pnpm 10 (`npm i -g pnpm@10`)
- Docker (PostgreSQL y Redis)

## Arranque local

```bash
cd backend
cp .env.example .env
# genera una clave de cifrado: openssl rand -hex 32  → ENCRYPTION_KEY
docker compose up -d postgres redis
pnpm install
pnpm prisma:generate
pnpm prisma:migrate:deploy
pnpm prisma:seed
pnpm dev:api      # http://localhost:3001
pnpm dev:worker   # proceso de colas
```

Con `QUEUE_DRIVER=inline` la API procesa ejecuciones y reportes en el mismo proceso (útil sin worker).

Swagger: [http://localhost:3001/docs](http://localhost:3001/docs)

## Demostración

Tras el seed:

- Usuario: `demo@zerqalia.app` / `demo1234`
- Organización: Clínica Demo
- Dos fuentes **simuladas** (Clínica Norte y Clínica Sur), no sistemas reales

Pregunta de ejemplo:

> Compara las atenciones de este mes con el mes anterior y genera un Excel con las diferencias

`POST /api/v1/conversations/:id/messages` encola la ejecución. Consulta `GET /api/v1/executions/:id` y descarga el Excel cuando el reporte esté `READY`.

## Proveedor de IA

`IA_PROVIDER` (alias `AI_PROVIDER`): `mock` | `openai` | `groq` | `deepseek`.

Misma idea que BBS: se usa el preferido y, si falla, el siguiente con clave. Claves en `.env`:

```
IA_PROVIDER=openai
OPENAI_API_KEY=
OPENAI_MODEL=gpt-4.1-mini
GROQ_API_KEY=
DEEPSEEK_API_KEY=
DEEPSEEK_MODEL=deepseek-chat
```

Sin keys el proceso arranca con `mock`. El orquestador no cambia.

## Registro de empresas

`POST /api/v1/auth/register` crea usuario, organización, rol OWNER y plan Starter en una transacción. El RUC no es obligatorio. Ver [docs/auth.md](docs/auth.md) y el contrato en [docs/api.md](docs/api.md).

En desarrollo el onboarding de cuatro pasos vive en `/registrar` del frontend. Se puede omitir la conexión de APIs.

## Pruebas

```bash
pnpm test          # unitarias (sin Docker)
pnpm test:e2e      # requiere Postgres en DATABASE_URL
pnpm typecheck
pnpm lint
```

## Docker completo

```bash
docker compose up --build
```

Levanta PostgreSQL, Redis, API y worker.

## Variables

Ver `.env.example`. Obligatorio: `DATABASE_URL`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` (≥32), `ENCRYPTION_KEY` (64 hex).

En producción deja `ALLOW_PRIVATE_NETWORKS=false` y `ALLOW_INSECURE_HTTP=false`.
