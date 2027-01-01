# Changelog

Historial de cambios relevantes de MantiRenfe. El historial completo y
detallado está en el [log de commits](https://github.com/JorgeMantinan/mantirenfe/commits/main).
El proyecto se despliega de forma continua desde `main`; las versiones
publicadas (tags) aparecerán aquí a partir de `v0.1.0`.

## [Sin publicar] — dic2026 / ene2027

### Seguridad (jornada DevSecOps)

- **SAST**: CodeQL en cada push/PR — los9 hallazgos de la primera corrida
  cerrados (6 fixes: type confusion en `rangoMes`, `Math.random` →
  `node:crypto` en identificadores de sesión, ReDoS polinómico → extracción
  lineal, sesgo de aleatoriedad;3 falsos positivos descartados con
  justificación).
- **DAST**: OWASP ZAP baseline semanal contra producción + escaneo
  autenticado del área privada con cuenta de prueba.
- **Supply-chain**: actions de GitHub fijados por SHA, imágenes Docker por
  digest, Dependabot con `ignore` para lo que gestiona Expo, secret
  scanning + push protection + reporte privado de vulnerabilidades.
- **Auditoría de dependencias**: producción de102 avisos (2 críticos) a0
  altos/críticos con gate en CI (`pnpm audit --prod --audit-level high`);
  overrides puntuales (multer, qs, body-parser, lodash, js-yaml…).
- **OpenSSF Scorecard**:6,1 →7,2/10 con checks en10 (SAST, Fuzzing,
  Pinned-Dependencies, Token-Permissions…).

### Cambios

- **Base de datos**: migración de Supabase a **Neon** (plan gratis, sin
  techo de E/S) — Supabase queda solo para autenticación.
- **Mapa en tiempo real**: las trazas persisten al cerrar el popup, botón
  «Limpiar trazas», leyenda (discontinuo = hecho, sólido = lo que falta) y
  umbral de proyección a0,2° (fix del punto de posición fuera de línea en
  AVE sin shapes).
- **Toolchain**: vite5→6.4.6, vitest2→3.2.7 (951 tests), plugin-react5,
  Prisma y NestJS sin cambios mayores (pendientes como proyectos).
- **Worker**: tolerancia al `EAUTHQUERY` del pooler y sync con
  skip-existing (−98 % de filas reenviadas).

### Seguridad — reportar vulnerabilidades

Cualquier vulnerabilidad se reporta por el **canal privado** descrito en
[`SECURITY.md`](SECURITY.md) (nunca en un issue público).

## [0.x] — oct–nov2026

Primeros hitos del proyecto (detalle en el historial de git): monorepo con
API NestJS, web React/Vite, worker de BullMQ y app Expo; alertas de
disponibilidad, retrasos y suprimiones con push y email; auditoría inicial
de seguridad con RLS y rol restringido en la base de datos.
