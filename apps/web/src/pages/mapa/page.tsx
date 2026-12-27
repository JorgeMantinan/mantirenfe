import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useTheme } from 'next-themes';
import { CircleDot, Eraser, Maximize2, Minimize2, RefreshCw, Search } from 'lucide-react';
import type { PathOptions } from 'leaflet';
import { useLocation } from 'react-router-dom';
import { api } from '@/lib/api';
import { useRefresco } from '@/hooks/useRefresco';
import { useMetaPagina } from '@/hooks/useMetaPagina';
import { locale } from '@/i18n';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import {
  funcionIndemnizacion,
  horaGtfs,
  type EstacionResponse,
  type PosicionTrenResponse,
  type PuntoRuta,
  type PuntoTraza,
  type RutaTripResponse,
} from '@mantirenfe/shared-types';

/** leaflet/react-leaflet entran por import dinámico (fuera del chunk raíz). */
type MapaLeaflet = typeof import('./mapa-leaflet');

// Tiles minimalistas (gris claro / gris oscuro) de Esri, sin API key y con
// atribución obligatoria; se eligen según el tema de la web.
//
// OJO: CARTO (Positron/Dark Matter) pasó a exigir API key: sin ella devuelve
// una imagen de 256×256 con el texto «API KEY REQUIRED», que es lo que rompió
// el mapa. Si quieres CARTO, coge una clave gratuita y define VITE_TILES_URL
// (+ VITE_TILES_ATTRIBUTION) en Vercel, que tiene prioridad.
const ATRIBUTION_ESRI =
  '© <a href="https://www.esri.com/">Esri</a>, HERE, Garmin, © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
const TILES = {
  claro: {
    url: 'https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}',
    attribution: ATRIBUTION_ESRI,
  },
  oscuro: {
    url: 'https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
    attribution: ATRIBUTION_ESRI,
  },
} as const;

const CENTRO_ESPANIA: [number, number] = [40.2, -3.7];

/** Zoom de la estación seleccionada desde /estaciones (?estacion=...). */
const ZOOM_ESTACION = 12;

/**
 * Estilo de los marcadores: punto morado con halo blanco. El halo es
 * lo que hace que el punto se vea sobre el lienzo gris (tema claro) y sobre
 * el gris oscuro (tema oscuro).
 *
 * El radio era 4 px y se veía «enano» sobre el mapa: ahora es 7 (11 para la
 * estación seleccionada, que así se distingue además por el tamaño), que
 * además hace más fácil darle al tren en móvil.
 */
const PATH_TREN: PathOptions = {
  color: '#ffffff',
  weight: 2,
  fillColor: '#75258c',
  fillOpacity: 1,
};
const RADIO_TREN = 7;
const RADIO_ESTACION = 11;

/**
 * Panel de las líneas (ruta, recorrido, traza): 350, por debajo de los
 * puntos (`overlayPane`, 400). Ver `PanelLineas` en mapa-leaflet: sin panel
 * propio, las líneas se pintarían ENCIMA de los trenes, porque se añaden
 * después (al abrir el popup) y Leaflet pinta en orden de inserción.
 */
const PANEL_LINEAS = 'lineas';

/**
 * Color de las trazas (la de la BD y la del navegador comparten tono para que
 * se lean como «el camino del tren»). El negro sobre el gris plano del mapa y
 * junto a los puntos morados se perdía: verde azulado oscuro en tema claro y
 * off-white #F5F5F4 (nunca blanco puro, que se funde con el gris) en oscuro.
 */
const TRAZA_TEMA = { claro: '#0f766e', oscuro: '#f5f5f4' } as const;

/**
 * Lo que le queda del trayecto al tren seleccionado (paradas del GTFS
 * estático, `GET /trenes/ruta`): ámbar sólido para distinguirlo de lo
 * recorrido (verde azulado discontinuo) y de los puntos morados. Las dos
 * mitades se encuentran justo en el tren, así que nunca se pisan.
 */
const PATH_RUTA: PathOptions = {
  color: '#f59e0b',
  weight: 4,
  opacity: 0.75,
  pane: PANEL_LINEAS,
};
/** Marcador de la estación elegida: ámbar y radio mayor para distinguirlo de los trenes. */
const PATH_ESTACION: PathOptions = {
  color: '#f59e0b',
  fillColor: '#f59e0b',
  fillOpacity: 0.9,
  weight: 3,
};

/**
 * Altura del mapa (fuera de embebido): 480px, y más alto en pantallas con el
 * viewport por encima de 1000px de alto, donde sobra sitio en vertical.
 */
const ALTURA_MAPA = 'h-[480px] [@media(min-height:1000px)]:h-[640px]';

/** Parte la traza en segmentos si entre puntos hay más de maxMin de diferencia
 * (evita rectas fantasma cuando el tren lleva parado/aparcado o cambió de servicio). */
function segmentarPorHuecos(puntos: PuntoTraza[], maxMin = 30): PuntoTraza[][] {
  const segmentos: PuntoTraza[][] = [];
  let actual: PuntoTraza[] = [];
  for (const p of puntos) {
    const previo = actual[actual.length - 1];
    if (previo && (new Date(p.en).getTime() - new Date(previo.en).getTime()) / 60_000 > maxMin) {
      segmentos.push(actual);
      actual = [];
    }
    actual.push(p);
  }
  if (actual.length > 0) segmentos.push(actual);
  return segmentos;
}

/**
 * Margen (en grados) para dar por buena la posición de un tren como «en su
 * ruta»: cubre lo que la vía se aparta de las rectas entre estaciones (curvas,
 * cambios de vía) sin llegar a dibujar un rayo hacia otro sitio.
 *
 * Medido en el caso del 03122 (AVE, sin shapes: se dibuja la recta entre
 * paradas): su posición quedaba a 8 km (0,073°) del tramo recto
 * Zaragoza→Guadalajara, y en los tramos más curvos esa desviación de la recta
 * contra el raíl pasa de 0,1° — el punto del tren salía FUERA de sus líneas.
 * 0,2° (~22 km) sigue descartando los rayos de verdad (un trip caducado suele
 * estar cientos de km, no veinte).
 */
const UMBRAL_TRAZA_RUTA_GRADOS = 0.2;

/** Distancia² (en grados: basta para comparar) de un punto al segmento [a, b]. */
function distancia2AlSegmento(
  p: { latitud: number; longitud: number },
  a: { latitud: number; longitud: number },
  b: { latitud: number; longitud: number },
): number {
  const dx = b.latitud - a.latitud;
  const dy = b.longitud - a.longitud;
  const tramo2 = dx * dx + dy * dy;
  if (tramo2 === 0) {
    return (p.latitud - a.latitud) ** 2 + (p.longitud - a.longitud) ** 2;
  }
  // Proyección acotada al segmento: el parámetro t dice «a mitad de qué
  // tramo» está el tren, que es justo lo que hay que cortar.
  let t = ((p.latitud - a.latitud) * dx + (p.longitud - a.longitud) * dy) / tramo2;
  t = Math.max(0, Math.min(1, t));
  const px = a.latitud + t * dx - p.latitud;
  const py = a.longitud + t * dy - p.longitud;
  return px * px + py * py;
}

/**
 * Geometría a dibujar del trayecto: la forma real de la vía (shapes del GTFS,
 * cientos de puntos que siguen la curva) si el feed la trae; si no, las
 * paradas de la ruta (rectas entre estaciones). El feed AV/LD no publica
 * shapes y el CER los trae sin enlazar, así que el API los empareja por
 * extremos y solo los devuelve cuando encajan.
 */
export function puntosParaDibujar(ruta: {
  puntos: ReadonlyArray<Pick<PuntoRuta, 'latitud' | 'longitud'>>;
  forma?: ReadonlyArray<Pick<PuntoRuta, 'latitud' | 'longitud'>>;
}): ReadonlyArray<Pick<PuntoRuta, 'latitud' | 'longitud'>> {
  return ruta.forma && ruta.forma.length >= 2 ? ruta.forma : ruta.puntos;
}

/** Índice del tramo más cercano a la posición y su distancia² (en grados). */
function tramoMasCercano(
  ruta: ReadonlyArray<Pick<PuntoRuta, 'latitud' | 'longitud'>>,
  posicion: { latitud: number; longitud: number },
): { tramo: number; distancia2: number } {
  let tramo = 0;
  let distancia2 = Infinity;
  for (let i = 0; i < ruta.length - 1; i++) {
    const a = ruta[i];
    const b = ruta[i + 1];
    if (!a || !b) continue;
    const d2 = distancia2AlSegmento(posicion, a, b);
    if (d2 < distancia2) {
      distancia2 = d2;
      tramo = i;
    }
  }
  return { tramo, distancia2 };
}

/**
 * Recorrido hecho por un tren: los puntos de su ruta desde la estación de
 * salida hasta su posición actual (incluida).
 *
 * Por qué hace falta: la traza de la BD casi no tiene puntos (se guarda
 * poquísimas veces al día) y el recorrido visto en el navegador solo cubre lo
 * que lleva abierta la pestaña, así que «Ver traza» no enseñaba nada y las
 * líneas empezaban en el momento en que se cargó la web. La ruta GTFS es lo
 * único que siempre dibuja «desde que el tren empezó a avanzar hasta aquí»
 * sin cargar nada de la BD.
 *
 * - La posición se proyecta sobre los TRAMOS (no sobre los puntos): si no, un
 *   tren a mitad de un tramo largo se colgaría del siguiente punto y la línea
 *   se pasaría de su posición real.
 * - Si queda muy lejos de su ruta (tripId caducado, tren moviéndose por otra
 *   vía) se devuelve []: mejor nada que un rayo fantasma.
 */
export function trazaDesdeRuta(
  ruta: ReadonlyArray<Pick<PuntoRuta, 'latitud' | 'longitud'>>,
  posicion: { latitud: number; longitud: number },
): [number, number][] {
  if (ruta.length < 2) return [];
  const { tramo, distancia2 } = tramoMasCercano(ruta, posicion);
  if (Math.sqrt(distancia2) > UMBRAL_TRAZA_RUTA_GRADOS) return [];
  return [
    ...ruta.slice(0, tramo + 1).map((p) => [p.latitud, p.longitud] as [number, number]),
    [posicion.latitud, posicion.longitud],
  ];
}

/**
 * Lo que le queda al tren: desde su posición actual hasta la estación de
 * destino, proyectado igual que `trazaDesdeRuta`. Dibujando lo hecho
 * (discontinuo) y lo que falta (ámbar sólido) SE VE LA RUTA COMPLETA sin que
 * las dos líneas se pisen, que era la queja.
 *
 * Si el tren está fuera de su ruta no hay por dónde cortar: se devuelve la
 * ruta entera para que al menos se vea el trayecto.
 */
export function restoDesdeRuta(
  ruta: ReadonlyArray<Pick<PuntoRuta, 'latitud' | 'longitud'>>,
  posicion: { latitud: number; longitud: number },
): [number, number][] {
  if (ruta.length < 2) return [];
  const { tramo, distancia2 } = tramoMasCercano(ruta, posicion);
  if (Math.sqrt(distancia2) > UMBRAL_TRAZA_RUTA_GRADOS) {
    return ruta.map((p) => [p.latitud, p.longitud] as [number, number]);
  }
  return [
    [posicion.latitud, posicion.longitud],
    ...ruta.slice(tramo + 1).map((p) => [p.latitud, p.longitud] as [number, number]),
  ];
}

/* ------------------------------------------------------------------ */
/* Recorrido visto en el navegador.                                    */
/*                                                                     */
/* La traza de la BD (`/trenes/posiciones/traza`) se escribe poquísimas */
/* veces al día, así que la mayoría de trenes no tienen ninguna. En     */
/* cambio las posiciones en vivo llegan cada 30 s: se acumulan aquí, en */
/* memoria + sessionStorage, para poder dibujar por dónde ha pasado el  */
/* tren mientras el mapa ha estado abierto. No escribe nada en la BD ni */
/* mantiene despierto a nadie.                                          */
/* ------------------------------------------------------------------ */

/**
 * Un punto del recorrido es un `PuntoTraza` con su momento: así se reutiliza
 * `segmentarPorHuecos` para cortar por huecos. Sin fecha no se puede cortar y
 * saldrían rectas fantasma cuando el tren desaparece del feed (p. ej. al
 * entrar en un túnel o al aparcar) y reaparece lejos.
 */
type PuntoVisto = PuntoTraza;
/**
 * `visto` = último refresh en el que apareció; `cambio` = último refresh en el
 * que su posición CAMBIÓ. El segundo es el que manda al aplicar el tope de
 * vehículos: si no, la primera carga se queda con una lista arbitraria (casi
 * todos parados) y los trenes que se mueven fuera de esa lista nunca llegan a
 * acumular puntos, porque cada refresh empiezan de cero.
 */
type Recorrido = { puntos: PuntoVisto[]; visto: number; cambio: number };
/** Map en vez de objeto: además de más rápido, no dispara el aviso de
 *  `security/detect-object-injection` (clave dinámica sobre objeto plano). */
type Recorridos = Map<string, Recorrido>;

const CLAVE_RECORRIDO = 'mantirenfe:mapa:recorrido';
/** 30 s por punto × 120 = 60 min de recorrido por vehículo. Con 80 vehículos
 *  esto ocupa ~1,4 MB de sessionStorage (límite típico: 5 MB por origen). */
const MAX_PUNTOS_POR_VEHICULO = 120;
const MAX_VEHICULOS = 80;
/** Nada de «movimientos» de milímetros: ~5 m de margen (el feed trae 7
 *  decimales, así que ni el redondeo ni el GPS ruidoso generan puntos). */
const EPSILON_GRADOS = 0.00005;
const VIDA_RECORRIDO_MS = 6 * 60 * 60_000;
/** Un refresh cada 30 s: si entre dos puntos hay más de 5 min, el hueco es
 *  real (tren fuera del feed) y se corta la línea. */
const HUECO_RECORRIDO_MIN = 5;
/**
 * La BD escribe la traza cada ~30 min (`POSICIONES_HISTORIAL_SEG`), así que el
 * corte tiene que ser holgado o todos los segmentos salen de un punto y no se
 * dibuja nada.
 */
const HUECO_TRAZA_BD_MIN = 90;

function leerRecorridos(): Recorridos {
  try {
    const bruto = sessionStorage.getItem(CLAVE_RECORRIDO);
    if (!bruto) return new Map();
    const datos = JSON.parse(bruto) as Record<
      string,
      { puntos?: PuntoTraza[]; visto?: number; cambio?: number }
    >;
    if (typeof datos !== 'object' || datos === null) return new Map();
    // Formato antiguo (pares [lat, lng] sin fecha o sin «cambio»): se descarta
    // entero, que sin fecha no se puede cortar por huecos.
    const validos = Object.entries(datos).filter(
      ([, recorrido]) =>
        Array.isArray(recorrido?.puntos) &&
        typeof recorrido.visto === 'number' &&
        typeof recorrido.cambio === 'number' &&
        recorrido.puntos.every((punto) => typeof punto?.en === 'string'),
    );
    return new Map(validos) as Recorridos;
  } catch {
    // sessionStorage bloqueado o dato corrupto: se empieza de cero
    return new Map();
  }
}

function guardarRecorridos(recorridos: Recorridos): void {
  try {
    sessionStorage.setItem(CLAVE_RECORRIDO, JSON.stringify(Object.fromEntries(recorridos)));
  } catch {
    // Lleno o bloqueado: el recorrido sigue en memoria, que es lo que importa
  }
}

/** Añade la posición actual de cada tren y poda lo antiguo. (Exportado para
 *  el test; `ahora` se inyecta para poder simular los refrescos.) */
export function incorporarPuntos(
  prev: Recorridos,
  trenes: PosicionTrenResponse[],
  ahora = Date.now(),
): Recorridos {
  const corte = ahora - VIDA_RECORRIDO_MS;
  const siguiente: Recorridos = new Map();
  for (const [vehiculo, recorrido] of prev) {
    if (ahora - recorrido.visto <= VIDA_RECORRIDO_MS) siguiente.set(vehiculo, recorrido);
  }
  for (const tren of trenes) {
    const previo = siguiente.get(tren.id);
    // Poda también punto a punto: con 6 h de vida y cortes por huecos, un
    // punto viejo suelto solo ensuciaría la memoria de la pestaña
    const puntos = (previo?.puntos ?? []).filter((p) => Date.parse(p.en) > corte);
    const ultimo = puntos[puntos.length - 1];
    if (
      ultimo &&
      Math.abs(ultimo.latitud - tren.latitud) < EPSILON_GRADOS &&
      Math.abs(ultimo.longitud - tren.longitud) < EPSILON_GRADOS
    ) {
      // Parado: se actualiza la vista pero no el «cambio»
      siguiente.set(tren.id, { puntos, visto: ahora, cambio: previo?.cambio ?? ahora });
      continue;
    }
    puntos.push({
      en: new Date(ahora).toISOString(),
      latitud: tren.latitud,
      longitud: tren.longitud,
      retrasoSeg: tren.retrasoSeg ?? null,
    });
    siguiente.set(tren.id, {
      puntos: puntos.slice(-MAX_PUNTOS_POR_VEHICULO),
      visto: ahora,
      cambio: ahora,
    });
  }
  if (siguiente.size > MAX_VEHICULOS) {
    // Primero el número de puntos: así un tren que acaba de aparecer (1 punto)
    // no echa del mapa a otro que lleva media hora trazando. A igualdad de
    // puntos, manda el que se movió hace menos.
    const orden = [...siguiente.entries()]
      .sort((a, b) => b[1].puntos.length - a[1].puntos.length || b[1].cambio - a[1].cambio)
      .map(([id]) => id);
    for (const id of orden.slice(MAX_VEHICULOS)) siguiente.delete(id);
  }
  return siguiente;
}

interface PopupProps {
  tren: PosicionTrenResponse;
  traza: { vehiculo: string; puntos: PuntoTraza[] } | null;
  cargandoTraza: boolean;
  trazaVisible: boolean;
  onAlternar: (vehiculo: string, tripId?: string | null) => void;
  /** Puntos de la ruta del tren (vacío = el trip no tiene ruta en la BD). */
  ruta: PuntoRuta[] | null;
  /** ¿Sigue en vuelo la petición de la ruta? (mientras tanto, no hay texto definitivo) */
  cargandoRuta: boolean;
}

/**
 * Contenido del popup, memoizado: solo cambia si cambia el tren o la traza.
 * La traza se precarga al abrir el popup, así que aquí solo se decide si el
 * botón está cargando, si se puede mostrar u ocultar, o si no hay traza.
 */
const PopupTren = memo(function PopupTren({
  tren,
  traza,
  cargandoTraza,
  trazaVisible,
  onAlternar,
  ruta,
  cargandoRuta,
}: PopupProps) {
  const { t } = useTranslation();
  const indemnizacion = tren.retrasoSeg != null ? funcionIndemnizacion(tren.retrasoSeg) : null;
  const trazaEste = traza?.vehiculo === tren.id ? traza : null;
  // Solo se ofrece si de verdad se puede dibujar: con los cortes por huecos,
  // una traza de dos puntos separados más de HUECO_TRAZA_BD_MIN no tiene
  // segmento utilizable y el botón no llevaría a nada.
  const trazaDisponible =
    trazaEste !== null &&
    segmentarPorHuecos(trazaEste.puntos, HUECO_TRAZA_BD_MIN).some(
      (segmento) => segmento.length >= 2,
    );
  const visible = trazaEste !== null && trazaVisible;
  const rutaEste = tren.tripId && ruta ? ruta : null;
  const rutaDisponible = rutaEste !== null && rutaEste.length >= 2;
  // Mientras algo siga en vuelo y no haya nada todavía que enseñar, se dice
  // «Cargando...»: la traza llega antes que la ruta (~1 s) y sin esta
  // comprobación el popup parpadeaba «Traza no disponible» en ese intervalo,
  // que es lo que hacía parecer que había muchísimos trenes sin recorrido.
  const cargando = !trazaDisponible && !rutaDisponible && (cargandoTraza || cargandoRuta);

  return (
    <div className="space-y-1 text-sm">
      <strong>
        {tren.numeroTren ?? t('mapa.tren')}
        {tren.operador ? ` · ${tren.operador}` : ''}
      </strong>
      {tren.origenNombre && tren.destinoNombre && (
        <p className="font-medium">
          {tren.origenNombre} → {tren.destinoNombre}
        </p>
      )}
      {tren.salida && (
        <p>
          {t('mapa.salida', { hora: horaGtfs(tren.salida) })}
          {tren.llegada ? t('mapa.llegada', { hora: horaGtfs(tren.llegada) }) : ''}
        </p>
      )}
      {tren.cancelado && <p className="font-semibold text-red-600">{t('estados.cancelado')}</p>}
      {tren.velocidadKmh != null && <p>{tren.velocidadKmh} km/h</p>}
      {tren.retrasoSeg != null && (
        <p className={tren.retrasoSeg >= 300 ? 'font-semibold text-red-600' : ''}>
          {tren.retrasoSeg > 0
            ? t('estados.retraso', { min: Math.round(tren.retrasoSeg / 60) })
            : t('estados.aTiempo')}
        </p>
      )}
      {indemnizacion && (
        <p className="font-semibold text-red-600">
          {t('mapa.compromiso', { texto: indemnizacion.descripcion })}
        </p>
      )}
      <p className="text-xs text-gray-500">
        {t('mapa.actualizado', {
          hora: new Date(tren.actualizadaEn).toLocaleTimeString(locale()),
        })}
      </p>
      <div className="flex flex-wrap items-center gap-2 pt-1">
        {cargando ? (
          <Button variant="outline" size="sm" disabled>
            {t('mapa.cargando')}
          </Button>
        ) : trazaDisponible ? (
          <Button variant="outline" size="sm" onClick={() => onAlternar(tren.id, tren.tripId)}>
            {visible ? t('mapa.ocultarTraza') : t('mapa.verTraza')}
          </Button>
        ) : rutaDisponible ? (
          // Sin puntos en la BD, la línea discontinua ES el recorrido previsto
          // (desde la estación de salida hasta aquí): se avisa para no
          // confundirlo con una traza grabada.
          <span className="text-xs text-muted-foreground">{t('mapa.trazaSinGrabar')}</span>
        ) : (
          <span className="text-xs text-muted-foreground">{t('mapa.trazaNoDisponible')}</span>
        )}
      </div>
    </div>
  );
});

export function PaginaMapa() {
  useMetaPagina('/mapa');
  const { t } = useTranslation();
  // Dentro de la APK (?app=1) el mapa ocupa casi toda la pantalla
  const { search } = useLocation();
  const embebido = new URLSearchParams(search).get('app') === '1';
  const [trenes, setTrenes] = useState<PosicionTrenResponse[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(true);
  const [traza, setTraza] = useState<{ vehiculo: string; puntos: PuntoTraza[] } | null>(null);
  const [trazaVisible, setTrazaVisible] = useState(false);
  const [cargandoTraza, setCargandoTraza] = useState(false);
  const [filtro, setFiltro] = useState('');
  const [leaflet, setLeaflet] = useState<MapaLeaflet | null>(null);

  // ?estacion=Nombre&lat=..&lng=..: llega desde /estaciones y se lee una sola
  // vez, al montar; sin coords buscaremos la estación por nombre más abajo.
  const [entrada] = useState(() => {
    const params = new URLSearchParams(search);
    const nombre = params.get('estacion')?.trim() || null;
    const lat = params.get('lat');
    const lng = params.get('lng');
    const latNum = lat === null ? NaN : Number(lat);
    const lngNum = lng === null ? NaN : Number(lng);
    const conCoords = Number.isFinite(latNum) && Number.isFinite(lngNum);
    return {
      nombre,
      coords: nombre !== null && conCoords ? ([latNum, lngNum] as [number, number]) : null,
    };
  });
  const [centroEstacion, setCentroEstacion] = useState<[number, number] | null>(entrada.coords);

  // Recorrido visto en el navegador (no en la BD): ver `incorporarPuntos`.
  // Apagado por defecto: es rastro de ESTA sesión y sin más, no el recorrido
  // desde la salida (ese lo dibuja la ruta del tren seleccionado).
  const [recorridos, setRecorridos] = useState<Recorridos>(leerRecorridos);
  const [mostrarRecorrido, setMostrarRecorrido] = useState(false);
  useEffect(() => {
    guardarRecorridos(recorridos);
  }, [recorridos]);

  // Tiles según el tema (CARTO Positron / Dark Matter). VITE_TILES_URL manda
  // si está definida, como hasta ahora.
  const { resolvedTheme } = useTheme();

  // Pantalla completa de la tarjeta del mapa con la Fullscreen API del
  // navegador (ESC sale). Al cambiar el tamaño Leaflet no se re-mide solo:
  // lo hace ReajustePantalla escuchando `fullscreenchange`.
  const tarjetaRef = useRef<HTMLDivElement>(null);
  const [pantallaCompleta, setPantallaCompleta] = useState(false);
  useEffect(() => {
    const cambio = () => setPantallaCompleta(document.fullscreenElement === tarjetaRef.current);
    document.addEventListener('fullscreenchange', cambio);
    return () => document.removeEventListener('fullscreenchange', cambio);
  }, []);
  const alternarPantallaCompleta = useCallback(() => {
    if (document.fullscreenElement) {
      void document.exitFullscreen();
    } else {
      void tarjetaRef.current?.requestFullscreen().catch(() => undefined);
    }
  }, []);
  const tiles = useMemo(() => {
    const propio = import.meta.env.VITE_TILES_URL as string | undefined;
    if (propio) {
      return {
        url: propio,
        attribution:
          (import.meta.env.VITE_TILES_ATTRIBUTION as string | undefined) ?? TILES.claro.attribution,
      };
    }
    return resolvedTheme === 'dark' ? TILES.oscuro : TILES.claro;
  }, [resolvedTheme]);

  // Trazas con el mismo tono en los dos estilos: verde azulado sobre el gris
  // claro y off-white sobre el gris oscuro (ver TRAZA_TEMA). Las dos van
  // discontinuas: así se distinguen de la ruta completa (ámbar sólido) y de
  // los puntos morados de los trenes.
  const trazas = useMemo(() => {
    const color = resolvedTheme === 'dark' ? TRAZA_TEMA.oscuro : TRAZA_TEMA.claro;
    return {
      bd: { color, weight: 3, opacity: 0.9, dashArray: '6 8', pane: PANEL_LINEAS } as PathOptions,
      navegador: {
        color,
        weight: 3,
        opacity: 0.85,
        dashArray: '6 8',
        pane: PANEL_LINEAS,
      } as PathOptions,
    };
  }, [resolvedTheme]);

  // leaflet se carga una sola vez, al entrar en la página
  useEffect(() => {
    let cancelado = false;
    void import('./mapa-leaflet')
      .then((modulo) => {
        if (!cancelado) setLeaflet(modulo);
      })
      .catch(() => undefined);
    return () => {
      cancelado = true;
    };
  }, []);

  // Sin coords en la URL buscamos la estación por nombre: una única petición
  // al montar (el endpoint admite `q` y devuelve la mejor coincidencia).
  useEffect(() => {
    if (entrada.nombre === null || entrada.coords !== null) return;
    let cancelado = false;
    api<EstacionResponse[]>(`/estaciones?q=${encodeURIComponent(entrada.nombre)}&limite=1`)
      .then((r) => {
        const estacion = r[0];
        if (cancelado || !estacion || estacion.latitud == null || estacion.longitud == null) {
          return;
        }
        setCentroEstacion([estacion.latitud, estacion.longitud]);
      })
      .catch(() => {
        // Sin coords nos quedamos en la vista general: el mapa sigue siendo útil
      });
    return () => {
      cancelado = true;
    };
  }, [entrada]);

  // Ruta del tren con el popup abierto (paradas del GTFS estático con
  // coordenadas): se pide al abrirlo y se borra al cerrarlo, así que solo hay
  // una a la vez — el mapa no se llena de líneas y cada tren enseña SU ruta.
  // `para` es el vehículo: si mientras está en vuelo se abre otro tren, la
  // respuesta vieja no se llega a pintar.
  const [ruta, setRuta] = useState<{ para: string; datos: RutaTripResponse } | null>(null);
  // La ruta tarda ~1 s (2 consultas) y la traza llega antes: sin este flag el
  // popup enseñaba «Traza no disponible» durante esa espera, que es lo que
  // hacía parecer que había muchísimos trenes sin recorrido.
  const [cargandoRuta, setCargandoRuta] = useState(false);

  // Única petición de traza viva: si cambia el popup (u otra llega antes),
  // la anterior se aborta y su respuesta se descarta.
  const peticionTraza = useRef<{ vehiculo: string; control: AbortController } | null>(null);
  useEffect(
    () => () => {
      peticionTraza.current?.control.abort();
    },
    [],
  );

  /**
   * Descarga la traza de un vehículo y la deja en caché. `mostrar` decide si
   * se pinta la polilínea al llegar; si ya está en caché no se vuelve a pedir.
   */
  const cargarTraza = useCallback(
    (vehiculo: string, tripId: string | null | undefined, mostrar: boolean) => {
      if (traza?.vehiculo === vehiculo) {
        if (mostrar) setTrazaVisible(true);
        return;
      }
      if (peticionTraza.current?.vehiculo === vehiculo) return; // ya está en vuelo
      // Al elegir otro tren, la traza del anterior se oculta YA (no al cerrar
      // su popup, que ya no borra nada: así se puede examinar con calma).
      setTrazaVisible(false);
      peticionTraza.current?.control.abort();
      const control = new AbortController();
      peticionTraza.current = { vehiculo, control };
      setCargandoTraza(true);
      api<{ vehiculo: string; puntos: PuntoTraza[] }>(
        `/trenes/posiciones/traza?vehiculo=${encodeURIComponent(vehiculo)}&horas=24${
          tripId ? `&tripId=${encodeURIComponent(tripId)}` : ''
        }`,
        { signal: control.signal },
      )
        .then((datos) => {
          if (peticionTraza.current?.control !== control) return;
          setTraza(datos);
          setTrazaVisible(mostrar);
        })
        .catch(() => {
          // popup efímero: no bloquear el mapa por un error de la traza
        })
        .finally(() => {
          if (peticionTraza.current?.control === control) {
            peticionTraza.current = null;
            setCargandoTraza(false);
          }
        });
    },
    [traza?.vehiculo],
  );

  /** Al abrir el popup se precarga; el botón solo alterna mostrar/ocultar. */
  const alternarTraza = useCallback(
    (vehiculo: string, tripId?: string | null) => {
      if (traza?.vehiculo === vehiculo && trazaVisible) {
        setTrazaVisible(false);
        return;
      }
      cargarTraza(vehiculo, tripId, true);
    },
    [cargarTraza, traza?.vehiculo, trazaVisible],
  );

  // Lo mismo para la ruta: se descarga una sola vez por trip y se cachea en
  // el estado (no hace falta persistirla: se vuelve a pedir al reabrir).
  const peticionRuta = useRef<{ tripId: string; control: AbortController } | null>(null);
  useEffect(
    () => () => {
      peticionRuta.current?.control.abort();
    },
    [],
  );

  /**
   * Borra del mapa todo lo dibujado por selección (ruta + traza grabada) y
   * aborta lo que siga en vuelo. Las líneas se quedan al cerrar el popup,
   * así que este es el único reset manual.
   */
  const limpiarTraza = useCallback(() => {
    peticionTraza.current?.control.abort();
    peticionTraza.current = null;
    peticionRuta.current?.control.abort();
    peticionRuta.current = null;
    setRuta(null);
    setTraza(null);
    setTrazaVisible(false);
    setCargandoTraza(false);
    setCargandoRuta(false);
  }, []);

  /**
   * Descarga la ruta del tren que acaba de abrir su popup, con su número de
   * tren y posición para que el API pueda elegir la variante que de verdad
   * pasa por donde está (el feed publica el mismo servicio en varios tripIds).
   */
  const cargarRuta = useCallback(
    (tren: PosicionTrenResponse) => {
      if (!tren.tripId) return;
      if (ruta?.para === tren.id) return;
      if (peticionRuta.current?.tripId === tren.tripId) return; // ya está en vuelo
      // Las líneas del tren anterior se ocultan AL ELEGIR otro: aquí mismo,
      // sin esperar a que llegue la ruta nueva (el popup del tren nuevo puede
      // abrir antes de cerrar el viejo).
      setRuta((prev) => (prev && prev.para !== tren.id ? null : prev));
      peticionRuta.current?.control.abort();
      const control = new AbortController();
      peticionRuta.current = { tripId: tren.tripId, control };
      setCargandoRuta(true);
      const params = new URLSearchParams({ tripId: tren.tripId });
      if (tren.numeroTren) params.set('numeroTren', tren.numeroTren);
      params.set('lat', String(tren.latitud));
      params.set('lng', String(tren.longitud));
      api<RutaTripResponse>(`/trenes/ruta?${params.toString()}`, { signal: control.signal })
        .then((datos) => {
          if (peticionRuta.current?.control !== control) return;
          setRuta({ para: tren.id, datos });
        })
        .catch(() => {
          // popup efímero: no bloquear el mapa por un error de la ruta
        })
        .finally(() => {
          if (peticionRuta.current?.control === control) {
            peticionRuta.current = null;
            setCargandoRuta(false);
          }
        });
    },
    [ruta?.para],
  );

  // La primera carga enseña el esqueleto; las siguientes son silenciosas.
  // El refresco (30 s) se pausa con la pestaña oculta y salta al volver.
  const primeraCarga = useRef(true);
  const refrescar = useCallback(
    (mostrarCarga: boolean) => {
      if (mostrarCarga) setCargando(true);
      api<{ trenes: PosicionTrenResponse[] }>('/trenes/posiciones')
        .then((d) => {
          setTrenes(d.trenes);
          // Cada refresco aporta un punto por tren al recorrido visto
          setRecorridos((prev) => incorporarPuntos(prev, d.trenes));
          setError(null);
        })
        .catch((e: unknown) => {
          setError(e instanceof Error && e.message ? e.message : t('mapa.errorCarga'));
        })
        .finally(() => {
          if (mostrarCarga) setCargando(false);
        });
    },
    [t],
  );
  useRefresco(() => {
    const mostrar = primeraCarga.current;
    primeraCarga.current = false;
    refrescar(mostrar);
  }, 30_000);

  // ¿Cuánto falta la última posición conocida? Si el feed de Renfe se para,
  // el mapa se queda «congelado» y parece que no circulan trenes.
  const desfaseMin = useMemo(() => {
    if (!trenes || trenes.length === 0) return 0;
    const ultima = Math.max(...trenes.map((t) => new Date(t.actualizadaEn).getTime()));
    if (!Number.isFinite(ultima)) return 0;
    return Math.max(0, Math.floor((Date.now() - ultima) / 60_000));
  }, [trenes]);

  const q = filtro.trim().toLowerCase();
  const visibles = useMemo(() => {
    const lista = trenes ?? [];
    if (!q) return lista;
    return lista.filter(
      (t) =>
        (t.numeroTren ?? '').toLowerCase().includes(q) ||
        (t.origenNombre ?? '').toLowerCase().includes(q) ||
        (t.destinoNombre ?? '').toLowerCase().includes(q) ||
        t.id.toLowerCase().includes(q),
    );
  }, [trenes, q]);

  // Recorrido del tren seleccionado: lo hecho (discontinuo) y lo que le queda
  // (ámbar sólido) hasta el destino. Se recalcula en cada refresco, así la
  // línea sigue al tren mientras su popup está abierto.
  const trenSeleccionado = ruta ? (visibles.find((v) => v.id === ruta.para) ?? null) : null;
  const puntosRuta = ruta && trenSeleccionado ? puntosParaDibujar(ruta.datos) : null;
  const trazoHecho =
    trenSeleccionado && puntosRuta ? trazaDesdeRuta(puntosRuta, trenSeleccionado) : [];
  const trazoFalta =
    trenSeleccionado && puntosRuta ? restoDesdeRuta(puntosRuta, trenSeleccionado) : [];

  return (
    <div className="space-y-4 animate-fade-in">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-heading text-3xl font-bold tracking-tight">{t('mapa.titulo')}</h1>
            {entrada.nombre !== null && (
              <Badge variant="outline" className="border-primary text-primary">
                {t('mapa.estacionSeleccionada', { nombre: entrada.nombre })}
              </Badge>
            )}
          </div>
          <p className="text-muted-foreground">{t('mapa.subtitulo')}</p>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <div className="relative">
            <Search
              className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              value={filtro}
              onChange={(e) => setFiltro(e.target.value)}
              placeholder={t('mapa.placeholder')}
              className="w-48 pl-8"
              aria-label={t('mapa.filtrarAria')}
            />
          </div>
          <span className="text-sm text-muted-foreground">
            {trenes
              ? q
                ? t('mapa.recuentoFiltrado', { visibles: visibles.length, total: trenes.length })
                : t('mapa.recuento', { total: trenes.length })
              : '—'}
          </span>
          <div className="flex items-center gap-2" title={t('mapa.recorridoPista')}>
            <Switch
              id="recorrido"
              checked={mostrarRecorrido}
              onCheckedChange={setMostrarRecorrido}
            />
            <Label htmlFor="recorrido" className="cursor-pointer text-sm text-muted-foreground">
              {t('mapa.recorrido')}
            </Label>
          </div>
          {/* Las líneas no se borran al cerrar el popup: este es el reset manual */}
          <Button
            variant="outline"
            size="sm"
            onClick={limpiarTraza}
            disabled={ruta === null && !trazaVisible}
          >
            <Eraser className="h-4 w-4" aria-hidden="true" /> {t('mapa.limpiarTraza')}
          </Button>
          <Button variant="outline" size="sm" onClick={() => refrescar(true)} disabled={cargando}>
            <RefreshCw className={cargando ? 'animate-spin' : ''} aria-hidden="true" />{' '}
            {t('mapa.actualizar')}
          </Button>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
          {error}
          {/* Pista de despliegue («revisa la URL de GTFS-RT en .env»): es para
              quien mantiene el proyecto, no para quien se queda sin conexión.
              Solo en desarrollo; en producción el usuario ve solo lo de arriba. */}
          {import.meta.env.DEV && (
            <span className="mt-1 block text-xs opacity-75">
              {t('mapa.errorApiAntes')}
              <code>.env</code>
              {t('mapa.errorApiDespues')}
            </span>
          )}
        </div>
      )}

      {desfaseMin >= 5 && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
          {t('mapa.feedLento', { min: desfaseMin })}
        </div>
      )}

      {trenes !== null && q && visibles.length === 0 && (
        <p className="text-sm text-muted-foreground">{t('mapa.sinCoincidencias', { filtro })}</p>
      )}

      <Card ref={tarjetaRef} className="tarjeta-mapa overflow-hidden">
        <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0 pb-2">
          <div className="space-y-1.5">
            <CardTitle className="flex items-center gap-2 text-lg">
              <CircleDot className="h-4 w-4 text-primary" aria-hidden="true" />{' '}
              {t('mapa.redTitulo')}
            </CardTitle>
            <CardDescription>{t('mapa.redDatos')}</CardDescription>
            {/* Guía de las líneas: qué es discontinuo, qué es sólido y dónde
                está el tren. Siempre visible, también sin tren seleccionado. */}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="h-0 w-6 border-t-2 border-dashed"
                  style={{ borderColor: trazas.navegador.color ?? '#0f766e' }}
                />
                {t('mapa.leyendaHecho')}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="h-0 w-6 border-t-2"
                  style={{ borderColor: PATH_RUTA.color ?? '#f59e0b' }}
                />
                {t('mapa.leyendaFalta')}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="h-2.5 w-2.5 rounded-full"
                  style={{ backgroundColor: PATH_TREN.fillColor ?? '#75258c' }}
                />
                {t('mapa.leyendaPosicion')}
              </span>
            </div>
          </div>
          <Button
            variant="outline"
            size="sm"
            className="shrink-0 whitespace-nowrap"
            onClick={alternarPantallaCompleta}
          >
            {pantallaCompleta ? (
              <Minimize2 className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Maximize2 className="h-4 w-4" aria-hidden="true" />
            )}
            {pantallaCompleta ? t('mapa.salirPantallaCompleta') : t('mapa.pantallaCompleta')}
          </Button>
        </CardHeader>
        <CardContent className="contenido-mapa p-0">
          {cargando && trenes === null ? (
            <Skeleton className={`${ALTURA_MAPA} w-full rounded-none`} />
          ) : leaflet === null ? (
            // Mientras baja el chunk de leaflet
            <Skeleton className={`${ALTURA_MAPA} w-full rounded-none`} />
          ) : (
            <leaflet.MapContainer
              center={CENTRO_ESPANIA}
              zoom={6}
              className={
                pantallaCompleta
                  ? 'h-full w-full'
                  : embebido
                    ? 'h-[calc(100vh-15rem)] min-h-[320px] w-full'
                    : ALTURA_MAPA
              }
              scrollWheelZoom
            >
              <leaflet.ReajustePantalla />
              <leaflet.PanelLineas nombre={PANEL_LINEAS} />
              <leaflet.TileLayer attribution={tiles.attribution} url={tiles.url} />
              <leaflet.Actualizador posiciones={trenes ?? []} />
              {centroEstacion && <leaflet.Centrador center={centroEstacion} zoom={ZOOM_ESTACION} />}
              {/* ── Líneas en su propio panel (350), por debajo de los puntos
                  (400): aunque se añadan después (al abrir un popup), Leaflet
                  pinta por panel y los trenes siguen encima. ── */}

              {/* Rastro visto en el navegador (opt-in): solo lo visto mientras
                  el mapa ha estado abierto; cortado por huecos para no
                  enganchar rectas fantasma. */}
              {mostrarRecorrido &&
                visibles.map((tren) => {
                  const puntos = recorridos.get(tren.id)?.puntos;
                  if (!puntos) return null;
                  return segmentarPorHuecos(puntos, HUECO_RECORRIDO_MIN).map((segmento) =>
                    segmento.length > 1 ? (
                      <leaflet.Polyline
                        key={`visto-${tren.id}-${segmento[0]?.en}`}
                        positions={segmento.map((p) => [p.latitud, p.longitud] as [number, number])}
                        pathOptions={trazas.navegador}
                      />
                    ) : null,
                  );
                })}

              {/* Ruta del tren seleccionado, partida en dos mitades que se
                  encuentran en el tren: lo recorrido (discontinuo, desde la
                  estación de salida) y lo que le queda (ámbar sólido, hasta el
                  destino). Se pide al abrir el popup y se quedan dibujadas al
                  cerrarlo: solo hay una ruta a la vez, así el mapa no se
                  llena. Se pintan SIEMPRE (también con la traza grabada
                  visible): así el punto de posición actual está siempre sobre
                  el cruce de las dos líneas. */}
              {trazoHecho.length >= 2 && (
                <leaflet.Polyline
                  key={`hecho-${ruta?.para}`}
                  positions={trazoHecho}
                  pathOptions={trazas.navegador}
                />
              )}
              {trazoFalta.length >= 2 && (
                <leaflet.Polyline
                  key={`falta-${ruta?.para}`}
                  positions={trazoFalta}
                  pathOptions={PATH_RUTA}
                />
              )}

              {/* Traza grabada en la BD (botón «Ver traza»), si la tiene:
                  encima de la ruta calculada, que es la aproximación. */}
              {trazaVisible &&
                traza &&
                visibles.some((v) => v.id === traza.vehiculo) &&
                segmentarPorHuecos(traza.puntos, HUECO_TRAZA_BD_MIN).map((segmento, i) =>
                  segmento.length > 1 ? (
                    <leaflet.Polyline
                      key={i}
                      positions={segmento.map((p) => [p.latitud, p.longitud] as [number, number])}
                      pathOptions={trazas.bd}
                    />
                  ) : null,
                )}

              {/* ── Puntos (por encima de las líneas) ── */}
              {visibles.map((tren) => (
                <leaflet.CircleMarker
                  key={tren.id}
                  center={[tren.latitud, tren.longitud]}
                  radius={RADIO_TREN}
                  pathOptions={PATH_TREN}
                  eventHandlers={{
                    // Al abrir el popup se precarga su traza y se dibuja SU
                    // recorrido. Cerrar el popup NO borra nada (las líneas se
                    // quedan para poder examinarlas con calma): se ocultan al
                    // elegir OTRO tren (cargarTraza/cargarRuta) o con el botón
                    // «Limpiar trazas».
                    popupopen: () => {
                      cargarTraza(tren.id, tren.tripId, false);
                      cargarRuta(tren);
                    },
                  }}
                >
                  <leaflet.Popup>
                    <PopupTren
                      tren={tren}
                      traza={traza}
                      cargandoTraza={cargandoTraza}
                      trazaVisible={trazaVisible}
                      onAlternar={alternarTraza}
                      ruta={ruta && ruta.para === tren.id ? ruta.datos.puntos : null}
                      cargandoRuta={cargandoRuta}
                    />
                  </leaflet.Popup>
                </leaflet.CircleMarker>
              ))}
              {entrada.nombre !== null && centroEstacion && (
                <leaflet.CircleMarker
                  center={centroEstacion}
                  radius={RADIO_ESTACION}
                  pathOptions={PATH_ESTACION}
                >
                  <leaflet.Popup>
                    {t('mapa.estacionSeleccionada', { nombre: entrada.nombre })}
                  </leaflet.Popup>
                </leaflet.CircleMarker>
              )}
            </leaflet.MapContainer>
          )}
        </CardContent>
      </Card>

      <p className="text-xs text-muted-foreground">{t('mapa.pie')}</p>
    </div>
  );
}
