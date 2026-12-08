import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useTheme } from 'next-themes';
import { CircleDot, RefreshCw, Search } from 'lucide-react';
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
  type RutasResponse,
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
 * Color de las trazas (la de la BD y la del navegador comparten tono para que
 * se lean como «el camino del tren»). El negro sobre el gris plano del mapa y
 * junto a los puntos morados se perdía: verde azulado oscuro en tema claro y
 * off-white #F5F5F4 (nunca blanco puro, que se funde con el gris) en oscuro.
 */
const TRAZA_TEMA = { claro: '#0f766e', oscuro: '#f5f5f4' } as const;

/**
 * Ruta del tren (paradas del GTFS estático, `GET /trenes/ruta`): ámbar sólido
 * para distinguirla de las trazas (verde azulado / off-white) y de los puntos
 * morados. Se dibuja solo cuando el usuario lo pide desde el popup.
 */
const PATH_RUTA: PathOptions = {
  color: '#f59e0b',
  weight: 4,
  opacity: 0.75,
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
 * Margen (en grados ≈ 11 km) para dar por buena la posición de un tren como
 * «en su ruta»: cubre lo que la vía se aparta de las rectas entre estaciones
 * (curvas, cambios de vía) sin llegar a dibujar un rayo hacia otro sitio.
 */
const UMBRAL_TRAZA_RUTA_GRADOS = 0.1;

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
 *   vía) se devuelve []: mejor nada que un rayo fantasma; el recorrido visto
 *   en el navegador sigue siendo el respaldo.
 */
export function trazaDesdeRuta(
  ruta: ReadonlyArray<Pick<PuntoRuta, 'latitud' | 'longitud'>>,
  posicion: { latitud: number; longitud: number },
): [number, number][] {
  if (ruta.length < 2) return [];
  let mejorTramo = 0;
  let mejorDistancia2 = Infinity;
  for (let i = 0; i < ruta.length - 1; i++) {
    const a = ruta[i];
    const b = ruta[i + 1];
    if (!a || !b) continue;
    const d2 = distancia2AlSegmento(posicion, a, b);
    if (d2 < mejorDistancia2) {
      mejorDistancia2 = d2;
      mejorTramo = i;
    }
  }
  if (Math.sqrt(mejorDistancia2) > UMBRAL_TRAZA_RUTA_GRADOS) return [];
  return [
    ...ruta.slice(0, mejorTramo + 1).map((p) => [p.latitud, p.longitud] as [number, number]),
    [posicion.latitud, posicion.longitud],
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
  cargandoRuta: boolean;
  rutaVisible: boolean;
  onAlternarRuta: (tripId?: string | null) => void;
  /** ¿Está activo el recorrido por defecto (el switch de arriba)? */
  recorridoActivo: boolean;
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
  rutaVisible,
  onAlternarRuta,
  recorridoActivo,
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
  const rutaVisibleAhora = rutaEste !== null && rutaVisible;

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
        {cargandoTraza && trazaEste === null ? (
          <Button variant="outline" size="sm" disabled>
            {t('mapa.cargando')}
          </Button>
        ) : trazaDisponible ? (
          <Button variant="outline" size="sm" onClick={() => onAlternar(tren.id, tren.tripId)}>
            {visible ? t('mapa.ocultarTraza') : t('mapa.verTraza')}
          </Button>
        ) : rutaDisponible && recorridoActivo ? (
          // Sin puntos en la BD se dibuja el recorrido previsto (ruta desde la
          // estación de salida hasta aquí), que es lo que se busca al pulsar
          // «Ver traza»: se avisa de que es así y no de que «no hay traza».
          <span className="text-xs text-muted-foreground">{t('mapa.trazaSinGrabar')}</span>
        ) : rutaDisponible ? (
          <span className="text-xs text-muted-foreground">{t('mapa.sinTrazaGrabada')}</span>
        ) : (
          <span className="text-xs text-muted-foreground">{t('mapa.trazaNoDisponible')}</span>
        )}
        {tren.tripId &&
          (rutaEste === null ? (
            cargandoRuta ? (
              <Button variant="outline" size="sm" disabled>
                {t('mapa.cargando')}
              </Button>
            ) : (
              <Button variant="outline" size="sm" onClick={() => onAlternarRuta(tren.tripId)}>
                {t('mapa.verRuta')}
              </Button>
            )
          ) : rutaDisponible ? (
            <Button variant="outline" size="sm" onClick={() => onAlternarRuta(tren.tripId)}>
              {rutaVisibleAhora ? t('mapa.ocultarRuta') : t('mapa.verRuta')}
            </Button>
          ) : (
            <span className="text-xs text-muted-foreground">{t('mapa.rutaNoDisponible')}</span>
          ))}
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

  // Recorrido visto en el navegador (no en la BD): ver `incorporarPuntos`
  const [recorridos, setRecorridos] = useState<Recorridos>(leerRecorridos);
  const [mostrarRecorrido, setMostrarRecorrido] = useState(true);
  useEffect(() => {
    guardarRecorridos(recorridos);
  }, [recorridos]);

  // Tiles según el tema (CARTO Positron / Dark Matter). VITE_TILES_URL manda
  // si está definida, como hasta ahora.
  const { resolvedTheme } = useTheme();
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
      bd: { color, weight: 3, opacity: 0.9, dashArray: '6 8' } as PathOptions,
      navegador: { color, weight: 3, opacity: 0.85, dashArray: '6 8' } as PathOptions,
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

  // Rutas del GTFS estático (paradas con coordenadas), cacheadas por tripId.
  // Se piden en lote para todos los trenes visibles (efecto más abajo) y, si
  // faltan, al abrir el popup: son la base del recorrido por defecto (la
  // línea desde la estación de salida hasta el tren) y del botón «Ver ruta».
  const [rutas, setRutas] = useState<Map<string, PuntoRuta[]>>(() => new Map());
  const [cargandoRuta, setCargandoRuta] = useState(false);
  /** tripId cuya ruta COMPLETA está dibujada (botón «Ver ruta»). */
  const [rutaVisible, setRutaVisible] = useState<string | null>(null);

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

  const cargarRuta = useCallback(
    (tripId: string | null | undefined, mostrar: boolean) => {
      if (!tripId) return;
      if (rutas.has(tripId)) {
        if (mostrar) setRutaVisible(tripId);
        return;
      }
      if (peticionRuta.current?.tripId === tripId) return; // ya está en vuelo
      peticionRuta.current?.control.abort();
      const control = new AbortController();
      peticionRuta.current = { tripId, control };
      setCargandoRuta(true);
      api<RutaTripResponse>(`/trenes/ruta?tripId=${encodeURIComponent(tripId)}`, {
        signal: control.signal,
      })
        .then((datos) => {
          if (peticionRuta.current?.control !== control) return;
          setRutas((prev) => new Map(prev).set(tripId, datos.puntos));
          if (mostrar) setRutaVisible(tripId);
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
    [rutas],
  );

  const alternarRuta = useCallback(
    (tripId?: string | null) => {
      if (!tripId) return;
      if (rutaVisible === tripId) {
        setRutaVisible(null);
        return;
      }
      cargarRuta(tripId, true);
    },
    [cargarRuta, rutaVisible],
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

  // Recorrido por defecto: se piden las rutas de TODOS los trenes visibles en
  // lotes (una petición por lote, no una por tren: son ~455 en el feed). Solo
  // se pide lo que falta; lo que la BD responda sin puntos queda cacheado como
  // «sin ruta» y lo que falle vuelve al pool para reintentarlo en el refresco.
  const rutasEnVuelo = useRef<Set<string>>(new Set());
  const rutasSinRuta = useRef<Set<string>>(new Set());
  const tripIdsVisibles = useMemo(() => {
    const ids = new Set<string>();
    for (const tren of visibles) if (tren.tripId) ids.add(tren.tripId);
    return [...ids];
  }, [visibles]);

  useEffect(() => {
    const faltan = tripIdsVisibles.filter(
      (id) => !rutas.has(id) && !rutasEnVuelo.current.has(id) && !rutasSinRuta.current.has(id),
    );
    if (faltan.length === 0) return;
    // Troceado por cantidad Y por longitud: con ids largos la URL no debe
    // pasar del tope de cabeceras de Node (~16 KB).
    const lotes: string[][] = [];
    let lote: string[] = [];
    let longitud = 0;
    for (const id of faltan) {
      if (lote.length >= 100 || longitud + id.length + 1 > 3000) {
        lotes.push(lote);
        lote = [];
        longitud = 0;
      }
      lote.push(id);
      longitud += id.length + 1;
    }
    if (lote.length > 0) lotes.push(lote);

    for (const ids of lotes) {
      for (const id of ids) rutasEnVuelo.current.add(id);
      api<RutasResponse>(`/trenes/rutas?tripIds=${encodeURIComponent(ids.join(','))}`)
        .then((datos) => {
          const devueltos = new Set(datos.rutas.map((r) => r.tripId));
          setRutas((prev) => {
            const siguiente = new Map(prev);
            for (const ruta of datos.rutas) siguiente.set(ruta.tripId, ruta.puntos);
            return siguiente;
          });
          // Los que no vuelven (trip sin paradas en la BD) no se vuelven a
          // pedir en esta sesión; un fallo de red, en cambio, sí se reintenta
          // (más abajo los devolvemos al pool).
          for (const id of ids) {
            rutasEnVuelo.current.delete(id);
            if (!devueltos.has(id)) rutasSinRuta.current.add(id);
          }
        })
        .catch(() => {
          for (const id of ids) rutasEnVuelo.current.delete(id);
        });
    }
  }, [tripIdsVisibles, rutas]);

  // Ruta completa pedida desde el popup («Ver ruta»), si sigue en el mapa.
  const rutaCompleta = rutaVisible !== null ? (rutas.get(rutaVisible) ?? null) : null;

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

      <Card className="overflow-hidden">
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-lg">
            <CircleDot className="h-4 w-4 text-primary" aria-hidden="true" /> {t('mapa.redTitulo')}
          </CardTitle>
          <CardDescription>{t('mapa.redDatos')}</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {cargando && trenes === null ? (
            <Skeleton className={`${ALTURA_MAPA} w-full rounded-none`} />
          ) : leaflet === null ? (
            // Mientras baja el chunk de leaflet
            <Skeleton className={`${ALTURA_MAPA} w-full rounded-none`} />
          ) : (
            <leaflet.MapContainer
              center={CENTRO_ESPANIA}
              zoom={6}
              className={embebido ? 'h-[calc(100vh-15rem)] min-h-[320px] w-full' : ALTURA_MAPA}
              scrollWheelZoom
            >
              <leaflet.TileLayer attribution={tiles.attribution} url={tiles.url} />
              <leaflet.Actualizador posiciones={trenes ?? []} />
              {centroEstacion && <leaflet.Centrador center={centroEstacion} zoom={ZOOM_ESTACION} />}
              {visibles.map((tren) => (
                <leaflet.CircleMarker
                  key={tren.id}
                  center={[tren.latitud, tren.longitud]}
                  radius={RADIO_TREN}
                  pathOptions={PATH_TREN}
                  eventHandlers={{
                    // Al abrir el popup se precargan su traza y su ruta
                    popupopen: () => {
                      cargarTraza(tren.id, tren.tripId, false);
                      cargarRuta(tren.tripId, false);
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
                      ruta={tren.tripId ? (rutas.get(tren.tripId) ?? null) : null}
                      cargandoRuta={cargandoRuta}
                      rutaVisible={rutaVisible === tren.tripId}
                      onAlternarRuta={alternarRuta}
                      recorridoActivo={mostrarRecorrido}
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
              {/* Ruta completa del tren (GTFS estático): solo si el usuario la
                  pide desde el popup. Va debajo del recorrido para que la
                  línea discontinua del trayecto hecho se lea por encima. */}
              {rutaCompleta &&
                rutaCompleta.length > 1 &&
                visibles.some((v) => v.tripId === rutaVisible) && (
                  <leaflet.Polyline
                    positions={rutaCompleta.map((p) => [p.latitud, p.longitud] as [number, number])}
                    pathOptions={PATH_RUTA}
                  />
                )}
              {/* Recorrido hecho por cada tren: de la estación de salida hasta
                  su posición actual (línea discontinua), que es lo que se
                  espera de «Ver traza». Sin ruta en la BD se usa el visto en
                  el navegador mientras el mapa ha estado abierto (se acumula
                  con cada refresco y sobrevive a recargas de la pestaña). */}
              {mostrarRecorrido &&
                visibles.map((tren) => {
                  const rutaTren = tren.tripId ? (rutas.get(tren.tripId) ?? null) : null;
                  const calculado = rutaTren ? trazaDesdeRuta(rutaTren, tren) : [];
                  if (calculado.length >= 2) {
                    return (
                      <leaflet.Polyline
                        key={`recorrido-${tren.id}`}
                        positions={calculado}
                        pathOptions={trazas.navegador}
                      />
                    );
                  }
                  const puntos = recorridos.get(tren.id)?.puntos;
                  if (!puntos) return null;
                  // Cortado por huecos: si el tren estuvo fuera del feed más
                  // de HUECO_RECORRIDO_MIN, no se engancha con una recta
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
            </leaflet.MapContainer>
          )}
        </CardContent>
      </Card>

      <p className="text-xs text-muted-foreground">{t('mapa.pie')}</p>
    </div>
  );
}
