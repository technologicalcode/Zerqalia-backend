# Arquitectura — ZERQALIA backend V1

ZERQALIA traduce métricas de sistemas existentes a lenguaje humano. El backend no reemplaza el sistema origen: conecta APIs declaradas, exige contexto funcional aprobado y explica resultados reales.

## Procesos

- `apps/api`: HTTP NestJS bajo `/api/v1`.
- `apps/worker`: proceso independiente que consume colas BullMQ (misma base de código, entry `worker.main.ts`).
- PostgreSQL es la fuente de verdad (tenants, cuotas, auditoría, ejecuciones).
- Redis + BullMQ coordinan trabajos. En pruebas, `QUEUE_DRIVER=inline` ejecuta el mismo código de forma síncrona.

## Flujo de una pregunta

1. El usuario autenticado envía un mensaje.
2. Se crea un `ExecutionRun` y se encola.
3. El orquestador pide un plan a `AIProvider` (mock, OpenAI, Groq o DeepSeek, con fallback).
4. El backend valida el plan (Zod, catálogo, GET, contexto aprobado, cuota).
5. El motor ejecuta operaciones REST o el adaptador `DEMO_REST`.
6. Un normalizador determinista combina filas.
7. La IA explica únicamente esos resultados.
8. Si el plan pide Excel/PDF, el worker genera el archivo en almacenamiento privado.

La IA nunca elige URLs, SQL ni credenciales. Solo puede referirse a `operationId` del catálogo.

## Multi-empresa

Cada recurso de cliente lleva `organizationId`. Las relaciones hijas usan claves compuestas `(id, organizationId)` para impedir cruces entre tenants. Los servicios vuelven a comprobar la membresía; un `organizationId` enviado por el cliente no se confía sin membresía. Una organización `SUSPENDED` no puede usarse aunque el UUID se conozca.

El alta de una empresa no consume cuota de IA. El plan `starter` se asigna en la misma transacción del registro.

## Secretos

Las credenciales de integración se cifran con AES-256-GCM (`ENCRYPTION_KEY`). No se devuelven en la API ni se envían a la IA. La clave está pensada para rotarse más adelante con KMS.
