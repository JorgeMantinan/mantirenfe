# Seguridad

## Soportado

La versión soportada es la última de la rama `main` de este repositorio y los
despliegues derivados de ella (web en Vercel, API en Render).

## Reportar una vulnerabilidad

**No abras un issue público.** Usa el reporte privado de vulnerabilidades de
GitHub:

1. **Security → Advisories → Report a vulnerability** en este repositorio
   (https://github.com/JorgeMantinan/mantirenfe/security/advisories/new).
2. Describe el problema: pasos para reproducirlo, impacto y, si tienes,
   una posible corrección.

Intento confirmar la recepción en menos de 7 días y mantener informado del
progreso hasta que esté resuelto y publicado el aviso (CVE si procede).

## Alcance

Dentro de alcance:

- La web `mantirenfe.vercel.app` y su API (`/api/*`).
- Las aplicaciones de este repositorio (API, web, worker, móvil).
- La configuración de despliegue (GitHub Actions, Render, Vercel, Neon).

Fuera de alcance:

- Denegación de servicio contra infraestructura de terceros (Renfe, NAP,
  feeds GTFS) o pruebas de carga contra los planes gratuitos.
- Encontrar contraseñas o datos personales en fuentes públicas ya conocidas.
- Ingeniería social hacia mantenedores o usuarios.

## Datos

La autenticación la gestiona Supabase Auth (solo login); los datos de la
aplicación viven en Neon. Un incidente de seguridad de estas dependencias
seguiría el mismo procedimiento de reporte.

## Criptografía y diseño seguro

Inventario para los criterios de «conocimiento de diseño seguro» y
«algoritmos criptográficos publicados»:

- **Contraseñas**: nunca tocan la aplicación. Las gestiona **Supabase
  Auth** (hash bcrypt en su esquema `auth`); la API solo intercambia
  tokens.
- **Sesión**: JWT **ES256** (curva NIST P-256,256 bits) emitido por
  Supabase y verificado contra su `/.well-known/jwks.json` — sin
  implementación criptográfica propia. Cookies de sesión con
  `HttpOnly + SameSite=Lax` (+ `Secure` en producción) y validación del
  valor contra inyección de atributos.
- **Transporte**: TLS1.2+ en todos los extremos (Vercel, Render y Neon
  terminan TLS con sus propios certificados y rotación).
- **Aleatoriedad**: exclusivamente `node:crypto` (`randomInt`,
  `randomBytes`) para identificadores de sesión — `Math.random` está
  prohibido y CodeQL lo vigila en cada push.
- **Entradas de usuario**: todos los endpoints validan con **zod**
  (esquemas en `@mantirenfe/shared-types`) y aplican rate limiting
  (`@nestjs/throttler`).
- **SQL**: solo **Prisma** con consultas parametrizadas — no hay
  concatenación de SQL en el código.
- **Errores comunes cubiertos**: inyección (Prisma), XSS (respuestas
  `application/json` + HttpOnly), CSRF (SameSite), fuerza bruta (Throttle),
  dependencias vulnerables (auditoría `pnpm audit --prod` en CI con
  umbral alto).

## MFA

Los colaboradores con acceso al repositorio deben tener **2FA activada**
en GitHub (requisito del badge de mejores prácticas; lo permite la
política de la organización de cuenta).
