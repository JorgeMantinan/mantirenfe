export const COLA_SONDEO = 'sondeo-alertas';
export const COLA_SONDEO_MASIVO = 'sondeo-masivo';
export const COLA_SYNC_GTFS = 'sync-gtfs';

export const INTERVALOS_SONDEO_MIN = [5, 10, 15, 30, 60] as const;

export const BONOS = [
  'GENERAL',
  'BONO_10',
  'BONO_20',
  'JUVENIL',
  'ESTUDIANTE',
  'DISCAPACIDAD',
  'FAMILIA_NUMEROSA',
  'MAYOR_60',
  'OTRO',
] as const;

export const OPERADORES = ['RENFE', 'AVLO', 'OUIGO', 'IRYO', 'OTRO'] as const;

/**
 * true si el `operador` de `horarioTren` corresponde a OUIGO. Los feeds de
 * Renfe guardan marcas ("AVE", "AVLO", "MD") o el nombre de la ruta; el de
 * OUIGO se importa con el operador literal "OUIGO".
 */
export function esOuigo(operador?: string | null): boolean {
  return (operador ?? '').toUpperCase().includes('OUIGO');
}

export const TITULO_APP = 'MantiRenfe';

/**
 * Días hacia delante que guarda el sync GTFS (`GTFS_DIAS_VENTANA`).
 *
 * Historial: con45 (ventana de52 días) `ParadaHorario` pesaba538 MB — el80 %
 * de la base y por encima de los500 MB del plan Free. Bajarlo a25 lo dejó en
 * ~430 MB; con455/500 MB y la marcha a un Postgres free de0,5 GB (Neon), se
 * baja a14 → ventana total de21 días (7 de historial +14). Coste: las alertas
 * y los horarios solo llegan14 días por delante. La web limita la fecha del
 * formulario con `fechaMaximaAlerta` y la API la valida, para que nadie cree
 * una alerta que no se pueda sondear.
 *
 * ÚNICA fuente de verdad: sync (por defecto), API (validación) y formulario.
 */
export const VENTANA_GTFS_DIAS = 14;

/**
 * Fecha máxima ('YYYY-MM-DD') que puede llevar una alerta: hoy peninsular +
 * `VENTANA_GTFS_DIAS` (los horarios de esa fecha ya están en la BD).
 * Lanza `FECHA_INVALIDA_<valor>` si el día no viene en formato ISO.
 */
export function fechaMaximaAlerta(hoyIso: string): string {
  const partes = /^(\d{4})-(\d{2})-(\d{2})$/.exec(hoyIso);
  if (!partes) throw new Error(`FECHA_INVALIDA_${hoyIso}`);
  const anio = Number(partes[1]);
  const mes = Number(partes[2]);
  const dia = Number(partes[3]);
  return new Date(Date.UTC(anio, mes - 1, dia + VENTANA_GTFS_DIAS)).toISOString().slice(0, 10);
}
