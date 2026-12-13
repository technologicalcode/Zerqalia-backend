# Contratos de la API (`/api/v1`)

Autenticación: `Authorization: Bearer <accessToken>`. Refresh token en el cuerpo JSON, no en cookies.

Errores:

```json
{ "error": { "code": "FORBIDDEN", "message": "...", "correlationId": "..." } }
```

## Auth
- `POST /auth/register` — contrato nuevo o plano (compatibilidad). Cabecera opcional `Idempotency-Key`.
- `POST /auth/login` `{ email, password }` → `{ accessToken, refreshToken, user }`
- `POST /auth/refresh` `{ refreshToken }`
- `POST /auth/logout` `{ refreshToken }`
- `POST /auth/verify-email` `{ token }`
- `POST /auth/resend-verification` `{ email }` (respuesta uniforme, no revela si el correo existe)
- `POST /auth/accept-invitation` `{ token, name, password, email? }`
- `GET /auth/me`

Registro (preferido):

```json
{
  "company": {
    "name": "Clínica Andina",
    "countryCode": "PE",
    "timezone": "America/Lima",
    "industry": "salud",
    "legalName": null,
    "taxId": null
  },
  "admin": {
    "name": "Ada Lovelace",
    "email": "ada@empresa.pe",
    "password": "••••••••",
    "acceptTerms": true
  }
}
```

Respuesta (sin hashes ni secretos):

```json
{
  "user": { "id": "…", "email": "…", "name": "…", "emailVerified": false, "termsAccepted": true },
  "organization": {
    "id": "…",
    "name": "Clínica Andina",
    "slug": "clinica-andina-ab12cd",
    "status": "ONBOARDING",
    "onboardingStatus": "INTEGRATION_PENDING",
    "countryCode": "PE",
    "timezone": "America/Lima"
  },
  "registrationStatus": "created",
  "emailVerified": false,
  "accessToken": "…",
  "refreshToken": "…",
  "tokenType": "Bearer",
  "expiresIn": "15m"
}
```

El contrato plano `{ name, email, password, organizationName }` sigue funcionando (país `PE`, zona `America/Lima`).

## Organizaciones
- `GET /organizations`
- `GET|PATCH /organizations/:organizationId`
- `GET|PATCH /organizations/:organizationId/onboarding`
- `GET|POST /organizations/:organizationId/members`
- `PATCH /organizations/:organizationId/members/:memberId`

`PATCH .../onboarding` solo admite `{ "action": "skip_integration" }`. El cliente no puede fijar `COMPLETED` a mano. Una prueba de conexión exitosa también completa el onboarding. Omitir no crea integraciones.

## Fuentes — autenticaciones (listado)

- `GET /organizations/:organizationId/sources/authentications` — todas las autenticaciones de la org (opcional `?baseRouteId=` = id de Integration). Sin secretos; incluye `baseRoute` (`baseUrl`, nombre) para el selector del UI.
- `GET /organizations/:organizationId/auth-routes` — alias (`?integrationId=`). Misma respuesta.

Alta/edición/prueba de autenticaciones: pendiente de CRUD en `/sources/authentications` (hoy la tabla `AuthRoute` existe; el listado devuelve `[]` hasta persistir registros).

## Integraciones y OpenAPI
- `GET|POST /organizations/:organizationId/integrations`
- `POST /organizations/:organizationId/integrations/demo/bootstrap` — crea (o repara) las fuentes `DEMO_REST` con operaciones y contexto aprobado
- `GET|PATCH|DELETE /integrations/:integrationId`
- `POST /integrations/:integrationId/test` `{ path? }` — probe HTTP GET real con la autenticación configurada (SSRF, timeout y límite de bytes). Sin `path` usa la primera operación GET o `/`
- `POST /integrations/:integrationId/openapi/import` `{ spec | specJson }`
- `POST /organizations/:organizationId/integrations/pdf/preview?mode=bulk|single` multipart `file` → previsualización (masiva crea fuente al confirmar)
- `POST /organizations/:organizationId/integrations/pdf/confirm` `{ preview, mode }` → crea integración + operaciones
- `POST /integrations/:integrationId/pdf/preview?mode=bulk|single` multipart `file` → previsualización sobre una fuente existente
- `POST /integrations/:integrationId/pdf/confirm` `{ preview, mode }` → carga seleccionada en `Operation` + `OperationContextVersion`

`mode=single` fuerza una sola ruta (nueva fuente). `mode=bulk` permite varios endpoints.

Los secretos nunca vuelven en las respuestas (`hasSecret` sí). El test de conexión no registra tokens ni cuerpos de respuesta.

## Operaciones y contexto
- `GET /organizations/:organizationId/operations`
- `POST /integrations/:integrationId/operations`
- `GET|PATCH /operations/:operationId`
- `GET|POST /operations/:operationId/contexts`
- `POST /contexts/:contextVersionId/approve`

## Conversaciones y ejecución
- `POST|GET /organizations/:organizationId/conversations`
- `GET /conversations/:conversationId`
- `GET|POST /conversations/:conversationId/messages`
- `GET /executions/:executionId`
- `POST /executions/:executionId/cancel`

`POST .../messages` responde `{ message, executionId, status }` y procesa en segundo plano (o en línea si `QUEUE_DRIVER=inline`).

## Reportes y consumo
- `POST /reports` `{ executionId, format: "XLSX"|"PDF" }`
- `GET /organizations/:organizationId/reports`
- `GET /reports/:reportId`
- `GET /reports/:reportId/download` (autenticado, no público)
- `GET /organizations/:organizationId/usage`
- `GET /organizations/:organizationId/usage/history`
- `GET /organizations/:organizationId/plan`

## Salud
- `GET /health`
- `GET /health/ready`

Swagger generado: `/docs`.
