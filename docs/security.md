# Seguridad — V1

Implementado:

- JWT de acceso corto y refresh rotativo hasheado
- Argon2id
- RBAC OWNER / ADMIN / ANALYST / VIEWER
- Aislamiento por membresía y `organizationId` en FKs
- Helmet, CORS, rate limit en login/registro
- Validación de DTOs
- Cifrado AES-256-GCM de secretos de integración
- Política SSRF (HTTPS, bloqueo de redes privadas y metadatos)
- La IA no elige URLs; solo `operationId` del catálogo aprobado
- Solo GET ejecutable
- Auditoría de altas, roles, contextos, ejecuciones y reportes
- Redacción en logs (`authorization`, tokens)

Pendiente antes de producción:

- Row-Level Security en PostgreSQL
- KMS real para `ENCRYPTION_KEY`
- Agente de red privada para clientes sin API pública
- Evaluación formal de cumplimiento (no se afirma certificación)
- WAF / límites de abuso más finos en el edge
- Revisión de retención de `resultSummary` (puede incluir datos de negocio)
