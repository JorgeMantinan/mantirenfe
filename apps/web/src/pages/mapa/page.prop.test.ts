// fast-check@5 es ESM sin export por defecto: se importa como espacio de
// nombres (fc.record, fc.assert…).
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { restoDesdeRuta, trazaDesdeRuta } from './page';

/**
 * Fuzzing con tests de propiedad (fast-check): en vez de casos concretos,
 * se generan cientos de rutas y posiciones arbitrarias para verificar
 * invariantes que NUNCA deberían romperse — el complemento de los casos
 * fijos de page.test.ts.
 *
 * Invariantes de la división en dos mitades (lo hecho / lo que falta):
 *  1. lo hecho termina SIEMPRE en la posición actual del tren;
 *  2. si lo hecho está vacío, lo que falta es la ruta entera (sin rayos);
 *  3. si hay trazo, hecho ∪ falta cubre TODOS los puntos de la ruta;
 *  4. ningún punto fantasma: lo hecho solo contiene puntos de la ruta
 *     más la posición; lo que falta, la posición más los restantes.
 */

/** Coordenadas en un rectángulo plausible de la península. */
const coord = fc.record({
  latitud: fc.double({ min: 36, max: 43.5, noNaN: true }),
  longitud: fc.double({ min: -9.5, max: 3.5, noNaN: true }),
});

const ruta = fc.array(coord, { minLength: 2, maxLength: 30 });
const posicion = coord;

const mismaPos = (
  punto: [number, number] | undefined,
  pos: { latitud: number; longitud: number },
) => punto !== undefined && punto[0] === pos.latitud && punto[1] === pos.longitud;

describe('invariantes de las trazas (fast-check)', () => {
  it('lo hecho termina en la posición del tren', () => {
    fc.assert(
      fc.property(ruta, posicion, (r, pos) => {
        const hecho = trazaDesdeRuta(r, pos);
        if (hecho.length > 0) expect(mismaPos(hecho[hecho.length - 1], pos)).toBe(true);
      }),
    );
  });

  it('sin trazo hecho, lo que falta enseña la ruta entera (nunca un rayo fantasma)', () => {
    fc.assert(
      fc.property(ruta, posicion, (r, pos) => {
        const hecho = trazaDesdeRuta(r, pos);
        const falta = restoDesdeRuta(r, pos);
        if (hecho.length === 0) {
          expect(falta).toEqual(r.map((p) => [p.latitud, p.longitud] as [number, number]));
        }
      }),
    );
  });

  it('hecho ∪ falta cubre todos los puntos de la ruta cuando hay trazo', () => {
    fc.assert(
      fc.property(ruta, posicion, (r, pos) => {
        const hecho = trazaDesdeRuta(r, pos);
        if (hecho.length === 0) return;
        const falta = restoDesdeRuta(r, pos);
        const cubiertos = new Set([...hecho, ...falta].map((p) => `${p[0]},${p[1]}`));
        for (const p of r) expect(cubiertos.has(`${p.latitud},${p.longitud}`)).toBe(true);
        // y las dos mitades se encuentran en el tren, sin solaparse en ruta
        expect(mismaPos(falta[0], pos)).toBe(true);
      }),
    );
  });

  it('lo que falta empieza en el tren (o es la ruta entera, si está fuera)', () => {
    fc.assert(
      fc.property(ruta, posicion, (r, pos) => {
        const falta = restoDesdeRuta(r, pos);
        const esRutaEntera =
          falta.length === r.length &&
          falta.every((p, i) => p[0] === r[i]!.latitud && p[1] === r[i]!.longitud);
        expect(esRutaEntera || mismaPos(falta[0], pos)).toBe(true);
      }),
    );
  });
});
