import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TrenesService } from './trenes.service';

const { paradaFindManyMock, horarioFindManyMock, formaFindManyMock } = vi.hoisted(() => ({
  paradaFindManyMock: vi.fn(),
  horarioFindManyMock: vi.fn(),
  formaFindManyMock: vi.fn(),
}));

vi.mock('@mantirenfe/database', () => ({
  getPrisma: () => ({
    paradaHorario: { findMany: paradaFindManyMock },
    horarioTren: { findMany: horarioFindManyMock },
    forma: { findMany: formaFindManyMock },
  }),
  buscarEstaciones: vi.fn(),
}));

/**
 * `GET /trenes/ruta`: la ruta que recorre un tren, para poder dibujarla en el
 * mapa (la traza registrada es escasa y las posiciones en vivo solo cubren lo
 * visto mientras el mapa estaba abierto). Con número de tren + posición se
 * recuperan además las variantes del día y se elige la que pasa por el tren.
 */
describe('TrenesService.rutaTrip / rutaTrips', () => {
  beforeEach(() => {
    paradaFindManyMock.mockReset();
    horarioFindManyMock.mockReset();
    formaFindManyMock.mockReset();
    formaFindManyMock.mockResolvedValue([]);
  });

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

  it('con número de tren y posición, elige la variante que pasa por el tren', async () => {
    // El 18035 llega referenciado en el feed a la pierna corta Linares→Vilches
    // (que ya dejó atrás, a 180 km), mientras el vehículo va por la completa
    // Jaén→Madrid: sin este cruce el mapa no dibujaba nada («en mitad de la
    // nada»). Aquí ambas variantes pasan por el punto, así que gana la más
    // completa.
    horarioFindManyMock.mockResolvedValue([{ tripId: 'pierna' }, { tripId: 'completa' }]);
    paradaFindManyMock.mockImplementation((args: { where: { tripId: { in: string[] } } }) => {
      const filas: Array<Record<string, unknown>> = [];
      if (args.where.tripId.in.includes('completa')) {
        for (const [i, lat] of [40.0, 40.1, 40.2, 40.3].entries()) {
          filas.push({
            tripId: 'completa',
            llegadaMin: i,
            salidaMin: i,
            estacion: { nombre: `C${i}`, latitud: lat, longitud: -3 },
          });
        }
      }
      if (args.where.tripId.in.includes('pierna')) {
        filas.push(
          {
            tripId: 'pierna',
            llegadaMin: 0,
            salidaMin: 0,
            estacion: { nombre: 'P0', latitud: 40.0, longitud: -3 },
          },
          {
            tripId: 'pierna',
            llegadaMin: 10,
            salidaMin: 10,
            estacion: { nombre: 'P1', latitud: 40.05, longitud: -3 },
          },
        );
      }
      return Promise.resolve(filas);
    });

    const ruta = await new TrenesService().rutaTrip('pierna', {
      numeroTren: '18035',
      lat: 40.15,
      lng: -3,
    });

    expect(ruta.tripId).toBe('completa');
    expect(ruta.puntos).toHaveLength(4);
    expect(horarioFindManyMock).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ numeroTren: '18035' }),
      }),
    );
  });

  it('si ninguna variante pasa por el tren, devuelve la más cercana', async () => {
    horarioFindManyMock.mockResolvedValue([{ tripId: 'pedida' }, { tripId: 'cercana' }]);
    paradaFindManyMock.mockImplementation((args: { where: { tripId: { in: string[] } } }) => {
      const filas: Array<Record<string, unknown>> = [];
      const porTrip: Record<string, number[]> = { pedida: [41.0, 41.1], cercana: [40.5, 40.6] };
      for (const tripId of args.where.tripId.in) {
        for (const [i, lat] of (porTrip[tripId] ?? []).entries()) {
          filas.push({
            tripId,
            llegadaMin: i * 10,
            salidaMin: i * 10,
            estacion: { nombre: `${tripId}-${i}`, latitud: lat, longitud: -3 },
          });
        }
      }
      return Promise.resolve(filas);
    });

    // Ninguna pasa por (40.15, -3) (la más cercana está a 0,35°): se queda con
    // la menos lejos en vez de devolver un rayo desde el otro extremo.
    const ruta = await new TrenesService().rutaTrip('pedida', {
      numeroTren: '18035',
      lat: 40.15,
      lng: -3,
    });

    expect(ruta.tripId).toBe('cercana');
  });

  it('devuelve la geometría real de la vía cuando sus extremos encajan con la ruta', async () => {
    // El feed CER trae shapes.txt con shape_id vacío: el enlace se resuelve
    // por extremos. Aquí una forma (guardada «al revés» respecto a la ruta)
    // encaja con Origen→Destino y otra no se acerca ni de lejos.
    paradaFindManyMock.mockResolvedValue([
      {
        tripId: 'trip-1',
        llegadaMin: 0,
        salidaMin: 0,
        estacion: { nombre: 'Origen', latitud: 40.0, longitud: -3.0 },
      },
      {
        tripId: 'trip-1',
        llegadaMin: 60,
        salidaMin: 61,
        estacion: { nombre: 'Destino', latitud: 40.3, longitud: -3.3 },
      },
    ]);
    formaFindManyMock.mockResolvedValue([
      {
        puntos: [
          { lat: 41.5, lng: -1.0 },
          { lat: 41.6, lng: -1.1 },
        ],
      },
      {
        puntos: [
          { lat: 40.31, lng: -3.31 },
          { lat: 40.15, lng: -3.1 },
          { lat: 40.01, lng: -3.01 },
        ],
      },
    ]);

    const ruta = await new TrenesService().rutaTrip('trip-1');

    expect(ruta.forma).toEqual([
      { latitud: 40.01, longitud: -3.01 },
      { latitud: 40.15, longitud: -3.1 },
      { latitud: 40.31, longitud: -3.31 },
    ]);
    expect(formaFindManyMock).toHaveBeenCalled();
  });
});
