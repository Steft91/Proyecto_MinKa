import { BadRequestException, InternalServerErrorException, NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { CatalogService } from './catalog.service.js';
import type { CatalogFiltersDto } from './catalog.dto.js';

const start = '2027-01-10T15:00:00.000Z';
const end = '2027-01-10T17:00:00.000Z';

function row(overrides: Record<string, unknown> = {}) {
  const proposal = {
    categoria: { codigo: 'reciclaje' },
    titulo: 'Jornada de reciclaje', descripcion: 'Recolectar materiales.',
    finalidad_comunitaria: 'Cuidar el barrio.', direccion_lugar: 'La Mena 2',
    latitud_lugar: { toNumber: () => -0.25 }, longitud_lugar: { toNumber: () => -78.56 },
    inicio_previsto: new Date(start), fin_previsto: new Date(end), cupo_maximo: 8,
    version_actual: 1,
  };
  return {
    id_actividad: 'activity-1', id_propuesta: 'proposal-1', id_organizador_actual: 'organizer-1',
    version_publicada: 1, estado: 'publicada', contenido_aprobado_json: null,
    reprogramada_en: null, horario_anterior_json: null, _count: { inscripciones: 2 },
    propuesta: proposal, ...overrides,
  };
}

function setup(options: { rows?: unknown[]; detail?: unknown; enabled?: boolean; availability?: Map<string, number> } = {}) {
  const findMany = vi.fn().mockResolvedValue(options.rows ?? [row()]);
  const findFirst = vi.fn().mockResolvedValue(options.detail === undefined ? row() : options.detail);
  const availability = vi.fn().mockResolvedValue(options.availability ?? new Map([['activity-1', 4]]));
  const enabled = vi.fn().mockReturnValue(options.enabled ?? false);
  const prisma = { client: { categoriaActividad: { findMany: vi.fn().mockResolvedValue([{ id_categoria: 'cat-1', codigo: 'reciclaje', nombre: 'Reciclaje' }]) }, actividad: { findMany, findFirst } } };
  const registrations = { enabled, availability };
  return { service: new CatalogService(prisma as never, registrations as never), findMany, findFirst, availability, enabled };
}

describe('CatalogService', () => {
  it('lista categorías habilitadas y tipa el código público', async () => {
    // ARRANGE
    const { service } = setup();

    // ACT
    const categories = await service.getCategories();

    // ASSERT
    expect(categories).toEqual([{ id_categoria: 'cat-1', codigo: 'reciclaje', nombre: 'Reciclaje' }]);
  });

  it('rechaza un rango de fechas invertido antes de consultar actividades', async () => {
    // ARRANGE
    const { service, findMany } = setup();

    // ACT + ASSERT
    await expect(service.listPublished({ dateFrom: '2027-01-11', dateTo: '2027-01-10' } as CatalogFiltersDto))
      .rejects.toBeInstanceOf(BadRequestException);
    expect(findMany).not.toHaveBeenCalled();
  });

  it('filtra por categoría, fechas y ubicación, y usa la disponibilidad del servicio de Inscripciones', async () => {
    // ARRANGE
    const { service, availability, enabled } = setup({ enabled: true, availability: new Map([['activity-1', 3]]) });

    // ACT
    const activities = await service.listPublished({ category: 'reciclaje', dateFrom: '2027-01-10', dateTo: '2027-01-10', location: 'MENA' } as CatalogFiltersDto);

    // ASSERT
    expect(activities).toHaveLength(1);
    expect(activities[0]).toMatchObject({ id_actividad: 'activity-1', cupo_maximo: 8, cupos_disponibles: 3 });
    expect(enabled).toHaveBeenCalledOnce();
    expect(availability).toHaveBeenCalledWith(['activity-1']);
  });

  it('devuelve lista vacía si no hay actividades y evita consultar cupos remotos', async () => {
    // ARRANGE
    const { service, availability } = setup({ rows: [], enabled: false });

    // ACT
    const result = await service.listPublished({} as CatalogFiltersDto);

    // ASSERT
    expect(result).toEqual([]);
    expect(availability).not.toHaveBeenCalled();
  });

  it('ordena las actividades por fecha prevista', async () => {
    // ARRANGE
    const later = row({ id_actividad: 'activity-2', propuesta: { ...row().propuesta, inicio_previsto: new Date('2027-01-11T15:00:00.000Z'), fin_previsto: new Date('2027-01-11T17:00:00.000Z') } });
    const { service } = setup({ rows: [later, row()] });

    // ACT
    const activities = await service.listPublished({} as CatalogFiltersDto);

    // ASSERT
    expect(activities.map(({ id_actividad }) => id_actividad)).toEqual(['activity-1', 'activity-2']);
  });

  it('rechaza el detalle de una actividad no publicada o inexistente', async () => {
    // ARRANGE
    const { service, findFirst } = setup({ detail: null });

    // ACT + ASSERT
    await expect(service.getActivityDetail('missing')).rejects.toBeInstanceOf(NotFoundException);
    expect(findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id_actividad: 'missing', estado: 'publicada' } }));
  });

  it('rechaza contenido aprobado incompleto o con horario inválido', async () => {
    // ARRANGE
    const incomplete = row({ version_publicada: 0, contenido_aprobado_json: { titulo: 'Incompleta' } });
    const invalidSchedule = row({ version_publicada: 0, contenido_aprobado_json: {
      categoria_codigo: 'reciclaje', titulo: 'Título', descripcion: 'Descripción', finalidad_comunitaria: 'Finalidad',
      direccion_lugar: 'La Mena 2', latitud_lugar: -0.25, longitud_lugar: -78.56,
      inicio_previsto: start, fin_previsto: start, cupo_maximo: 8,
    } });
    for (const invalid of [incomplete, invalidSchedule]) {
      const { service } = setup({ detail: invalid });
      await expect(service.getActivityDetail('activity-1')).rejects.toBeInstanceOf(InternalServerErrorException);
    }
  });

  it('limita el cupo remoto al máximo publicado y conserva el horario anterior válido', async () => {
    // ARRANGE
    const activity = row({
      reprogramada_en: new Date('2027-01-01T00:00:00.000Z'),
      horario_anterior_json: { inicio_previsto: '2027-01-09T15:00:00.000Z', fin_previsto: '2027-01-09T17:00:00.000Z' },
    });
    const { service } = setup({ detail: activity, enabled: true, availability: new Map([['activity-1', 30]]) });

    // ACT
    const result = await service.getActivityDetail('activity-1');

    // ASSERT
    expect(result.cupos_disponibles).toBe(8);
    expect(result.horario_anterior).toEqual({ inicio_previsto: '2027-01-09T15:00:00.000Z', fin_previsto: '2027-01-09T17:00:00.000Z' });
    expect(result.reprogramada_en).toBe('2027-01-01T00:00:00.000Z');
  });

  it('normaliza horario anterior malformado a nulo y no devuelve cupos negativos', async () => {
    // ARRANGE
    const activity = row({ horario_anterior_json: { inicio_previsto: 2, fin_previsto: 'x' }, _count: { inscripciones: 99 } });
    const { service } = setup({ detail: activity });

    // ACT
    const result = await service.getActivityDetail('activity-1');

    // ASSERT
    expect(result.horario_anterior).toBeNull();
    expect(result.cupos_disponibles).toBe(0);
  });
});
