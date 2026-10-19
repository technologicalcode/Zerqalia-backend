# Autenticación, registro y onboarding

## Sesión

- Access JWT de corta duración (`JWT_ACCESS_TTL`, por defecto 15m).
- Refresh token opaco de 32 bytes, guardado como hash, con rotación y revocación si se reutiliza.
- El frontend envía `Authorization: Bearer`. No hay cookies de sesión.

## Registro atómico

`POST /api/v1/auth/register` crea en una sola transacción:

1. Usuario (Argon2id, correo único).
2. Organización (`status=ONBOARDING`, `onboardingStatus=INTEGRATION_PENDING`).
3. Membresía `OWNER` (el cliente no elige el rol).
4. Suscripción al plan `starter` (límites en `PlansService`, no ilimitado).
5. Auditoría de alta y de aceptación de términos.

Si falla cualquier paso, no quedan usuarios ni empresas huérfanas. Un correo duplicado responde `CONFLICT` sin enumerar otras cuentas. `Idempotency-Key` (cabecera o cuerpo) se persiste 24 h.

V1 permite entrar al dashboard **antes** de verificar el correo. Con `EMAIL_VERIFICATION_REQUIRED=true` el login exige verificación.

## Verificación de correo

Tokens criptográficos de un solo uso, solo hash en base de datos, caducidad 24 h. `MAIL_DRIVER=console` no registra el token. En desarrollo, `EXPOSE_VERIFICATION_TOKENS=true` lo devuelve una vez (como las invitaciones). `POST /auth/resend-verification` siempre responde `{ ok: true }`.

## Onboarding

Estados de organización: `ONBOARDING` | `ACTIVE` | `SUSPENDED`.

Estados de onboarding (el registro deja `INTEGRATION_PENDING` porque empresa y admin nacen juntos):

| Valor | Significado |
| --- | --- |
| `COMPANY_CREATED` / `ADMIN_CREATED` | Intermedios del modelo; no se observan tras un alta atómica |
| `INTEGRATION_PENDING` | Alta correcta; la conexión es opcional |
| `COMPLETED` | Se omitió la conexión o una prueba de integración fue exitosa |

`SUSPENDED` bloquea las rutas de esa organización.

## Correo

```
MAIL_DRIVER=console   # o none
MAIL_FROM=ZERQALIA <noreply@localhost>
```

SMTP propio no está cableado en V1; el adaptador de consola deja constancia de envío sin volcar el token.
