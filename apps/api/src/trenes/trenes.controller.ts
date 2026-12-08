import { BadRequestException, Controller, Get, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { RutasResponse } from '@mantirenfe/shared-types';
import { EsPublico } from '../common/es-publico.decorator';
import { TrenesService } from './trenes.service';

@ApiTags('trenes')
@Controller('trenes')
export class TrenesController {
  constructor(private readonly trenesService: TrenesService) {}

  @Get('horarios')
  @EsPublico()
  @Throttle({ default: { ttl: 10_000, limit: 30 } })
  horarios(
    @Query('origen') origen?: string,
    @Query('destino') destino?: string,
    @Query('fecha') fecha?: string,
  ) {
    return this.trenesService.horarios({ origen, destino, fecha });
  }

  @Get('posiciones')
  @EsPublico()
  @Throttle({ default: { ttl: 10_000, limit: 20 } })
  posiciones() {
    return this.trenesService.posiciones();
  }

  @Get('posiciones/traza')
  @EsPublico()
  @Throttle({ default: { ttl: 10_000, limit: 30 } })
  traza(
    @Query('vehiculo') vehiculo?: string,
    @Query('horas') horas?: string,
    @Query('tripId') tripId?: string,
  ) {
    if (!vehiculo) {
      throw new BadRequestException('Falta el parámetro vehiculo');
    }
    return this.trenesService.traza(vehiculo, horas ? Number(horas) : 24, tripId ?? null);
  }

  @Get('estacion')
  @EsPublico()
  @Throttle({ default: { ttl: 10_000, limit: 15 } })
  salidasEstacion(@Query('estacion') estacion?: string, @Query('fecha') fecha?: string) {
    if (!estacion) {
      throw new BadRequestException('Falta el parámetro estacion');
    }
    if (!fecha || !/^\d{4}-\d{2}-\d{2}$/.test(fecha)) {
      throw new BadRequestException('Fecha inválida (formato YYYY-MM-DD)');
    }
    return this.trenesService.salidasEstacion(estacion, fecha);
  }

  @Get('ruta')
  @EsPublico()
  @Throttle({ default: { ttl: 10_000, limit: 30 } })
  ruta(@Query('tripId') tripId?: string) {
    if (!tripId) {
      throw new BadRequestException('Falta el parámetro tripId');
    }
    return this.trenesService.rutaTrip(tripId);
  }

  /**
   * Varias rutas de golpe, para el mapa: pinta el recorrido de todos los
   * trenes visibles con UNA petición por lote en vez de una por tren (con
   * ~455 trenes en el feed se pasaría del límite de rate de `ruta`).
   *
   * `tripIds` va en CSV. Los límites (150 ids de 200 caracteres como mucho)
   * acotan la URL por debajo del tope de cabeceras de Node (~16 KB).
   */
  @Get('rutas')
  @EsPublico()
  @Throttle({ default: { ttl: 10_000, limit: 30 } })
  async rutas(@Query('tripIds') tripIds?: string): Promise<RutasResponse> {
    const ids = [
      ...new Set(
        (tripIds ?? '')
          .split(',')
          .map((id) => id.trim())
          .filter(Boolean),
      ),
    ].slice(0, 150);
    if (ids.length === 0) {
      throw new BadRequestException('Falta el parámetro tripIds');
    }
    if (ids.some((id) => id.length > 200)) {
      throw new BadRequestException('tripId demasiado largo');
    }
    return { rutas: await this.trenesService.rutaTrips(ids) };
  }

  /**
   * Plazas y precio de una ruta+fecha (venta.renfe.com vía DWR). Cada consulta
   * puede costar varios segundos contra la venta, así que el límite es más
   * estrecho que el del resto de endpoints públicos de trenes.
   */
  @Get('disponibilidad')
  @EsPublico()
  @Throttle({ default: { ttl: 60_000, limit: 12 } })
  disponibilidad(
    @Query('origen') origen?: string,
    @Query('destino') destino?: string,
    @Query('fecha') fecha?: string,
  ) {
    return this.trenesService.disponibilidad({ origen, destino, fecha });
  }

  @Get('puntualidad')
  @EsPublico()
  @Throttle({ default: { ttl: 10_000, limit: 10 } })
  puntualidad(
    @Query('mes') mes?: string,
    @Query('orden') orden?: string,
    @Query('q') q?: string,
    @Query('limite') limite?: string,
  ) {
    return this.trenesService.puntualidadMes(mes, orden, q, limite);
  }
}
