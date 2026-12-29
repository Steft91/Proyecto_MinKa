import { describe, expect, it, vi } from 'vitest';
import { CatalogController } from './catalog.controller.js';

describe('CatalogController', () => {
  it('delega categorías, filtros y detalle de actividad', async () => {
    // ARRANGE
    const filters = { category: 'reciclaje' };
    const getCategories = vi.fn().mockResolvedValue([]);
    const listPublished = vi.fn().mockResolvedValue([{ id_actividad: 'activity-1' }]);
    const getActivityDetail = vi.fn().mockResolvedValue({ id_actividad: 'activity-1' });
    const controller = new CatalogController({ getCategories, listPublished, getActivityDetail } as never);

    // ACT + ASSERT
    await expect(controller.categories()).resolves.toEqual([]);
    await expect(controller.activities(filters as never)).resolves.toEqual([{ id_actividad: 'activity-1' }]);
    await expect(controller.detail('activity-1')).resolves.toEqual({ id_actividad: 'activity-1' });
    expect(listPublished).toHaveBeenCalledWith(filters);
    expect(getActivityDetail).toHaveBeenCalledWith('activity-1');
  });
});
