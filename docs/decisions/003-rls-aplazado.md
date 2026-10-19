# 003 — Aislamiento por consulta y FK, RLS más adelante

V1 aplica `organizationId` en cada consulta, membresía verificada y claves foráneas compuestas. PostgreSQL Row-Level Security queda como defensa adicional cuando el pool de Prisma pueda fijar `SET LOCAL` por petición sin reutilizar mal las conexiones.
