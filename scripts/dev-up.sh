#!/usr/bin/env bash
# Levanta Postgres/Redis, prepara Prisma y arranca la API (y opcionalmente el worker).
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

WITH_WORKER=false
RUN_SEED=false
FULL_RESET=false

for arg in "$@"; do
  case "$arg" in
    --worker) WITH_WORKER=true ;;
    --seed) RUN_SEED=true ;;
    --reset) FULL_RESET=true; RUN_SEED=true ;;
    -h|--help)
      cat <<'EOF'
Uso:
  pnpm dev              Docker + migraciones + API (conserva datos)
  pnpm dev:seed         Igual + seed demo (upsert, no borra otras orgs)
  pnpm dev:reset        Borra la BD, migra de cero + seed + API
  pnpm dev -- --worker  Añade el worker BullMQ en la misma terminal

Flags:
  --seed    Ejecuta prisma db seed
  --reset   prisma migrate reset --force (destructivo) y luego seed
  --worker  Arranca pnpm dev:worker en segundo plano
EOF
      exit 0
      ;;
  esac
done

if [[ "$FULL_RESET" == true ]]; then
  echo "⚠️  dev:reset vacía la base de datos local y vuelve a cargar el seed."
fi

if [[ ! -f .env ]]; then
  cp .env.example .env
  echo "→ Creado .env desde .env.example (revisa JWT_* y ENCRYPTION_KEY)."
fi

if [[ ! -d node_modules ]]; then
  echo "→ pnpm install…"
  pnpm install
fi

echo "→ Docker: postgres + redis"
docker compose up -d postgres redis

echo "→ Esperando Postgres…"
ready=false
for _ in $(seq 1 45); do
  if docker compose exec -T postgres pg_isready -U zerqalia -d zerqalia >/dev/null 2>&1; then
    ready=true
    break
  fi
  sleep 1
done
if [[ "$ready" != true ]]; then
  echo "Postgres no respondió a tiempo. ¿Puerto 5432 publicado? Prueba: docker compose up -d --force-recreate postgres"
  exit 1
fi

pnpm prisma:generate

if [[ "$FULL_RESET" == true ]]; then
  echo "→ prisma migrate reset (borra datos, aplica migraciones, seed)"
  pnpm prisma:reset
elif [[ "$RUN_SEED" == true ]]; then
  pnpm prisma:migrate:deploy
  echo "→ prisma db seed (cuentas demo)"
  pnpm prisma:seed
else
  pnpm prisma:migrate:deploy
fi

PORT="$(grep -E '^PORT=' .env 2>/dev/null | cut -d= -f2- || echo 3001)"
echo "→ Swagger: http://localhost:${PORT}/docs"

cleanup() {
  if [[ -n "${WORKER_PID:-}" ]]; then
    kill "$WORKER_PID" 2>/dev/null || true
  fi
}
trap cleanup EXIT INT TERM

if [[ "$WITH_WORKER" == true ]]; then
  echo "→ Worker (BullMQ) en segundo plano"
  pnpm dev:worker &
  WORKER_PID=$!
fi

exec pnpm dev:api
