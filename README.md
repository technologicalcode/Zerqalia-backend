# zerqalia-backend

NestJS · PostgreSQL · Prisma · BullMQ · Redis

**ZERQALIA Backend V1** — Conecta. Pregunta. Comprende.

API y worker para la plataforma de métricas en lenguaje humano. El backend conecta APIs declaradas, exige contexto funcional aprobado y explica resultados reales usando IA.

## Setup local

```bash
cp .env.example .env
docker compose up -d postgres redis
pnpm install
pnpm prisma:generate
pnpm prisma migrate deploy
pnpm prisma:seed
pnpm dev:api
```

En otra terminal (opcional, para procesar colas):
```bash
pnpm dev:worker
```

Documentación Swagger: `http://localhost:3000/docs`

## Arquitectura

| Componente | Descripción |
|---|---|
| `apps/api` | Servidor HTTP REST (`/api/v1`) — NestJS |
| `apps/worker` | Worker BullMQ independiente — mismos módulos que la API |
| `packages/shared` | Tipos, contratos Zod y utilidades compartidas |
| `prisma/` | Schema y migraciones PostgreSQL |

Ver [docs/architecture.md](./docs/architecture.md) para el flujo completo.

## Variables de entorno clave

| Variable | Descripción |
|---|---|
| `DATABASE_URL` | PostgreSQL connection string |
| `REDIS_URL` | Redis URL para BullMQ |
| `JWT_SECRET` | Secreto para firmar tokens |
| `ENCRYPTION_KEY` | AES-256-GCM para credenciales de integración |
| `AI_PROVIDER` | `mock` \| `openai` \| `groq` \| `deepseek` |
| `OPENAI_API_KEY` | Clave OpenAI (opcional si `AI_PROVIDER=mock`) |

## Scripts

```bash
pnpm dev:api              # API en modo desarrollo
pnpm dev:worker           # Worker en modo desarrollo
pnpm test                 # Tests unitarios
pnpm test:e2e             # Tests e2e
pnpm prisma:migrate       # Nueva migración
pnpm prisma:studio        # Prisma Studio (UI de base de datos)
pnpm build                # Build de producción (api + worker + shared)
```

## Decisiones de arquitectura

- [001 — Monolito NestJS con worker separado](./docs/decisions/001-monolito-worker.md)
- [002 — Solo operaciones GET ejecutables en V1](./docs/decisions/002-solo-get-en-v1.md)
- [003 — Aislamiento por consulta y FK, RLS más adelante](./docs/decisions/003-rls-aplazado.md)
- [004 — Proveedores de IA intercambiables](./docs/decisions/004-proveedores-ia.md)
