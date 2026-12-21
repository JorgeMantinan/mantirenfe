import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import AdmZip from 'adm-zip';
import type { Logger } from 'pino';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cabecerasGtfs,
  fuentesGtfs,
  repararTripIdsDesactualizados,
  sincronizarEstaciones,
  sincronizarHorarios,
  type BaseReparacionTripIds,
} from './sync-gtfs';

interface EstacionGuardada {
  id: string;
  codigo: string;
  nombre: string;
  latitud: number | null;
  longitud: number | null;
}

interface ParadaGuardada {
  tripId: string;
  orden: number;
  estacionId: string;
  llegadaMin: number | null;
  salidaMin: number | null;
}

interface HorarioGuardado {
  id: string;
  numeroTren: string;
  fecha: Date;
  salida: Date;
  operador: string | null;
  tripId?: string | null;
  origenEstacionId: string;
  destinoEstacionId: string;
}

/** Clave única de HorarioTren: [numeroTren, fecha, origenEstacionId, salida]. */
function claveHorario(f: {
  numeroTren: string;
  fecha: Date;
  origenEstacionId: string;
  salida: Date;
}): string {
  return `${f.numeroTren}|${f.fecha.toISOString()}|${f.origenEstacionId}|${f.salida.toISOString()}`;
}

const { prismaMock, store } = vi.hoisted(() => {
  const store = {
    estaciones: new Map<string, EstacionGuardada>(),
    horarios: [] as HorarioGuardado[],
    paradas: [] as ParadaGuardada[],
    /** Lotes de códigos actualizados con `estacion.updateMany`. */
    estacionesUpdateMany: [] as string[][],
    estacionesCreateMany: [] as string[],
    /** Llamadas a findMany del mecanismo de reparación de tripIds. */
    consultasReparacion: [] as number[],
    /** Updates aplicados por `repararTripIdsDesactualizados`. */
    reparaciones: [] as Array<{ id: string; tripId: string }>,
    /** tripIds enviados a `paradaHorario.createMany`, lote a lote. */
    paradasCreateMany: [] as string[][],
    /** tripIds de cada `paradaHorario.deleteMany` (limpieza obsoletas/huérfanas). */
    paradasBorradas: [] as string[][],
    /** Formas (shapes.txt) guardadas: id → hash + puntos. */
    formas: new Map<string, { hash: string; puntos: unknown }>(),
    /** Ids de cada `forma.upsert` (para comprobar que no se reescribe lo igual). */
    formasUpserts: [] as string[],
  };

  const prismaMock = {
    estacion: {
      createMany: async (args: { data: EstacionGuardada[] }) => {
        let count = 0;
        for (const fila of args.data) {
          store.estacionesCreateMany.push(fila.codigo);
          if (store.estaciones.has(fila.codigo)) continue;
          store.estaciones.set(fila.codigo, fila);
          count++;
        }
        return { count };
      },
      updateMany: async (args: {
        where: { codigo: { in: string[] } };
        data: Partial<EstacionGuardada>;
      }) => {
        store.estacionesUpdateMany.push(args.where.codigo.in);
        let count = 0;
        for (const codigo of args.where.codigo.in) {
          const existente = store.estaciones.get(codigo);
          if (!existente) continue;
          Object.assign(existente, args.data);
          count++;
        }
        return { count };
      },
      findMany: async () => [...store.estaciones.values()],
    },
    horarioTren: {
      // Emula `skipDuplicates` sobre la unique [numeroTren, fecha, origen, salida]
      createMany: async (args: {
        data: Array<{
          numeroTren: string;
          fecha: Date;
          salida: Date;
          operador: string | null;
          tripId: string;
          origenEstacionId: string;
          destinoEstacionId: string;
        }>;
      }) => {
        let count = 0;
        for (const fila of args.data) {
          const clave = claveHorario(fila);
          if (store.horarios.some((h) => claveHorario(h) === clave)) continue;
          store.horarios.push({ ...fila, id: `h${store.horarios.length + 1}` });
          count++;
        }
        return { count };
      },
      findMany: async (args: {
        where: {
          AND: [
            {
              OR: Array<{
                AND: {
                  numeroTren: string;
                  fecha: Date;
                  origenEstacionId: string;
                  salida: Date;
                };
              }>;
            },
            { OR: Array<{ tripId: null } | { tripId: { notIn: string[] } }> },
          ];
        };
      }) => {
        store.consultasReparacion.push(args.where.AND[0].OR.length);
        const [porClave, porTripId] = args.where.AND;
        const claves = new Set(porClave.OR.map((r) => claveHorario(r.AND)));
        const admiteNull = porTripId.OR.some((r) => r.tripId === null);
        const fuera = porTripId.OR.flatMap((r) => (r.tripId === null ? [] : r.tripId.notIn));
        return store.horarios
          .filter(
            (h) =>
              claves.has(claveHorario(h)) &&
              (h.tripId == null ? admiteNull : !fuera.includes(h.tripId)),
          )
          .map((h) => ({
            id: h.id,
            numeroTren: h.numeroTren,
            fecha: h.fecha,
            origenEstacionId: h.origenEstacionId,
            salida: h.salida,
            tripId: h.tripId ?? null,
          }));
      },
      updateMany: async (args: { where: { id: { in: string[] } }; data: { tripId: string } }) => {
        let count = 0;
        for (const id of args.where.id.in) {
          const fila = store.horarios.find((h) => h.id === id);
          if (!fila) continue;
          fila.tripId = args.data.tripId;
          store.reparaciones.push({ id, tripId: args.data.tripId });
          count++;
        }
        return { count };
      },
      count: async () => 0,
      deleteMany: async () => ({ count: 0 }),
    },
    paradaHorario: {
      createMany: async (args: { data: ParadaGuardada[] }) => {
        let count = 0;
        store.paradasCreateMany.push([...new Set(args.data.map((f) => f.tripId))]);
        for (const fila of args.data) {
          const clave = `${fila.tripId}|${fila.orden}`;
          if (store.paradas.some((p) => `${p.tripId}|${p.orden}` === clave)) continue;
          store.paradas.push(fila);
          count++;
        }
        return { count };
      },
      findMany: async (args?: { distinct?: string[] }) => {
        if (!args?.distinct?.includes('tripId')) return store.paradas;
        const vistos = new Set<string>();
        const distintos: Array<{ tripId: string }> = [];
        for (const parada of store.paradas) {
          if (vistos.has(parada.tripId)) continue;
          vistos.add(parada.tripId);
          distintos.push({ tripId: parada.tripId });
        }
        return distintos;
      },
      deleteMany: async (args: { where: { tripId: { in: string[] } } }) => {
        store.paradasBorradas.push([...args.where.tripId.in]);
        const antes = store.paradas.length;
        store.paradas = store.paradas.filter((p) => !args.where.tripId.in.includes(p.tripId));
        return { count: antes - store.paradas.length };
      },
      // Cuántas paradas tiene ya cada viaje: el sync lo usa para no reenviar
      // viajes completos (contarParadasExistentes).
      groupBy: async (args: { where: { tripId: { in: string[] } }; _count: { _all: boolean } }) => {
        const cuentas = new Map<string, number>();
        for (const p of store.paradas) {
          if (args.where.tripId.in.includes(p.tripId)) {
            cuentas.set(p.tripId, (cuentas.get(p.tripId) ?? 0) + 1);
          }
        }
        return [...cuentas].map(([tripId, n]) => ({ tripId, _count: { _all: n } }));
      },
    },
    forma: {
      findMany: async () => [...store.formas].map(([id, f]) => ({ id, hash: f.hash })),
      upsert: async (args: {
        where: { id: string };
        update: { hash: string; puntos: unknown };
        create: { id: string; hash: string; puntos: unknown };
      }) => {
        store.formasUpserts.push(args.where.id);
        store.formas.set(args.where.id, {
          hash: args.create.hash,
          puntos: args.create.puntos,
        });
        return store.formas.get(args.where.id);
      },
      deleteMany: async (args: { where: { id: { in: string[] } } }) => {
        for (const id of args.where.id.in) store.formas.delete(id);
        return { count: args.where.id.in.length };
      },
    },
    // Solo lo usa la limpieza de ParadaHorario (obsoletas + huérfanas)
    $queryRawUnsafe: async (sql: string) => {
      if (!/SELECT DISTINCT "tripId" FROM "HorarioTren"/.test(sql)) {
        throw new Error(`SQL inesperada en el doble de Prisma: ${sql}`);
      }
      return [
        ...new Set(
          store.horarios
            .map((h) => h.tripId)
            .filter((tripId): tripId is string => typeof tripId === 'string'),
        ),
      ].map((tripId) => ({ tripId }));
    },
  };

  return { prismaMock, store };
});

vi.mock('@mantirenfe/database', () => ({ getPrisma: () => prismaMock }));

const logger = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  debug: () => undefined,
} as unknown as Logger;

const ENVS = ['GTFS_ZIP_URLS', 'GTFS_ZIP_URLS_OUIGO', 'NAP_API_KEY'] as const;
const envOriginal: Record<string, string | undefined> = {};

const CALENDAR =
  'service_id,start_date,end_date,monday,tuesday,wednesday,thursday,friday,saturday,sunday\n' +
  'S1,20200101,20991231,1,1,1,1,1,1,1\n';

function zipGtfs(archivos: Record<string, string>): Buffer {
  const zip = new AdmZip();
  for (const [nombre, contenido] of Object.entries(archivos)) {
    zip.addFile(nombre, Buffer.from(contenido, 'utf8'));
  }
  return zip.toBuffer();
}

// Feed "Renfe": route_long_name vacío → el operador sale de route_short_name.
const ZIP_PRINCIPAL = zipGtfs({
  'agency.txt':
    'agency_id,agency_name,agency_url,agency_timezone\n1,Renfe,https://renfe.com,Europe/Madrid\n',
  'stops.txt':
    'stop_id,stop_name,stop_lat,stop_lon\n' +
    '17000,Madrid-Chamartín-Clara Campoamor,40.47,-3.68\n' +
    '28000,Barcelona-Sants,41.38,2.14\n',
  'routes.txt': 'route_id,agency_id,route_short_name,route_long_name,route_type\nR1,1,AVE,,2\n',
  'calendar.txt': CALENDAR,
  'trips.txt': 'route_id,service_id,trip_id,trip_short_name\nR1,S1,T1-2026-09-29,01234\n',
  'stop_times.txt':
    'trip_id,arrival_time,departure_time,stop_id,stop_sequence\n' +
    'T1-2026-09-29,08:00:00,08:00:00,17000,1\n' +
    'T1-2026-09-29,10:30:00,10:30:00,28000,2\n',
});

// Feed "OUIGO": route_long_name es la ruta, no el operador → se fuerza OUIGO.
const ZIP_OUIGO = zipGtfs({
  'agency.txt':
    'agency_id,agency_name,agency_url,agency_timezone\n1,OUIGO Espana,https://www.ouigo.com,Europe/Madrid\n',
  'stops.txt':
    'stop_id,stop_name,stop_lat,stop_lon\n' +
    '17000,MADRID CHAMARTIN,40.47,-3.68\n' +
    '66000,LYON PART DIEU,45.76,4.86\n',
  'routes.txt':
    'route_id,agency_id,route_short_name,route_long_name,route_type\n' +
    'R9,1,TGV,MADRID-CHAMARTIN -- LYON PART-DIEU,2\n',
  'calendar.txt': CALENDAR,
  'trips.txt': 'route_id,service_id,trip_id,trip_short_name\nR9,S1,OT1,09876\n',
  'stop_times.txt':
    'trip_id,arrival_time,departure_time,stop_id,stop_sequence\n' +
    'OT1,07:00:00,07:00:00,17000,1\n' +
    'OT1,11:00:00,11:00:00,66000,2\n',
});

// Feed de pruebas para el filtro y la limpieza de ParadaHorario:
// - T1-2026-09-29: en trips.txt Y con servicio activo → paradas + HorarioTren.
// - T2-VENCIDO: en trips.txt pero su service_id no está en calendar → NO se
//   inserta (su service no circula en la ventana).
// - T3-SOLO-STOP-TIMES: solo aparece en stop_times → NI SE INSERTA.
// - T4-UNA-PARADA: en trips.txt y con servicio activo, pero con una sola
//   parada → no puede tener fila en HorarioTren (hacen falta dos extremos
//   distintos), así que sus paradas TAMPOCO se insertan: meterlas sería el
//   bucle de huérfanas que se comía el presupuesto de E/S.
const ZIP_HUERFANOS = zipGtfs({
  'agency.txt':
    'agency_id,agency_name,agency_url,agency_timezone\n1,Renfe,https://renfe.com,Europe/Madrid\n',
  'stops.txt':
    'stop_id,stop_name,stop_lat,stop_lon\n' +
    '17000,Madrid-Chamartín-Clara Campoamor,40.47,-3.68\n' +
    '28000,Barcelona-Sants,41.38,2.14\n',
  'routes.txt': 'route_id,agency_id,route_short_name,route_long_name,route_type\nR1,1,AVE,,2\n',
  'calendar.txt': CALENDAR,
  'trips.txt':
    'route_id,service_id,trip_id,trip_short_name\n' +
    'R1,S1,T1-2026-09-29,01234\n' +
    'R1,S-VENCIDO,T2-VENCIDO,09999\n' +
    'R1,S1,T4-UNA-PARADA,07777\n',
  'stop_times.txt':
    'trip_id,arrival_time,departure_time,stop_id,stop_sequence\n' +
    'T1-2026-09-29,08:00:00,08:00:00,17000,1\n' +
    'T1-2026-09-29,10:30:00,10:30:00,28000,2\n' +
    'T2-VENCIDO,09:00:00,09:00:00,17000,1\n' +
    'T2-VENCIDO,11:00:00,11:00:00,28000,2\n' +
    'T3-SOLO-STOP-TIMES,12:00:00,12:00:00,17000,1\n' +
    'T3-SOLO-STOP-TIMES,14:00:00,14:00:00,28000,2\n' +
    'T4-UNA-PARADA,09:00:00,09:00:00,17000,1\n',
});

// Feed mínimo con shapes.txt (geometría de la vía): el CER lo trae, el AV/LD
// no. Se usa para comprobar que las formas se guardan con hash y no se
// reescriben si no cambian.
const ZIP_SHAPES = zipGtfs({
  'agency.txt':
    'agency_id,agency_name,agency_url,agency_timezone\n1,Renfe,https://renfe.com,Europe/Madrid\n',
  'stops.txt':
    'stop_id,stop_name,stop_lat,stop_lon\n' +
    '17000,Madrid-Chamartín,40.47,-3.68\n' +
    '28000,Barcelona-Sants,41.38,2.14\n',
  'routes.txt': 'route_id,agency_id,route_short_name,route_long_name,route_type\nR1,1,CER,,2\n',
  'calendar.txt': CALENDAR,
  'trips.txt': 'route_id,service_id,trip_id,trip_short_name\nR1,S1,T-SHAPE,01111\n',
  'stop_times.txt':
    'trip_id,arrival_time,departure_time,stop_id,stop_sequence\n' +
    'T-SHAPE,08:00:00,08:00:00,17000,1\n' +
    'T-SHAPE,12:00:00,12:00:00,28000,2\n',
  'shapes.txt':
    'shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence\n' +
    'S1,40.47,-3.68,1\n' +
    'S1,40.9,-3.0,2\n' +
    'S1,41.38,2.14,3\n',
});

let servidor: Server;
let base = '';
const peticiones: Array<{ url?: string; apikey?: string }> = [];

beforeAll(async () => {
  servidor = createServer((req, res) => {
    peticiones.push({ url: req.url, apikey: req.headers.apikey as string | undefined });
    res.writeHead(200, { 'content-type': 'application/zip' });
    if (req.url?.includes('ouigo')) res.end(ZIP_OUIGO);
    else if (req.url?.includes('huerfanos')) res.end(ZIP_HUERFANOS);
    else if (req.url?.includes('shapes')) res.end(ZIP_SHAPES);
    else res.end(ZIP_PRINCIPAL);
  });
  await new Promise<void>((resolve) => servidor.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => servidor.close(() => resolve()));
});

beforeEach(() => {
  for (const clave of ENVS) envOriginal[clave] = process.env[clave];
  store.estaciones.clear();
  store.horarios.length = 0;
  store.paradas.length = 0;
  store.estacionesUpdateMany.length = 0;
  store.estacionesCreateMany.length = 0;
  store.consultasReparacion.length = 0;
  store.reparaciones.length = 0;
  store.paradasCreateMany.length = 0;
  store.paradasBorradas.length = 0;
  store.formas.clear();
  store.formasUpserts.length = 0;
  peticiones.length = 0;
});

afterEach(() => {
  for (const clave of ENVS) {
    if (envOriginal[clave] === undefined) delete process.env[clave];
    else process.env[clave] = envOriginal[clave];
  }
});

describe('fuentesGtfs', () => {
  it('usa los feeds por defecto de Renfe cuando no hay nada configurado', () => {
    delete process.env.GTFS_ZIP_URLS;
    delete process.env.GTFS_ZIP_URLS_OUIGO;
    expect(fuentesGtfs()).toEqual([
      { url: 'https://ssl.renfe.com/gtransit/Fichero_AV_LD/google_transit.zip' },
      { url: 'https://ssl.renfe.com/ftransit/Fichero_CER_FOMENTO/fomento_transit.zip' },
    ]);
  });

  it('GTFS_ZIP_URLS_OUIGO añade un feed secundario con operador OUIGO', () => {
    process.env.GTFS_ZIP_URLS = ' https://ejemplo.es/renfe.zip , ';
    process.env.GTFS_ZIP_URLS_OUIGO = 'https://nap.transportes.gob.es/api/Fichero/download/1766';
    expect(fuentesGtfs()).toEqual([
      { url: 'https://ejemplo.es/renfe.zip' },
      { url: 'https://nap.transportes.gob.es/api/Fichero/download/1766', operador: 'OUIGO' },
    ]);
  });

  it('sin GTFS_ZIP_URLS_OUIGO no hay ningún feed multioperador', () => {
    delete process.env.GTFS_ZIP_URLS_OUIGO;
    expect(fuentesGtfs().some((f) => f.operador)).toBe(false);
  });
});

describe('cabecerasGtfs', () => {
  it('sin NAP_API_KEY no envía nada', () => {
    delete process.env.NAP_API_KEY;
    expect(
      cabecerasGtfs('https://nap.transportes.gob.es/api/Fichero/download/1766'),
    ).toBeUndefined();
  });

  it('con clave solo la manda al NAP del Ministerio', () => {
    process.env.NAP_API_KEY = 'clave-de-prueba';
    expect(cabecerasGtfs('https://nap.transportes.gob.es/api/Fichero/download/1766')).toEqual({
      ApiKey: 'clave-de-prueba',
    });
    expect(cabecerasGtfs('https://ssl.renfe.com/gtransit/Fichero_AV_LD/google_transit.zip')).toBe(
      undefined,
    );
    expect(cabecerasGtfs('https://otro-servidor.es/feed.zip')).toBeUndefined();
  });
});

describe('sincronizarEstaciones + sincronizarHorarios (multioperador)', () => {
  it('importa OUIGO como operador propio sin pisar las estaciones existentes', async () => {
    process.env.GTFS_ZIP_URLS = `${base}/renfe.zip`;
    process.env.GTFS_ZIP_URLS_OUIGO = `${base}/ouigo.zip`;
    process.env.NAP_API_KEY = 'clave-de-prueba';

    await sincronizarEstaciones(logger);
    await sincronizarHorarios(logger);

    // El feed principal da de alta las estaciones que falten (createMany en
    // lote, sin un upsert por fila) y no deja nada por actualizar
    expect(store.estaciones.get('17000')?.nombre).toBe('Madrid-Chamartín-Clara Campoamor');
    expect(store.estacionesCreateMany).toEqual(['17000', '28000', '66000']);
    expect(store.estacionesUpdateMany).toEqual([]);
    // ...y el feed OUIGO pasa por createMany sin actualizar lo que ya existe,
    // aunque el mismo código venga con otra denominación
    expect(store.estaciones.get('17000')?.nombre).not.toBe('MADRID CHAMARTIN');
    // Las estaciones que solo existen en OUIGO sí se dan de alta
    expect(store.estaciones.get('66000')?.nombre).toBe('LYON PART DIEU');

    const porTren = new Map(store.horarios.map((h) => [h.numeroTren, h]));
    expect(porTren.get('01234')?.operador).toBe('AVE');
    expect(porTren.get('01234')?.tripId).toBe('T1-2026-09-29');
    const ouigo = porTren.get('09876');
    expect(ouigo?.operador).toBe('OUIGO');
    expect(ouigo?.tripId).toBe('OT1');
    expect(ouigo?.origenEstacionId).toBe('17000');
    expect(ouigo?.destinoEstacionId).toBe('66000');

    // ParadaHorario guarda TODAS las paradas del trip (no solo los extremos),
    // una fila por (trip, stop_sequence) y sin fecha
    expect(store.paradas.map((p) => `${p.tripId}:${p.orden}:${p.estacionId}`)).toEqual([
      'T1-2026-09-29:1:17000',
      'T1-2026-09-29:2:28000',
      'OT1:1:17000',
      'OT1:2:66000',
    ]);
    expect(store.paradas[0]).toMatchObject({ salidaMin: 480, llegadaMin: 480 });
    expect(store.paradas[3]).toMatchObject({ salidaMin: 660, llegadaMin: 660 });

    // La ApiKey del NAP no se filtra a otros hosts (2 feeds × 2 pasadas)
    expect(peticiones).toHaveLength(4);
    for (const peticion of peticiones) expect(peticion.apikey).toBeUndefined();
  });

  it('actualiza por lotes las estaciones existentes cuyos datos cambiaron', async () => {
    process.env.GTFS_ZIP_URLS = `${base}/renfe.zip`;
    process.env.GTFS_ZIP_URLS_OUIGO = '';

    // Estación heredada con el nombre antiguo y sin coordenadas
    store.estaciones.set('17000', {
      id: '17000',
      codigo: '17000',
      nombre: 'Madrid-Chamartín',
      latitud: null,
      longitud: null,
    });

    await sincronizarEstaciones(logger);

    // Un único updateMany con los códigos que cambian (28000 es alta, no update)
    expect(store.estacionesUpdateMany).toEqual([['17000']]);
    expect(store.estacionesCreateMany).toEqual(['28000']);
    expect(store.estaciones.get('17000')).toMatchObject({
      nombre: 'Madrid-Chamartín-Clara Campoamor',
      latitud: 40.47,
      longitud: -3.68,
    });
  });

  it('repara el tripId de otra publicación que choca en la unique', async () => {
    process.env.GTFS_ZIP_URLS = `${base}/renfe.zip`;
    process.env.GTFS_ZIP_URLS_OUIGO = '';

    await sincronizarEstaciones(logger);

    // Fila heredada de una publicación anterior: MISMA unique que la del feed
    // ([numeroTren, fecha, origen, salida]) pero con un tripId que el feed ya
    // no publica → createMany la salta y, sin reparación, no cruzaría nunca.
    const hoy = new Date();
    hoy.setUTCHours(0, 0, 0, 0);
    store.horarios.push({
      id: 'h-legacy',
      numeroTren: '01234',
      fecha: new Date(hoy),
      salida: new Date(hoy.getTime() + 8 * 60 * 60_000),
      operador: 'AVE',
      tripId: 'T1-DE-OTRA-PUBLICACION',
      origenEstacionId: '17000',
      destinoEstacionId: '28000',
    });

    await sincronizarHorarios(logger);

    expect(store.reparaciones).toEqual([{ id: 'h-legacy', tripId: 'T1-2026-09-29' }]);
    expect(store.horarios.find((h) => h.id === 'h-legacy')?.tripId).toBe('T1-2026-09-29');
    expect(store.consultasReparacion.length).toBeGreaterThan(0);
  });
});

describe('sincronizarHorarios: filtro y limpieza de ParadaHorario', () => {
  async function sincronizarFeedHuerfanos(): Promise<void> {
    process.env.GTFS_ZIP_URLS = `${base}/huerfanos.zip`;
    process.env.GTFS_ZIP_URLS_OUIGO = '';
    await sincronizarEstaciones(logger);
    await sincronizarHorarios(logger);
  }

  it('solo inserta paradas de viajes que acaban de recibir fila en HorarioTren', async () => {
    await sincronizarFeedHuerfanos();

    // T2 está en trips.txt pero su service no circula en la ventana; T3 solo
    // aparece en stop_times; T4 está en la ventana pero no puede tener
    // HorarioTren (una sola parada, sin dos extremos distintos). Ninguno de
    // los tres debe ni una fila: meterla sería el bucle de huérfanas (se
    // inserta y la limpieza lo borra en el mismo run: 216.564 inserts y
    // 164.058 deletes al día en producción).
    const insertados = new Set(store.paradasCreateMany.flat());
    expect(insertados).toEqual(new Set(['T1-2026-09-29']));
    expect(insertados.has('T2-VENCIDO')).toBe(false);
    expect(insertados.has('T3-SOLO-STOP-TIMES')).toBe(false);
    expect(insertados.has('T4-UNA-PARADA')).toBe(false);
  });

  it('no reenvía viajes que ya están completos en la BD', async () => {
    await sincronizarFeedHuerfanos();
    const tiradas = store.paradasCreateMany.length;

    // Segunda tirada con la BD ya poblada: no se manda ni un lote. Antes se
    // reenviaba el feed entero cada día (~1,59 M de filas) para insertar
    // ~73 k: el resto eran sondeos de «¿ya existe?» contra el pooler.
    await sincronizarHorarios(logger);
    expect(store.paradasCreateMany.length).toBe(tiradas);
  });

  it('reenvía un viaje incompleto: repara solo los volcados a medias', async () => {
    // Parada heredada de un volcado a medias: T1 tiene solo1 de sus2 filas
    store.paradas.push({
      tripId: 'T1-2026-09-29',
      orden: 1,
      estacionId: '17000',
      llegadaMin: 480,
      salidaMin: 480,
    });
    await sincronizarFeedHuerfanos();

    // No cuadra (1 < 2) → se reenvía entero y las dos filas quedan guardadas
    expect(store.paradasCreateMany.flat()).toContain('T1-2026-09-29');
    expect(store.paradas.filter((p) => p.tripId === 'T1-2026-09-29')).toHaveLength(2);
  });

  it('retira como huérfanas las paradas de un trip sin ninguna fila en HorarioTren', async () => {
    // Parada heredada de una publicación anterior (de cuando se metían sin
    // comprobar la ventana): la limpieza sigue teniendo que llevársela.
    store.paradas.push({
      tripId: 'T2-VENCIDO',
      orden: 1,
      estacionId: '17000',
      llegadaMin: 540,
      salidaMin: 540,
    });
    await sincronizarFeedHuerfanos();

    // T2 VENCIÓ: sigue en trips.txt (el barrido de obsoletas no lo tocaría),
    // pero su service_id no está en calendar → no tiene ninguna fila de
    // HorarioTren → sus paradas no sirven para ningún cruce → deleteMany
    expect(store.paradasBorradas).toEqual([['T2-VENCIDO']]);
    expect(store.paradas.map((p) => p.tripId)).not.toContain('T2-VENCIDO');
    // T1 sí tiene horario: sus paradas se conservan
    expect(store.paradas.map((p) => p.tripId)).toContain('T1-2026-09-29');
    expect(store.paradasBorradas.flat()).not.toContain('T1-2026-09-29');
    // Y no se vuelve a insertar T2 (eso sería el bucle diario)
    expect(new Set(store.paradasCreateMany.flat())).toEqual(new Set(['T1-2026-09-29']));
  });

  it('retira también un tripId desaparecido del feed (barrido de obsoletas)', async () => {
    process.env.GTFS_ZIP_URLS = `${base}/renfe.zip`;
    process.env.GTFS_ZIP_URLS_OUIGO = '';
    // Parada heredada de una publicación anterior que el feed ya no trae
    store.paradas.push({
      tripId: 'TRIP-DEL-PASADO',
      orden: 1,
      estacionId: '17000',
      llegadaMin: 480,
      salidaMin: 480,
    });

    await sincronizarEstaciones(logger);
    await sincronizarHorarios(logger);

    expect(store.paradasBorradas.flat()).toContain('TRIP-DEL-PASADO');
    expect(store.paradas.map((p) => p.tripId)).not.toContain('TRIP-DEL-PASADO');
    expect(store.paradas.map((p) => p.tripId)).toContain('T1-2026-09-29');
  });

  it('si falla la consulta de huérfanas sigue limpiando las obsoletas', async () => {
    process.env.GTFS_ZIP_URLS = `${base}/renfe.zip`;
    process.env.GTFS_ZIP_URLS_OUIGO = '';
    store.paradas.push({
      tripId: 'TRIP-DEL-PASADO',
      orden: 1,
      estacionId: '17000',
      llegadaMin: 480,
      salidaMin: 480,
    });
    const consulta = vi
      .spyOn(prismaMock, '$queryRawUnsafe')
      .mockRejectedValueOnce(new Error('statement timeout'));

    await sincronizarEstaciones(logger);
    await sincronizarHorarios(logger);

    expect(consulta).toHaveBeenCalledTimes(1);
    consulta.mockRestore();
    expect(store.paradasBorradas.flat()).toContain('TRIP-DEL-PASADO');
    expect(store.paradas.map((p) => p.tripId)).toContain('T1-2026-09-29');
  });
});

describe('repararTripIdsDesactualizados', () => {
  const FECHA = new Date(Date.UTC(2026, 8, 29));
  const SALIDA = new Date(Date.UTC(2026, 8, 29, 8, 0));

  interface FilaBd {
    id: string;
    numeroTren: string;
    fecha: Date;
    origenEstacionId: string;
    salida: Date;
    tripId: string | null;
  }

  function filaFeed(tripId: string, sobre: { salida?: Date } = {}) {
    return {
      numeroTren: '01234',
      fecha: FECHA,
      origenEstacionId: '17000',
      salida: sobre.salida ?? SALIDA,
      tripId,
    };
  }

  /** Doble que aplica el mismo `where` que Prisma (claves únicas + NOT IN). */
  function doble(filasBd: FilaBd[]) {
    const actualizadas: Array<{ id: string; tripId: string }> = [];
    let consultas = 0;
    const base: BaseReparacionTripIds = {
      horarioTren: {
        findMany: async (args) => {
          consultas++;
          const [porClave, porTripId] = args.where.AND;
          const claves = new Set(porClave.OR.map((r) => claveHorario(r.AND)));
          const admiteNull = porTripId.OR.some((r) => r.tripId === null);
          const fuera = porTripId.OR.flatMap((r) => (r.tripId === null ? [] : r.tripId.notIn));
          return filasBd.filter(
            (f) =>
              claves.has(claveHorario(f)) &&
              (f.tripId === null ? admiteNull : !fuera.includes(f.tripId)),
          );
        },
        updateMany: async (args) => {
          let count = 0;
          for (const id of args.where.id.in) {
            const fila = filasBd.find((f) => f.id === id);
            if (!fila) continue;
            fila.tripId = args.data.tripId;
            actualizadas.push({ id, tripId: args.data.tripId });
            count++;
          }
          return { count };
        },
      },
    };
    return { base, actualizadas, consultas: () => consultas };
  }

  /** TripIds que el feed publica hoy (el set completo, no solo el lote). */
  const publicados = (...tripIds: string[]) => new Set(tripIds);

  it('actualiza el tripId cuando la unique choca con uno distinto', async () => {
    const bd: FilaBd[] = [{ id: 'h1', ...filaFeed('0123412026-09-24') }];
    const { base, actualizadas } = doble(bd);

    const reparadas = await repararTripIdsDesactualizados(
      base,
      [filaFeed('0123412026-09-29')],
      publicados('0123412026-09-29'),
    );

    expect(reparadas).toBe(1);
    expect(actualizadas).toEqual([{ id: 'h1', tripId: '0123412026-09-29' }]);
    expect(bd[0]?.tripId).toBe('0123412026-09-29');
  });

  it('no toca la fila si el tripId ya es el del feed', async () => {
    const bd: FilaBd[] = [{ id: 'h1', ...filaFeed('0123412026-09-29') }];
    const { base, actualizadas, consultas } = doble(bd);

    const reparadas = await repararTripIdsDesactualizados(
      base,
      [filaFeed('0123412026-09-29')],
      publicados('0123412026-09-29'),
    );

    expect(reparadas).toBe(0);
    expect(actualizadas).toEqual([]);
    // El NOT IN de la BD descarta la fila: no se escribe nada
    expect(consultas()).toBe(1);
  });

  it('no toca filas cuya clave única no está en el lote del feed', async () => {
    const otraSalida = new Date(SALIDA.getTime() + 60 * 60_000);
    const bd: FilaBd[] = [
      { id: 'h-otra', ...filaFeed('0123412026-09-24', { salida: otraSalida }) },
    ];
    const { base, actualizadas } = doble(bd);

    const reparadas = await repararTripIdsDesactualizados(
      base,
      [filaFeed('0123412026-09-29')],
      publicados('0123412026-09-29'),
    );

    expect(reparadas).toBe(0);
    expect(actualizadas).toEqual([]);
    expect(bd[0]?.tripId).toBe('0123412026-09-24');
  });

  it('no reescribe un viaje gemelo que el feed sigue publicando (sin oscilar)', async () => {
    // Misma unique, dos tripId vigentes: el lote trae uno y la BD tiene el otro
    const bd: FilaBd[] = [{ id: 'h1', ...filaFeed('0063242026-09-29') }];
    const { base, actualizadas } = doble(bd);

    const reparadas = await repararTripIdsDesactualizados(
      base,
      [filaFeed('0063212026-09-29')],
      publicados('0063212026-09-29', '0063242026-09-29'),
    );

    expect(reparadas).toBe(0);
    expect(actualizadas).toEqual([]);
    expect(bd[0]?.tripId).toBe('0063242026-09-29');
  });

  it('con dos viajes gemelos (misma unique) elige el menor, sin oscilar', async () => {
    const bd: FilaBd[] = [{ id: 'h1', ...filaFeed('viejo-publicacion-anterior') }];
    const { base, actualizadas } = doble(bd);

    const reparadas = await repararTripIdsDesactualizados(
      base,
      [filaFeed('0019022026-09-29'), filaFeed('0019012026-09-29')],
      publicados('0019022026-09-29', '0019012026-09-29'),
    );

    expect(reparadas).toBe(1);
    expect(actualizadas).toEqual([{ id: 'h1', tripId: '0019012026-09-29' }]);
  });

  it('sin filas no consulta la BD', async () => {
    const { base, consultas } = doble([]);
    await expect(repararTripIdsDesactualizados(base, [], publicados())).resolves.toBe(0);
    expect(consultas()).toBe(0);
  });
});

describe('sincronizarHorarios: formas (shapes.txt)', () => {
  it('guarda las formas de la v�a y no reescribe las que no cambian', async () => {
    process.env.GTFS_ZIP_URLS = `${base}/shapes.zip`;
    process.env.GTFS_ZIP_URLS_OUIGO = '';
    await sincronizarEstaciones(logger);
    await sincronizarHorarios(logger);

    expect([...store.formas.keys()]).toEqual(['S1']);
    expect(store.formas.get('S1')?.puntos).toEqual([
      { lat: 40.47, lng: -3.68 },
      { lat: 40.9, lng: -3.0 },
      { lat: 41.38, lng: 2.14 },
    ]);
    expect(store.formasUpserts).toEqual(['S1']);

    // Segunda tirada con el mismo contenido: el hash no cambia y no se
    // reescribe ni una fila (la E/S de Supabase no se entera).
    await sincronizarHorarios(logger);
    expect(store.formasUpserts).toEqual(['S1']);
  });
});
