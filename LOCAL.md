# MantiRenfe en local (demo sin Supabase ni Render)

Todo lo necesario para tener **la app completa corriendo en tu máquina**: web,
API, base de datos, Redis y un Supabase Auth simulado. Sirve para demostrar la
app cuando la instancia real de Supabase está caída o sin cuota (como ahora),
y también para desarrollar sin tocar nada de producción.

## Requisitos

- **Docker Desktop** (PostgreSQL y Redis corren en contenedores; si no lo
  tienes instalado, instálalo — solo se usa para la BD y la cola).
- Node 20+ y pnpm (`corepack enable`).

## Primera vez (carga datos, ~15 min)

```powershell
./demo/ejecutar.ps1 -Inicial
```

Descarga los feeds públicos de Renfe (estaciones, horarios, formas de la vía),
crea el esquema con `prisma db push` y rellena incidencias, suprimidos y
snapshot de posiciones. Todo contra la BD local `mantirenfe`.

## Día de la demo

```powershell
./demo/ejecutar.ps1            # arranca todo (~20 s)
./demo/ejecutar.ps1 -Sondeo    # además, sondea las alertas cada 60 s
```

Abre **<http://localhost:5173>** y entra con **cualquier email y contraseña**
(el auth es un simulacro local: `demo/auth-falso.mjs`, escuchando en :54329).

Para parar:

```powershell
./demo/ejecutar.ps1 -Detener
```

Los contenedores de Docker se quedan parados pero creados: el siguiente
arranque es instantáneo. Si quieres liberar recursos: `docker stop
manti-postgres manti-redis`.

## Qué funciona

- **Mapa en tiempo real** con posiciones GTFS-RT de Renfe (internet), el
  recorrido de cada tren desde su estación de salida con la **geometría real
  de la vía** (shapes del feed CER), «Ver traza» e incidencias del feed.
- Buscar trenes, estaciones con horarios, trenes suprimidos e impuntuales.
- **Alertas, dashboard y notificaciones**: se crean y se sondan en local
  (Redis + `tarea barrido`; con `-Sondeo` el sondeo corre solo).
- Incidencias de servicio y digest de salidas (`tarea digest`).

Lo que NO sale: el correo/push a destinatarios reales (VAPID apunta a tu
configuración actual) y, por supuesto, los datos que tenías en Supabase
(alertas y usuarios de producción **no** se copian mientras la instancia esté
caída: se crean nuevos en local).

## Cómo funciona por dentro

- **Nada toca tu `.env`**: el script pone las variables de entorno en el
  proceso y `dotenv`/Vite no pisan lo que ya existe. El `.env` de producción
  sigue igual y cuando Supabase vuelva no hay que restaurar nada.
  Ojo: `getPrisma()` usa `DATABASE_URL_APP` si existe — por eso se pintan
  `DATABASE_URL` **y** `DATABASE_URL_APP`.
- **PostgreSQL**: contenedor `manti-postgres` (puerto 5433, usuario `manti`,
  BD `mantirenfe`); **Redis**: contenedor `manti-redis` (6379).
- **Auth simulado**: `demo/auth-falso.mjs` emite tokens ES256 con su propia
  clave (`demo/.clave-auth.json`, no se versiona) y sirve el JWKS, así que el
  `JwtAuthGuard` de la API valida exactamente igual que contra Supabase.
- Los servicios dejan sus logs en `demo/logs/*.log` y sus PID en
  `demo/logs/*.pid`.

## Si algo falla

| Síntoma                 | Qué mirar                                                           |
| ----------------------- | ------------------------------------------------------------------- |
| «Docker no arranca»     | Ábrelo a mano y vuelve a ejecutar                                   |
| La web no responde      | `demo\logs\web.log` y `web.err.log`                                 |
| La API no responde      | `demo\logs\api.log` (nest tarda ~15 s en compilar)                  |
| Entro pero no hay datos | Faltan los feeds: `./demo/ejecutar.ps1 -Inicial`                    |
| Puerto ocupado          | Algo anterior sigue en :3000/:5173 → `./demo/ejecutar.ps1 -Detener` |
