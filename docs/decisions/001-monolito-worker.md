# 001 — Monolito NestJS con worker separado

El worker no es un microservicio: comparte módulos con la API y se arranca con `worker.main.ts`. La comunicación es PostgreSQL + Redis/BullMQ, nunca memoria compartida. Así se cumple el proceso independiente sin duplicar el dominio.
