import { describe, expect, it } from 'vitest';
import type { PosicionTrenResponse, PuntoTraza, RutaTripResponse } from '@mantirenfe/shared-types';
import { incorporarPuntos, puntosParaDibujar, restoDesdeRuta, trazaDesdeRuta } from './page';

function posicion(
  id: string,
  latitud: number,
  longitud: number,
  cuando = Date.now(),
): PosicionTrenResponse {
  return {
    id,
    numeroTren: `T-${id}`,
    latitud,
    longitud,
    velocidadKmh: 80,
    retrasoSeg: null,
    actualizadaEn: new Date(cuando).toISOString(),
  };
}

type Recorridos = Map<string, { puntos: PuntoTraza[]; visto: number; cambio: number }>;

/** Coordenadas [lat, lng] de un vehículo en el recorrido, o []. */
function latlngDe(recorridos: Recorridos, id: string): [number, number][] {
  return (recorridos.get(id)?.puntos ?? []).map((p) => [p.latitud, p.longitud]);
}

describe('incorporarPuntos (recorrido visto en el mapa)', () => {
  it('acumula un punto por tren y por refresco, con su fecha', () => {
    let recorridos = incorporarPuntos(new Map(), [posicion('A', 40.4, -3.7)]);
    recorridos = incorporarPuntos(recorridos, [posicion('A', 40.41, -3.71)]);

    expect(latlngDe(recorridos, 'A')).toEqual([
      [40.4, -3.7],
      [40.41, -3.71],
    ]);
    // Sin fecha no se podría cortar por huecos (rectas fantasma)
    expect(recorridos.get('A')?.puntos.every((p) => Number.isFinite(Date.parse(p.en)))).toBe(true);
  });

  it('no registra movimientos de milímetros (tren parado o ruido GPS)', () => {
    let recorridos = incorporarPuntos(new Map(), [posicion('A', 40.4, -3.7)]);
    // ~1 m de diferencia: por debajo del umbral de 0,0001º (~11 m)
    recorridos = incorporarPuntos(recorridos, [posicion('A', 40.400001, -3.700001)]);

    expect(latlngDe(recorridos, 'A')).toHaveLength(1);
  });

  it('recorta el recorrido a los últimos 120 puntos', () => {
    let recorridos = new Map();
    for (let i = 0; i < 200; i++) {
      recorridos = incorporarPuntos(recorridos, [posicion('A', 40 + i / 1000, -3.7)]);
    }
    expect(latlngDe(recorridos, 'A')).toHaveLength(120);
    // El primer punto guardado es el 81.º: se ha tirado lo más antiguo
    expect(latlngDe(recorridos, 'A')[0]?.[0]).toBeCloseTo(40.08, 3);
  });

  it('poda los vehículos que llevan más de 6 h sin verse', () => {
    const hace7h = Date.now() - 7 * 60 * 60_000;
    const viejo: Recorridos = new Map([
      [
        'A',
        {
          puntos: [
            { en: new Date(hace7h).toISOString(), latitud: 40.4, longitud: -3.7, retrasoSeg: null },
          ],
          visto: hace7h,
          cambio: hace7h,
        },
      ],
    ]);
    const recorridos = incorporarPuntos(viejo, [posicion('B', 41, -1)]);

    expect(recorridos.has('A')).toBe(false);
    expect(recorridos.has('B')).toBe(true);
  });

  it('el tope se queda con los que se están moviendo, no con los de la primera carga', () => {
    // 100 trenes parados superan el tope de 80: la primera carga se queda con
    // una lista arbitraria. Los que se mueven tienen que colarse igualmente.
    const parados = Array.from({ length: 100 }, (_, i) => posicion(`P${i}`, 40, -3));
    const base = Date.now() - 5 * 60_000;
    let recorridos = incorporarPuntos(new Map(), parados, base);
    for (let paso = 1; paso <= 3; paso++) {
      const movidos = Array.from({ length: 10 }, (_, i) =>
        posicion(`M${i}`, 40 + (paso * (i + 1)) / 100, -3),
      );
      // Cada refresco, 30 s después que el anterior (como en producción)
      recorridos = incorporarPuntos(recorridos, [...parados, ...movidos], base + paso * 30_000);
    }

    const claves = [...recorridos.keys()];
    expect(claves.length).toBeLessThanOrEqual(80);
    // Ninguno de los movidos echa a otro con más puntos (el orden manda)
    expect(claves.filter((clave) => clave.startsWith('M'))).toHaveLength(10);
    expect([...recorridos.values()].some((r) => r.puntos.length > 1)).toBe(true);
  });

  it('tira los puntos del vehículo que pasan de 6 h (no solo el vehículo)', () => {
    const hace7h = Date.now() - 7 * 60 * 60_000;
    const ahora = Date.now();
    const inicial: Recorridos = new Map([
      [
        'A',
        {
          puntos: [
            { en: new Date(hace7h).toISOString(), latitud: 40.1, longitud: -3.1, retrasoSeg: null },
            {
              en: new Date(ahora - 60_000).toISOString(),
              latitud: 40.4,
              longitud: -3.7,
              retrasoSeg: null,
            },
          ],
          visto: ahora,
          cambio: ahora,
        },
      ],
    ]);
    const recorridos = incorporarPuntos(inicial, [posicion('A', 40.41, -3.71)]);

    expect(latlngDe(recorridos, 'A')).toEqual([
      [40.4, -3.7],
      [40.41, -3.71],
    ]);
  });
});

/**
 * Recorrido por defecto del mapa: la traza de la BD casi no tiene puntos y el
 * recorrido visto en el navegador empieza cuando se carga la web, así que lo
 * que se dibuja (y lo que promete «Ver traza») es la ruta desde la estación
 * de salida hasta la posición actual del tren.
 */
describe('trazaDesdeRuta (recorrido desde la estación de salida)', () => {
  const ruta = [
    { latitud: 40.0, longitud: -3.0 },
    { latitud: 40.1, longitud: -3.0 },
    { latitud: 40.2, longitud: -3.0 },
  ];

  it('dibuja desde la estación de salida hasta la posición actual', () => {
    expect(trazaDesdeRuta(ruta, { latitud: 40.05, longitud: -3.0 })).toEqual([
      [40.0, -3.0],
      [40.05, -3.0],
    ]);
  });

  it('corta en el tramo en el que está: no se cuelga de una parada futura', () => {
    const traza = trazaDesdeRuta(ruta, { latitud: 40.15, longitud: -3.0 });

    expect(traza).toEqual([
      [40.0, -3.0],
      [40.1, -3.0],
      [40.15, -3.0],
    ]);
    // La parada de 40.2 está por delante del tren: no puede aparecer
    expect(traza.some(([lat]) => lat === 40.2)).toBe(false);
  });

  it('un tren al final del trayecto lleva todas las paradas', () => {
    const traza = trazaDesdeRuta(ruta, { latitud: 40.2, longitud: -3.0 });

    expect(traza).toEqual([
      [40.0, -3.0],
      [40.1, -3.0],
      [40.2, -3.0],
    ]);
  });

  it('si está muy lejos de su ruta no dibuja nada (no inventa rayos)', () => {
    // TripId caducado o tren moviéndose por otra vía: mejor dejar paso al
    // recorrido visto en el navegador que trazar una línea fantasma.
    expect(trazaDesdeRuta(ruta, { latitud: 43.5, longitud: -8.5 })).toEqual([]);
  });

  it('una desviación de curva de hasta 0,2° sigue anclando en el tren (AVE sin shapes)', () => {
    // Caso 03122: sin shapes el feed dibuja la recta entre paradas y el raíl
    // real se curva; a 0,1° de margen el punto del tren salía fuera de la
    // línea. Con 0,2° las dos mitades se siguen cortando en su posición.
    const traza = trazaDesdeRuta(ruta, { latitud: 40.15, longitud: -3.15 });

    expect(traza).toEqual([
      [40.0, -3.0],
      [40.1, -3.0],
      [40.15, -3.15],
    ]);
  });

  it('sin paradas suficientes no hay línea que dibujar', () => {
    expect(trazaDesdeRuta([], { latitud: 40.0, longitud: -3.0 })).toEqual([]);
    expect(
      trazaDesdeRuta([{ latitud: 40.0, longitud: -3.0 }], { latitud: 40.0, longitud: -3.0 }),
    ).toEqual([]);
  });
});

/**
 * La ruta del tren seleccionado se pinta en dos mitades que se encuentran en
 * el tren: lo recorrido (discontinuo) y lo que le queda (ámbar). Si las dos
 * se dibujaran completas se solapaban, que era la queja.
 */
describe('restoDesdeRuta (lo que le queda al tren)', () => {
  const ruta = [
    { latitud: 40.0, longitud: -3.0 },
    { latitud: 40.1, longitud: -3.0 },
    { latitud: 40.2, longitud: -3.0 },
  ];

  it('empieza en el tren y sigue hasta el destino, sin pisar lo recorrido', () => {
    expect(restoDesdeRuta(ruta, { latitud: 40.15, longitud: -3.0 })).toEqual([
      [40.15, -3.0],
      [40.2, -3.0],
    ]);
  });

  it('un tren al final del trayecto ya no le queda nada por delante', () => {
    // Termina donde está: los dos puntos coincidentes no pintan nada
    expect(restoDesdeRuta(ruta, { latitud: 40.2, longitud: -3.0 })).toEqual([
      [40.2, -3.0],
      [40.2, -3.0],
    ]);
  });

  it('si está fuera de su ruta enseña la ruta entera (no se queda sin línea)', () => {
    expect(restoDesdeRuta(ruta, { latitud: 43.5, longitud: -8.5 })).toEqual([
      [40.0, -3.0],
      [40.1, -3.0],
      [40.2, -3.0],
    ]);
  });
});

/**
 * El trayecto se dibuja con la geometría real de la vía cuando el feed la
 * trae (shapes): si no, con las paradas — que son rectas entre estaciones y
 * no siguen la curva del raíl.
 */
describe('puntosParaDibujar (geometría del trayecto)', () => {
  const paradas = [
    { latitud: 40.0, longitud: -3.0 },
    { latitud: 41.0, longitud: -4.0 },
  ];
  const forma = [
    { latitud: 40.1, longitud: -3.1 },
    { latitud: 40.5, longitud: -3.5 },
    { latitud: 41.0, longitud: -4.0 },
  ];

  it('prefiere la forma real de la vía si el feed la trae', () => {
    expect(puntosParaDibujar({ puntos: paradas, forma })).toEqual(forma);
  });

  it('sin forma (o con una sola parada) se dibuja con las paradas', () => {
    expect(puntosParaDibujar({ puntos: paradas })).toEqual(paradas);
    expect(puntosParaDibujar({ puntos: paradas, forma: [forma[0]!] })).toEqual(paradas);
  });
});
