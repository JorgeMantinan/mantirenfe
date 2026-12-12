<#
.SYNOPSIS
  Demo local de MantiRenfe: TODA la pila en tu máquina, sin Supabase ni Render.

.DESCRIPTION
  Arranca (y deja corriendo) los cuatro proceso de la demo:

    auth-falso  Supabase Auth simulado (:54329) — cualquier contraseña vale
    api         NestJS (:3000) contra PostgreSQL local
    web         Vite (:5173) contra la API local
    (opcional)  bucle de sondeo de alertas con -Sondeo

  Datos: PostgreSQL y Redis viven en Docker (contenedores manti-postgres y
  manti-redis, se reutilizan entre sesiones). Los horarios/estaciones/formas
  se cargan con -Inicial descargando los feeds públicos de Renfe (~15 min).

.USO
  ./demo/ejecutar.ps1 -Inicial    # primera vez: esquema + sync GTFS (~15 min)
  ./demo/ejecutar.ps1             # arrancar la demo
  ./demo/ejecutar.ps1 -Sondeo     # además, sondeo de alertas cada 60 s
  ./demo/ejecutar.ps1 -Detener    # parar todo lo que haya arrancado

  Nada de esto toca tu .env: las variables de la demo se ponen en el proceso
  y dotenv/Prisma no pisan lo que ya existe, así que el .env de producción
  sigue intacto.
#>
param(
  [switch]$Inicial,
  [switch]$Detener,
  [switch]$Sondeo
)

$ErrorActionPreference = 'Stop'
$raiz = Split-Path -Parent $PSScriptRoot
Set-Location $raiz
$log = Join-Path $raiz 'demo\logs'
New-Item -ItemType Directory -Force -Path $log | Out-Null

# ── Variables de entorno de la demo (GANAN sobre .env) ─────────────────────
# Ojo: getPrisma() usa DATABASE_URL_APP si existe (rol restringido de la app),
# así que hay que pisar LAS DOS o el runtime sigue yéndose a Supabase.
$env:DATABASE_URL = 'postgresql://manti:manti_dev@127.0.0.1:5433/mantirenfe'
$env:DATABASE_URL_APP = 'postgresql://manti:manti_dev@127.0.0.1:5433/mantirenfe'
$env:REDIS_URL = 'redis://127.0.0.1:6379'
$env:SUPABASE_URL = 'http://127.0.0.1:54329'
$env:VITE_SUPABASE_URL = 'http://127.0.0.1:54329'

function Detener-Todo {
  Get-ChildItem $log -Filter '*.pid' -ErrorAction SilentlyContinue | ForEach-Object {
    $id = (Get-Content $_.FullName -ErrorAction SilentlyContinue | Select-Object -First 1)
    if ($id) {
      taskkill /PID $id /T /F 2>$null | Out-Null
      Write-Host "  detenido: $($_.BaseName) (pid $id)"
    }
    Remove-Item $_.FullName -ErrorAction SilentlyContinue
  }
}

if ($Detener) {
  Write-Host 'Parando la demo...'
  Detener-Todo
  exit 0
}

function Espera-Contenedor($nombre, $imagen, $argumentos) {
  $existe = docker ps -a --format '{{.Names}}' | Select-String -SimpleMatch $nombre
  if (-not $existe) {
    Write-Host "  creando contenedor $nombre..."
    docker run -d --name $nombre @argumentos | Out-Null
  } else {
    docker start $nombre 2>$null | Out-Null
  }
}

# ── Docker ────────────────────────────────────────────────────────────────
docker ps > $null 2>&1
if ($LASTEXITCODE -ne 0) {
  Write-Host 'Arrancando Docker Desktop (puede tardar un minuto)...'
  $dd = "$env:ProgramFiles\Docker\Docker\Docker Desktop.exe"
  if (-not (Test-Path $dd)) { Write-Host 'No encuentro Docker Desktop. Instálalo primero.'; exit 1 }
  Start-Process $dd
  $t = 0
  do { Start-Sleep 5; docker ps > $null 2>&1; $t++ } while ($LASTEXITCODE -ne 0 -and $t -lt 36)
  if ($LASTEXITCODE -ne 0) { Write-Host 'Docker no arranca. Ábrelo a mano y vuelve a ejecutar.'; exit 1 }
}
Write-Host 'Docker OK'

Espera-Contenedor 'manti-postgres' 'postgres:18-alpine' @(
  '-e', 'POSTGRES_USER=manti', '-e', 'POSTGRES_PASSWORD=manti_dev', '-e', 'POSTGRES_DB=manti',
  '-p', '127.0.0.1:5433:5432'
)
Espera-Contenedor 'manti-redis' 'redis:7-alpine' @('-p', '127.0.0.1:6379:6379')

$psql = { param($sql) docker exec manti-postgres psql -U manti -tAc $sql 2>$null }
$bdExiste = & $psql "SELECT 1 FROM pg_database WHERE datname='mantirenfe'"
if ("$bdExiste".Trim() -ne '1') {
  Write-Host '  creando base de datos mantirenfe...'
  docker exec manti-postgres psql -U manti -c 'CREATE DATABASE mantirenfe' | Out-Null
}
Write-Host 'PostgreSQL (5433) y Redis (6379) OK'

# Los contenedores tardan unos segundos en aceptar conexiones
$tPg = 0
while ($tPg -lt 30) {
  $listo = docker exec manti-postgres pg_isready -U manti
  if ("$listo" -match 'accepting connections') { break }
  Start-Sleep 2; $tPg += 2
}

# ── Esquema (idempotente) ─────────────────────────────────────────────────
Write-Host 'Aplicando el esquema Prisma...'
# cmd /c en vez de redirecciones de PowerShell: con $ErrorActionPreference =
# 'Stop', el stderr de un comando nativo (aquí pnpm) lanza NativeCommandError
# y mataba el script aunque se redirigiera con 2>&1.
$salidaDbPush = cmd /c 'pnpm --filter @mantirenfe/database db:push 2>&1'
if ($LASTEXITCODE -ne 0) {
  Write-Host 'AVISO: db:push devolvió error:'
  $salidaDbPush | Select-Object -Last 8 | ForEach-Object { Write-Host "  $_" }
}

if ($Inicial) {
  Write-Host ''
  Write-Host '=== Primera vez: descargando los feeds de Renfe (~15 min) ==='
  pnpm --filter @mantirenfe/worker exec tsx src/cli/sync-gtfs.ts
  Write-Host '--- Incidencias y suprimidos...'
  pnpm --filter @mantirenfe/worker tarea incidencias
  pnpm --filter @mantirenfe/worker tarea suprimidos
  Write-Host '--- Snapshot de posiciones (para «Ver traza»)...'
  pnpm --filter @mantirenfe/worker snapshot-posiciones
  Write-Host '=== Datos cargados ==='
}

# ── Procesos ──────────────────────────────────────────────────────────────
function Lanzar($nombre, $comando) {
  $pidF = Join-Path $log "$nombre.pid"
  if (Test-Path $pidF) {
    $viejo = Get-Content $pidF -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($viejo -and (Get-Process -Id $viejo -ErrorAction SilentlyContinue)) {
      Write-Host "  $nombre ya corre (pid $viejo)"
      return
    }
    Remove-Item $pidF -ErrorAction SilentlyContinue
  }
  # Un solo string para -Command: Start-Process parte los arrays por espacios
  # y los comandos de la demo los llevan ($true, llaves, etc.).
  $argumentos = '-NoProfile -Command "' + $comando + '"'
  $p = Start-Process -FilePath 'powershell.exe' `
    -ArgumentList $argumentos `
    -WorkingDirectory $raiz `
    -RedirectStandardOutput (Join-Path $log "$nombre.log") `
    -RedirectStandardError (Join-Path $log "$nombre.err.log") `
    -WindowStyle Hidden -PassThru
  $p.Id | Set-Content $pidF
  Write-Host "  $nombre arrancado (pid $($p.Id)) → demo\logs\$nombre.log"
}

Write-Host 'Lanzando servicios de la demo...'
Lanzar 'auth' 'node demo\auth-falso.mjs'
Lanzar 'api' 'pnpm --filter @mantirenfe/api dev'
Lanzar 'web' 'pnpm --filter @mantirenfe/web dev'
if ($Sondeo) {
  Lanzar 'sondeo' 'while ($true) { pnpm --filter @mantirenfe/worker tarea barrido; Start-Sleep 60 }'
}

# ── Espera a que respondan ────────────────────────────────────────────────
function Espera-Puerto($puerto, $nombre, $max = 60) {
  $t = 0
  while ($t -lt $max) {
    $tcp = New-Object Net.Sockets.TcpClient
    try {
      $tcp.Connect('127.0.0.1', $puerto)
      $tcp.Close()
      Write-Host "  $nombre responde en :$puerto"
      return $true
    } catch {
      # aún no
    } finally {
      $tcp.Dispose()
    }
    Start-Sleep 2; $t += 2
  }
  Write-Host "  AVISO: $nombre no responde en :$puerto (mira demo\logs\$nombre*.log)"
  return $false
}

Espera-Puerto 54329 'auth falso' | Out-Null
Espera-Puerto 3000 'API' | Out-Null
Espera-Puerto 5173 'web' | Out-Null

Write-Host ''
Write-Host '============================================'
Write-Host '  DEMO LOCAL LISTA'
Write-Host '  Web:   http://localhost:5173'
Write-Host '  Login: cualquier email y contraseña (ej. demo@demo.es / x)'
Write-Host '  Parar: ./demo/ejecutar.ps1 -Detener'
Write-Host '============================================'
