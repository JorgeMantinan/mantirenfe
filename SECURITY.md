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
