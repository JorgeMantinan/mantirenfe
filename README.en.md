# MantiRenfe

> 🇬🇧 English · 🇪🇸 [Español](README.md)

[![CI](https://github.com/JorgeMantinan/mantirenfe/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/JorgeMantinan/mantirenfe/actions/workflows/ci.yml)
[![Vercel](https://img.shields.io/badge/Vercel-mantirenfe-000000?logo=vercel&logoColor=white)](https://mantirenfe.vercel.app)
[![Render](https://img.shields.io/badge/Render-mantirenfe-46E3B7?logo=render&logoColor=white)](https://mantirenfe.onrender.com)

Alert system for the Spanish railway network: it watches seat availability, delays, cancellations and incidents on Renfe trains (plus a multi-operator comparison with OUIGO) and sends you a push notification or email when something relevant happens on the train or route you care about. Use case: a seat opens up on the train you wanted and you get the alert in time to change your ticket.

## Quick commands

| Command                                | What it does                                       |
| -------------------------------------- | -------------------------------------------------- |
| `pnpm dev`                             | api (:3000) + web (:5173) + worker locally (turbo) |
| `pnpm test`                            | unit tests for api, web, worker and mobile (turbo) |
| `pnpm lint`                            | ESLint for all packages (turbo)                    |
| `pnpm typecheck`                       | TypeScript check for all packages (turbo)          |
| `pnpm db:generate`                     | regenerates the Prisma client                      |
| `pnpm db:migrate`                      | applies Prisma migrations                          |
| `pnpm --filter=@mantirenfe/mobile dev` | mobile app: `expo start`                           |

(Full setup and variables in «Getting started» below.)

## Features

| Area                        | What it does                                                                              |
| --------------------------- | ----------------------------------------------------------------------------------------- |
| Availability alerts         | Periodic polling of free seats per train/route/time and notification when a spot opens up |
| Delays                      | Alerts when the delay exceeds a configurable threshold, with real-time GTFS-RT data       |
| Incidents and cancellations | Notices for cancelled trains and operational alerts (GTFS `alerts.pb` feeds)              |
| Real-time map               | Train positions on a map (Leaflet) updated from GTFS-RT                                   |
| Statistics                  | Dashboard with availability and punctuality history per route                             |
| Multi-operator comparator   | Renfe (AVE/LD, CER) + OUIGO data via the National Access Point (NAP)                      |
| Multi-channel               | Web Push (VAPID), SMTP email and mobile push (Expo)                                       |
| Users                       | Auth with Supabase (JWT verified against JWKS), personal alerts and custom criteria       |
| Cross-platform              | Installable web PWA + React Native mobile app (Expo, EAS builds)                          |

## Stack

| Layer           | Technology                                                                                                                                                                             |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| API             | NestJS + TypeScript, REST with OpenAPI/Swagger, JWT auth (Passport) validated against Supabase JWKS                                                                                    |
| Worker          | Background tasks (alert sweep, incidents, cancellations, snapshot, digest, pruning): one-shot CLIs in GitHub Actions in production; Node process with Redis + BullMQ locally/in docker |
| Web             | React + Vite (TypeScript), installable PWA, React Router, i18next, Leaflet/React-Leaflet, Tailwind + Radix UI                                                                          |
| Mobile          | React Native + Expo (EAS), push notifications                                                                                                                                          |
| Data            | PostgreSQL (Supabase) + Prisma; separate roles (DML at runtime vs migrations)                                                                                                          |
| Data sources    | GTFS-RT (position, delays, alerts), static GTFS (timetables, trips, stops), sales availability API (DWR), OUIGO feeds from the NAP                                                     |
| Quality and ops | Sentry, structured logging with Pino, `/health` endpoint with polling metrics                                                                                                          |
| Monorepo        | Turborepo + pnpm (`apps/api`, `apps/web`, `apps/mobile`, `apps/worker`, `packages/database`, `packages/shared-types`, `packages/venta`)                                                |
| Testing         | Vitest (unit) + Playwright (smoke E2E against production)                                                                                                                              |
| CI/CD           | GitHub Actions: `ci.yml` (lint+typecheck+test+build), `worker.yml` (scheduled tasks), `e2e.yml`, `sync-gtfs.yml`, `backup.yml`                                                         |
| Infrastructure  | Multi-stage Docker per service + local `docker-compose` (postgres, redis, api, worker, web), Husky + commitlint + Prettier (lint-staged)                                               |

## Structure

```
mantirenfe/
├── apps/
│   ├── api/               NestJS: REST + Swagger, JWT auth, health
│   ├── web/               React + Vite (PWA)
│   ├── mobile/            Expo (React Native)
│   └── worker/            GTFS/DWR polling + BullMQ queues + notifications
├── packages/
│   ├── database/          Prisma schema, migrations and seeds
│   ├── shared-types/      Shared types
│   └── venta/             Access logic for the availability source (DWR/mock)
├── docker-compose.yml     Postgres + Redis + api + worker + web (local)
├── Dockerfile             Multi-stage build (api/worker)
├── render.yaml            Blueprint: API on Render (worker on Actions)
└── vercel.json            Web on Vercel (rewrites /api → Render)
```

## Requirements

- Node.js >= 20
- pnpm 11
- Docker (for local postgres and redis) or your own instances
- Supabase project (Auth + PostgreSQL)
- NAP account with an ApiKey for OUIGO (optional; without it that feed is skipped)
- SMTP account for emails (optional; without SMTP the worker only notifies via push)

## Getting started

```bash
pnpm install
cp .env.example .env          # Supabase, Redis, VAPID, GTFS feeds, etc.
docker compose up -d          # local postgres + redis
pnpm db:generate && pnpm db:migrate
pnpm dev                      # api (:3000) + web (:5173) + worker
```

Local verification: `FUENTE_DISPONIBILIDAD=mock` to develop without depending on Renfe's sales system.

Quality:

```bash
pnpm lint && pnpm typecheck && pnpm test
```

Mobile:

```bash
pnpm --filter=@mantirenfe/mobile dev    # expo start
```

## Tests

```bash
pnpm test        # vitest in api, web, worker, mobile (turbo)
pnpm lint
pnpm typecheck
```

Smoke E2E against production (`.github/workflows/e2e.yml`): runs after the daily GTFS sync to detect regressions (tripIds, endpoints, alert cycle).

## Environment variables

Defined in `.env.example` (copy to `.env` at the root). Main variables:

| Group                   | Variables                                                                                                                                                              |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Environment             | `NODE_ENV`                                                                                                                                                             |
| Database                | `DATABASE_URL`, `DATABASE_URL_APP` (restricted runtime role)                                                                                                           |
| Redis                   | `REDIS_URL`, `REDIS_PASSWORD`                                                                                                                                          |
| API                     | `API_PORT`, `WEB_ORIGIN`, `TRUST_PROXY_HOPS`, `SUPABASE_URL`, `POSICIONES_CACHE_SEG`                                                                                   |
| Auth                    | `SUPABASE_JWT_SECRET`, `JWT_SECRET`, `SUPABASE_JWT_AUDIENCE` (optional)                                                                                                |
| Supabase (web)          | `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`                                                                                                                          |
| Web Push                | `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`                                                                                                               |
| Email (SMTP, optional)  | `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `EMAIL_DESDE`                                                                                                      |
| Data sources            | `FUENTE_DISPONIBILIDAD`, `GTFS_RT_URLS`, `GTFS_RT_TRIP_UPDATES_URL`, `GTFS_RT_ALERTS_URL`, `GTFS_ZIP_URLS`, `GTFS_DIAS_VENTANA`, `DWR_CACHE_SEG`, `RETRASO_UMBRAL_SEG` |
| OUIGO (optional)        | `GTFS_ZIP_URLS_OUIGO`, `NAP_API_KEY`                                                                                                                                   |
| Sentry (optional)       | `SENTRY_DSN`, `VITE_SENTRY_DSN`                                                                                                                                        |
| Mobile (Expo)           | `EXPO_PUBLIC_API_URL`, `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY`                                                                                     |
| Monetization (optional) | `VITE_AFF_TRAINLINE_URL`, `VITE_AFF_OMIO_URL`, `VITE_AFF_TRAVELPAYOUTS_URL`, `VITE_DONACIONES_URL`, `VITE_ADSENSE_CLIENT`, `VITE_ADSENSE_SLOT`                         |

## Deployment

Where each piece lives and who deploys it:

| Piece         | Where it lives                                                  | Who deploys it (and how)                                                                           |
| ------------- | --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| **Web**       | Vercel ([mantirenfe.vercel.app](https://mantirenfe.vercel.app)) | Vercel, on every push to `main` (`vercel.json`: build `pnpm turbo build --filter=@mantirenfe/web`) |
| **API**       | Render (`render.yaml`, Docker container)                        | Render Blueprint, auto-deploy from the repo (health check `/api/health`)                           |
| **Worker**    | GitHub Actions (`.github/workflows/worker.yml`)                 | Actions: ephemeral process per task, sweep every 5 min (public repo = free and unlimited)          |
| **Database**  | Supabase (PostgreSQL)                                           | Local migrations with `pnpm db:migrate`; cloud Redis (Upstash/Render) only for the API/local       |
| **GTFS sync** | GitHub Actions (`.github/workflows/sync-gtfs.yml`)              | Scheduled Actions: daily GTFS sync                                                                 |
| **Backups**   | GitHub Actions (`.github/workflows/backup.yml`)                 | Scheduled Actions: weekly DB backup                                                                |
| **E2E**       | GitHub Actions (`.github/workflows/e2e.yml`)                    | Scheduled Actions: smoke against production (see «Tests»)                                          |

### Web

- Vercel ([mantirenfe.vercel.app](https://mantirenfe.vercel.app)), build with `pnpm turbo build --filter=@mantirenfe/web` (`vercel.json`); `/api` calls are rewritten to the API on Render. The build **prerenders** public pages (see «SEO and AdSense»).
- Daily web refresh (optional): `rebuild-web.yml` triggers Vercel's _deploy hook_ if the `VERCEL_DEPLOY_HOOK` secret exists, so the dates in the prerendered HTML («first departures today») don't go stale.

### API

- Render (`render.yaml`, Docker service with health check `/api/health`); sleeps after 15 min without traffic (free plan).

### Worker

- **GitHub Actions** (`.github/workflows/worker.yml`, public repo = free and unlimited): ephemeral process per task — sweep/incidents/cancellations/snapshot every 5 min, digest at 06:00 UTC, weekly summary on Mondays and pruning at 04:00 UTC. It replaced the 24/7 `mantirenfe-worker` service on Render (744 h/month out of the 750 free hours of the workspace). Repo secrets: `BACKUP_DATABASE_URL` (like `DATABASE_URL`), `VAPID_*` and —optional for email— `SMTP_*`/`EMAIL_DESDE` (without them emails are disabled). Every task is wrapped in `.github/scripts/reintentar.sh` (3 retries with backoff): in the early hours Supabase's pooler fails transiently (_Can't reach database server_ / _EAUTHQUERY timed out_) and without retries the whole run was lost with the notice «Failed in N seconds».

### Database

- Supabase; cloud Redis (Upstash/Render) — only for the API/local; the worker on Actions no longer uses Redis.
- Daily GTFS sync and weekly DB backup: scheduled GitHub Actions (`sync-gtfs.yml`, `backup.yml`).

### SEO and AdSense

- Every public page declares its title, description, canonical, `og:*` and JSON-LD from `apps/web/src/lib/metas.ts` (journey pages, from `lib/trayectos-i18n.ts`, include the station names); `useMetaPagina` applies them on navigation. Previously every route served the title from `index.html`.
- The build renders in Node the routes marked with `prerender: true` in `apps/web/src/rutas-publicas.ts` and writes `dist/<route>.html` with the content already painted (`scripts/prerender.tsx`); `vercel.json` rewrites each route to its `.html` and the rest falls through to `shell.html` (the SPA shell). A crawler without JavaScript sees text, not an empty `#root`.
- The test `src/lib/seo-rutas.test.ts` checks that prerender, rewrites and sitemap stay in sync.
- `/guia` is the editorial page (guide + FAQ serialized as `FAQPage`), linked from header and footer; `public/sitemap.xml` lists all indexable URLs.

## Status

- Deployed and running in production (web + API on Render, worker on Actions).
- Mobile app with EAS build ready, not yet published in stores.
- OUIGO is imported only if `NAP_API_KEY` is set; iryo does not publish GTFS (nothing to configure).
- Declared pending: per-carriage alerts, fare filters (student, disability), integration with destination travel services.

## License

Source code available under [PolyForm Noncommercial 1.0.0](LICENSE): personal, learning or research use permitted; any commercial use requires express authorization. Renfe/MITRAMS data keeps its own license (LDA) and must be cited ("Powered by MITRAMS").

© 2026 Jorge Mantiñán Montero. Not affiliated with Renfe Operadora or MITRAMS; data comes from the cited public sources.
