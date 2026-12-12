import { useEffect, useLayoutEffect } from 'react';
import 'leaflet/dist/leaflet.css';
import { useMap } from 'react-leaflet';
import type { PosicionTrenResponse } from '@mantirenfe/shared-types';

/**
 * Módulo «caro» del mapa: leaflet + react-leaflet solo se descargan cuando
 * el usuario entra en /mapa (import dinámico en la página), así el bundle
 * raíz no se lleva los ~150 kB de leaflet.
 */
export { CircleMarker, MapContainer, Polyline, Popup, TileLayer, useMap } from 'react-leaflet';

/**
 * Panel propio para las líneas (ruta, recorrido, traza): por debajo del
 * panel de puntos (`overlayPane`, zIndex 400). Leaflet pinta en orden de
 * inserción DENTRO de cada panel, y la ruta de un tren se añade al abrir su
 * popup —después de los ~450 puntos—, con lo que sin panel propio las líneas
 * taparían los trenes. Un Path que declara su propio panel recibe un
 * renderizador SVG automático en él (`Map._getPaneRenderer`).
 */
export function PanelLineas({ nombre }: { nombre: string }) {
  const map = useMap();
  useLayoutEffect(() => {
    if (map.getPane(nombre)) return;
    map.createPane(nombre).style.zIndex = '350';
  }, [map, nombre]);
  return null;
}

/**
 * Re-mide el mapa cuando la tarjeta entra o sale de pantalla completa:
 * Leaflet proyecta con el tamaño que tenía al montar y sin este invalidateSize
 * se queda dibujado en una esquina. Se espera150 ms a que el navegador haya
 * terminado de redimensionar.
 */
export function ReajustePantalla() {
  const map = useMap();
  useEffect(() => {
    let temporizador: ReturnType<typeof setTimeout> | undefined;
    const reajustar = () => {
      clearTimeout(temporizador);
      temporizador = setTimeout(() => map.invalidateSize(), 150);
    };
    document.addEventListener('fullscreenchange', reajustar);
    return () => {
      document.removeEventListener('fullscreenchange', reajustar);
      clearTimeout(temporizador);
    };
  }, [map]);
  return null;
}

/** Vuelve a medir el mapa cuando llegan posiciones (puede estar oculto al montar). */
export function Actualizador({ posiciones }: { posiciones: PosicionTrenResponse[] }) {
  const map = useMap();
  useEffect(() => {
    if (posiciones.length > 0) {
      map.invalidateSize();
    }
  }, [map, posiciones.length]);
  return null;
}

/**
 * Centra el mapa en la estación que llega por URL. Se monta con `center` ya
 * resuelto (coords de la URL o las devueltas por /estaciones), así que hace
 * un único `setView` sin pisar el refresco periódico de posiciones.
 */
export function Centrador({ center, zoom }: { center: [number, number]; zoom: number }) {
  const map = useMap();
  useEffect(() => {
    map.setView(center, zoom);
  }, [map, center, zoom]);
  return null;
}
