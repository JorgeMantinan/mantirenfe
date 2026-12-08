import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TrenesService } from './trenes.service';

const { paradaFindManyMock } = vi.hoisted(() => ({ paradaFindManyMock: vi.fn() }));

vi.mock('@mantirenfe/database', () => ({
  getPrisma: () => ({ paradaHorario: { findMany: paradaFindManyMock } }),
  buscarEstaciones: vi.fn(),
}));

/**
 * `GET /trenes/ruta` y `GET /trenes/rutas`: la ruta que recorre un tren, para
 * poder dibujarla en el mapa (la traza registrada es escasa y las posiciones en
 * vivo solo cubren lo visto mientras el mapa estaba abierto). La versión en
 * lote es la que usa el mapa para todos los trenes visibles de una vez.
 */
describe('TrenesService.rutaTrip / rutaTrips', () => {
  beforeEach(() => paradaFindManyMock.mockReset());

  it('devuelve las paradas ordenadas con sus coordenadas', async () => {
    paradaFindManyMock.mockResolvedValue([
      {
        tripId: 'trip-1',
        llegadaMin: 10,
        salidaMin: null,
        estacion: { nombre: 'Vigo-Guixar', latitud: 42.23, longitud: -8.71 },
      },
      {
        tripId: 'trip-1',
        llegadaMin: 60,
        salidaMin: 61,
        estacion: { nombre: 'Madrid-Atocha', latitud: 40.4, longitud: -3.69 },
      },
    ]);

    const ruta = await new TrenesService().rutaTrip('trip-1');

    expect(ruta.tripId).toBe('trip-1');
    expect(ruta.puntos.map((p) => p.nombre)).toEqual(['Vigo-Guixar', 'Madrid-Atocha']);
    expect(ruta.puntos[1]).toEqual({
      nombre: 'Madrid-Atocha',
      latitud: 40.4,
      longitud: -3.69,
      llegadaMin: 60,
      salidaMin: 61,
    });
    // La PK [tripId, orden] es la que sirve esta consulta
    expect(paradaFindManyMock).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tripId: { in: ['trip-1'] } },
        orderBy: [{ tripId: 'asc' }, { orden: 'asc' }],
      }),
    );
  });

  it('omite las estaciones sin coordenadas (la línea no se podría dibujar)', async () => {
    paradaFindManyMock.mockResolvedValue([
      {
        tripId: 'trip-2',
        llegadaMin: null,
        salidaMin: null,
        estacion: { nombre: 'X', latitud: null, longitud: null },
      },
      {
        tripId: 'trip-2',
        llegadaMin: 5,
        salidaMin: 6,
        estacion: { nombre: 'Y', latitud: 40.1, longitud: -3.2 },
      },
    ]);

    const ruta = await new TrenesService().rutaTrip('trip-2');

    expect(ruta.puntos).toHaveLength(1);
    expect(ruta.puntos[0]?.nombre).toBe('Y');
  });

  it('agrupa por tripId en una sola consulta los ids pedidos', async () => {
    paradaFindManyMock.mockResolvedValue([
      {
        tripId: 'a',
        llegadaMin: 1,
        salidaMin: 2,
        estacion: { nombre: 'A1', latitud: 40.1, longitud: -3.1 },
      },
      {
        tripId: 'a',
        llegadaMin: 3,
        salidaMin: 4,
        estacion: { nombre: 'A2', latitud: 40.2, longitud: -3.2 },
      },
      {
        tripId: 'b',
        llegadaMin: 5,
        salidaMin: 6,
        estacion: { nombre: 'B1', latitud: 41.1, longitud: -1.1 },
      },
    ]);

    const rutas = await new TrenesService().rutaTrips(['a', 'b']);

    expect(rutas.map((r) => r.tripId)).toEqual(['a', 'b']);
    expect(rutas[0]?.puntos.map((p) => p.nombre)).toEqual(['A1', 'A2']);
    expect(rutas[1]?.puntos.map((p) => p.nombre)).toEqual(['B1']);
    expect(paradaFindManyMock).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tripId: { in: ['a', 'b'] } },
        take: 200,
      }),
    );
  });

  it('devuelve una entrada vacía por cada trip pedido aunque no tenga paradas', async () => {
    // El cliente la cachea como «sin ruta» y no vuelve a pedirla: hace falta
    // distinguirla de un fallo de red (que sí se debe reintentar).
    paradaFindManyMock.mockResolvedValue([]);

    const rutas = await new TrenesService().rutaTrips(['con-ruta', 'sin-ruta']);

    expect(rutas).toEqual([
      { tripId: 'con-ruta', puntos: [] },
      { tripId: 'sin-ruta', puntos: [] },
    ]);
  });
});
