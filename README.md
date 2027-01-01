# MantiRenfe

> 🇬🇧 [English](README.en.md) · 🇪🇸 Español

[![CI](https://github.com/JorgeMantinan/mantirenfe/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/JorgeMantinan/mantirenfe/actions/workflows/ci.yml)
[![Vercel](https://img.shields.io/badge/Vercel-mantirenfe-000000?logo=vercel&logoColor=white)](https://mantirenfe.vercel.app)
[![Render](https://img.shields.io/badge/Render-mantirenfe-46E3B7?logo=render&logoColor=white)](https://mantirenfe.onrender.com)
[![OpenSSF Scorecard](https://api.securityscorecards.dev/projects/github.com/JorgeMantinan/mantirenfe/badge)](https://securityscorecards.dev/viewer/?uri=github.com/JorgeMantinan/mantirenfe)

Sistema de alertas sobre la red ferroviaria española: vigila disponibilidad de asientos, retrasos, supresiones e incidencias de trenes de Renfe (y comparativa multioperador con OUIGO) y avisa por notificación push o email cuando ocurre algo relevante en el tren o la ruta que te interesa. Caso de uso: se libera un asiento en el tren que querías y recibes el aviso a tiempo para cambiar de billete.

## Comandos rápidos

| Comando                                | Qué hace                                             |
| -------------------------------------- | ---------------------------------------------------- |
| `pnpm dev`                             | api (:3000) + web (:5173) + worker en local (turbo)  |
| `pnpm test`                            | tests unitarios de api, web, worker y mobile (turbo) |
| `pnpm lint`                            | ESLint de todos los paquetes (turbo)                 |
| `pnpm typecheck`                       | TypeScript check de todos los paquetes (turbo)       |
| `pnpm db:generate`                     | regenera el cliente Prisma                           |
| `pnpm db:migrate`                      | aplica las migraciones de Prisma                     |
| `pnpm --filter=@mantirenfe/mobile dev` | app móvil: `expo start`                              |

(Setup completo y variables en «Puesta en marcha» más abajo.)

## Características

| Área                      | Qué hace                                                                                      |
| ------------------------- | --------------------------------------------------------------------------------------------- |
| Alertas de disponibilidad | Sondeo periódico de asientos libres por tren/ruta/hora y notificación cuando aparece un hueco |
| Retrasos                  | Alertas cuando el retraso supera un umbral configurable, con datos GTFS-RT en tiempo real     |
| Incidencias y supresiones | Avisos de trenes suprimidos y avisos operativos (feeds GTFS `alerts.pb`)                      |
| Mapa en tiempo real       | Posiciones de trenes en un mapa (Leaflet) actualizadas desde GTFS-RT                          |
| Estadísticas              | Panel con histórico de disponibilidad y puntualidad por ruta                                  |
| Comparador multioperador  | Datos de Renfe (AVE/LD, CER) + OUIGO vía Punto de Acceso Nacional (NAP)                       |
| Multi-canal               | Web Push (VAPID), email SMTP y push móvil (Expo)                                              |
| Usuarios                  | Auth con Supabase (JWT verificado contra JWKS), alertas personales y criterios propios        |
| Multiplataforma           | Web PWA instalable + app móvil React Native (Expo, EAS builds)                                |

## Stack

| Capa             | Tecnología                                                                                                                                                                                      |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| API              | NestJS + TypeScript, REST con OpenAPI/Swagger, auth JWT (Passport) validada contra Supabase JWKS                                                                                                |
| Worker           | Tareas de fondo (barrido de alertas, incidencias, suprimidos, snapshot, digest, poda): CLIs de un solo disparo en GitHub Actions en producción; proceso Node con Redis + BullMQ en local/docker |
| Web              | React + Vite (TypeScript), PWA instalable, React Router, i18next, Leaflet/React-Leaflet, Tailwind + Radix UI                                                                                    |
| Móvil            | React Native + Expo (EAS), notificaciones push                                                                                                                                                  |
| Datos            | PostgreSQL (Supabase) + Prisma; roles separados (DML en runtime vs migraciones)                                                                                                                 |
| Fuentes de datos | GTFS-RT (posición, retrasos, alertas), GTFS estático (horarios, trips, stops), API de disponibilidad de venta (DWR), feeds OUIGO desde el NAP                                                   |
| Calidad y ops    | Sentry, logging estructurado con Pino, endpoint `/health` con métricas de sondeo                                                                                                                |
| Monorepo         | Turborepo + pnpm (`apps/api`, `apps/web`, `apps/mobile`, `apps/worker`, `packages/database`, `packages/shared-types`, `packages/venta`)                                                         |
| Testing          | Vitest (unit) + Playwright (E2E de humo contra producción)                                                                                                                                      |
| CI/CD            | GitHub Actions: `ci.yml` (lint+typecheck+test+build), `worker.yml` (tareas programadas), `e2e.yml`, `sync-gtfs.yml`, `backup.yml`                                                               |
| Infraestructura  | Docker multi-stage por servicio + `docker-compose` local (postgres, redis, api, worker, web), Husky + commitlint + Prettier (lint-staged)                                                       |

## Estructura

```
mantirenfe/
├── apps/
│   ├── api/               NestJS: REST + Swagger, auth JWT, health
│   ├── web/               React + Vite (PWA)
│   ├── mobile/            Expo (React Native)
│   └── worker/            Sondeo GTFS/DWR + colas BullMQ + notificaciones
├── packages/
│   ├── database/          Prisma schema, migraciones y seeds
│   ├── shared-types/      Tipos compartidos
│   └── venta/             Lógica de acceso a la fuente de disponibilidad (DWR/mock)
├── docker-compose.yml     Postgres + Redis + api + worker + web (local)
├── Dockerfile             Build multi-stage (api/worker)
├── render.yaml            Blueprint: API en Render (worker en Actions)
└── vercel.json            Web en Vercel (rewrites /api → Render)
```

## Requisitos

- Node.js >= 20
- pnpm 11
- Docker (para postgres y redis locales) o instancias propias
- Proyecto Supabase (Auth + PostgreSQL)
- Cuenta NAP con ApiKey para OUIGO (opcional; sin ella se omite ese feed)
- Cuenta SMTP para emails (opcional; sin SMTP el worker solo avisa por push)

## Puesta en marcha

```bash
pnpm install
cp .env.example .env          # Supabase, Redis, VAPID, feeds GTFS, etc.
docker compose up -d          # postgres + redis locales
pnpm db:generate && pnpm db:migrate
pnpm dev                      # api (:3000) + web (:5173) + worker
```

Verificación en local: `FUENTE_DISPONIBILIDAD=mock` para desarrollar sin depender de la venta de Renfe.

Calidad:

```bash
pnpm lint && pnpm typecheck && pnpm test
```

Móvil:

```bash
pnpm --filter=@mantirenfe/mobile dev    # expo start
```

## Tests

```bash
pnpm test        # vitest en api, web, worker, mobile (turbo)
pnpm lint
pnpm typecheck
```

E2E de humo contra producción (`.github/workflows/e2e.yml`): corre tras el sync diario de GTFS para detectar regresiones (tripIds, endpoints, ciclo de alertas).

## Variables de entorno

Definidas en `.env.example` (copiar a `.env` en la raíz). Variables principales:

| Grupo                   | Variables                                                                                                                                                              |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Entorno                 | `NODE_ENV`                                                                                                                                                             |
| Base de datos           | `DATABASE_URL`, `DATABASE_URL_APP` (rol restringido de runtime)                                                                                                        |
| Redis                   | `REDIS_URL`, `REDIS_PASSWORD`                                                                                                                                          |
| API                     | `API_PORT`, `WEB_ORIGIN`, `TRUST_PROXY_HOPS`, `SUPABASE_URL`, `POSICIONES_CACHE_SEG`                                                                                   |
| Auth                    | `SUPABASE_JWT_SECRET`, `JWT_SECRET`, `SUPABASE_JWT_AUDIENCE` (opcional)                                                                                                |
| Supabase (web)          | `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`                                                                                                                          |
| Web Push                | `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`                                                                                                               |
| Email (SMTP, opcional)  | `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `EMAIL_DESDE`                                                                                                      |
| Fuentes de datos        | `FUENTE_DISPONIBILIDAD`, `GTFS_RT_URLS`, `GTFS_RT_TRIP_UPDATES_URL`, `GTFS_RT_ALERTS_URL`, `GTFS_ZIP_URLS`, `GTFS_DIAS_VENTANA`, `DWR_CACHE_SEG`, `RETRASO_UMBRAL_SEG` |
| OUIGO (opcional)        | `GTFS_ZIP_URLS_OUIGO`, `NAP_API_KEY`                                                                                                                                   |
| Sentry (opcional)       | `SENTRY_DSN`, `VITE_SENTRY_DSN`                                                                                                                                        |
| Móvil (Expo)            | `EXPO_PUBLIC_API_URL`, `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY`                                                                                     |
| Monetización (opcional) | `VITE_AFF_TRAINLINE_URL`, `VITE_AFF_OMIO_URL`, `VITE_AFF_TRAVELPAYOUTS_URL`, `VITE_DONACIONES_URL`, `VITE_ADSENSE_CLIENT`, `VITE_ADSENSE_SLOT`                         |

## Despliegue

Dónde vive cada pieza y quién la despliega:

| Pieza             | Dónde vive                                                      | Quién la despliega (y cómo)                                                                         |
| ----------------- | --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| **Web**           | Vercel ([mantirenfe.vercel.app](https://mantirenfe.vercel.app)) | Vercel, en cada push a `main` (`vercel.json`: build `pnpm turbo build --filter=@mantirenfe/web`)    |
| **API**           | Render (`render.yaml`, contenedor Docker)                       | Render Blueprint, auto-despliegue del repo (health check `/api/health`)                             |
| **Worker**        | GitHub Actions (`.github/workflows/worker.yml`)                 | Actions: proceso efímero por tarea, barrido cada 5 min (repo público = gratis e ilimitado)          |
| **Base de datos** | Supabase (PostgreSQL)                                           | Migraciones locales con `pnpm db:migrate`; Redis en la nube (Upstash/Render) solo para la API/local |
| **Sync GTFS**     | GitHub Actions (`.github/workflows/sync-gtfs.yml`)              | Actions programado: sync diario del GTFS                                                            |
| **Backups**       | GitHub Actions (`.github/workflows/backup.yml`)                 | Actions programado: backup semanal de la BD                                                         |
| **E2E**           | GitHub Actions (`.github/workflows/e2e.yml`)                    | Actions programado: humo contra producción (ver «Tests»)                                            |

### Web

- Vercel ([mantirenfe.vercel.app](https://mantirenfe.vercel.app)), build con `pnpm turbo build --filter=@mantirenfe/web` (`vercel.json`); las llamadas `/api` se reescriben a la API en Render. El build **prerenderiza** las páginas públicas (ver «SEO y AdSense»).
- Refresco diario de la web (opcional): `rebuild-web.yml` dispara el _deploy hook_ de Vercel si existe el secret `VERCEL_DEPLOY_HOOK`, para que las fechas del HTML prerenderizado («primeras salidas de hoy») no se queden anticuadas.

### API

- Render (`render.yaml`, servicio Docker con health check `/api/health`); duerme tras 15 min sin tráfico (plan free).

### Worker

- **GitHub Actions** (`.github/workflows/worker.yml`, repo público = gratis e ilimitado): proceso efímero por tarea — barrido/incidencias/suprimidos/snapshot cada 5 min, digest a las 06:00 UTC, resumen semanal el lunes y poda a las 04:00 UTC. Sustituyó al servicio `mantirenfe-worker` 24/7 de Render (744 h/mes de las 750 h free del workspace). Secrets del repo: `BACKUP_DATABASE_URL` (como `DATABASE_URL`), `VAPID_*` y —opcional para email— `SMTP_*`/`EMAIL_DESDE` (sin ellos los correos quedan desactivados). Cada tarea va envuelta en `.github/scripts/reintentar.sh` (3 intentos con espera): de madrugada el pooler de Supabase falla de forma transitoria (_Can't reach database server_ / _EAUTHQUERY timed out_) y sin reintentos se perdía la tirada entera con el aviso «Failed in N seconds».

### Base de datos

- Supabase; Redis en la nube (Upstash/Render) — solo para la API/local; el worker en Actions ya no usa Redis.
- Sync diario de GTFS y backup semanal de BD: GitHub Actions programados (`sync-gtfs.yml`, `backup.yml`).

### SEO y AdSense

- Cada página pública declara su título, descripción, canonical, `og:*` y JSON-LD desde `apps/web/src/lib/metas.ts` (las de trayecto, desde `lib/trayectos-i18n.ts`, con el nombre de las estaciones); `useMetaPagina` los aplica al navegar. Antes todas las rutas servían el título de `index.html`.
- El build renderiza en Node las rutas marcadas con `prerender: true` en `apps/web/src/rutas-publicas.ts` y escribe `dist/<ruta>.html` con el contenido ya pintado (`scripts/prerender.tsx`); `vercel.json` reescribe cada ruta a su `.html` y el resto cae en `shell.html` (el cascarón de la SPA). Un rastreador sin JavaScript ve texto, no un `#root` vacío.
- El test `src/lib/seo-rutas.test.ts` comprueba que prerender, rewrites y sitemap no se descuadren.
- `/guia` es la página editorial (guía + FAQ serializada como `FAQPage`), enlazada desde cabecera y pie; `public/sitemap.xml` lista todas las URLs indexables.

## Estado

- Desplegada y operativa en producción (web + API en Render, worker en Actions).
- App móvil con EAS build listo, aún no publicada en tiendas.
- OUIGO se importa solo si hay `NAP_API_KEY`; iryo no publica GTFS (no hay nada que configurar).
- Pendientes declarados: alertas por vagón, filtros de bonos (estudiante, discapacidad), integración con servicios de viaje a destino.

## Contribuir

¡Las contribuciones son bienvenidas! Lee [`CONTRIBUTING.md`](CONTRIBUTING.md)
para el flujo completo (rama → pull request → CI verde → revisión) y
[`SECURITY.md`](SECURITY.md) para reportar problemas de seguridad por el
canal privado. Los defects y mejoras se gestionan en
[Issues](https://github.com/JorgeMantinan/mantirenfe/issues) y hay
[Discussions](https://github.com/JorgeMantinan/mantirenfe/discussions)
abiertas para dudas generales.

## Licencia

Código visible bajo [PolyForm Noncommercial 1.0.0](LICENSE): uso personal, de aprendizaje o investigación permitido; cualquier uso comercial requiere autorización expresa. Los datos de Renfe/MITRAMS conservan su propia licencia (LDA) y deben citarse ("Powered by MITRAMS").

© 2026 Jorge Mantiñán Montero. No afiliado a Renfe Operadora ni al MITRAMS; los datos proceden de fuentes públicas citadas.
