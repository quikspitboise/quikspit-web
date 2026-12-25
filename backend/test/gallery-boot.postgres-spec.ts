import { DataSource } from 'typeorm';
import { DEFAULT_GALLERY_ITEMS } from '../src/gallery/default-gallery-items';
import { GalleryItemEntity } from '../src/gallery/entities/gallery-item.entity';
import { GalleryService } from '../src/gallery/gallery.service';
import { createPostgresTestContext } from './postgres-helper';

describe('gallery startup with PostgreSQL', () => {
  let context: Awaited<ReturnType<typeof createPostgresTestContext>>;
  const logger = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const start = (dataSource: DataSource = context.dataSource) =>
    new GalleryService(
      dataSource.getRepository(GalleryItemEntity),
      {} as any,
      logger as any,
    ).onModuleInit();
  // Raw SQL, because the entity cannot express NULL or malformed categories.
  const insert = (id: string, categories: string | null) =>
    context.dataSource.query(
      `INSERT INTO gallery_items (id, title, "assetType", categories, tags)
       VALUES ($1, $1, 'single', $2::jsonb, '["interior"]')`,
      [id, categories],
    );
  const storedCategories = async () => {
    const rows: Array<{ id: string; categories: unknown }> =
      await context.dataSource.query(
        'SELECT id, categories FROM gallery_items',
      );
    return Object.fromEntries(rows.map((row) => [row.id, row.categories]));
  };

  beforeAll(async () => {
    context = await createPostgresTestContext();
  });
  beforeEach(async () => {
    vi.clearAllMocks();
    await context.dataSource.query('DELETE FROM gallery_items');
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  afterAll(async () => {
    await context?.close();
  });

  it('seeds an empty gallery once when several instances start together', async () => {
    const sources = [
      context.dataSource,
      ...(await Promise.all([1, 2, 3].map(() => context.connect()))),
    ];

    await Promise.all(sources.map((source) => start(source)));

    expect(Object.keys(await storedCategories()).sort()).toEqual(
      DEFAULT_GALLERY_ITEMS.map((item) => item.id).sort(),
    );
    expect(
      logger.log.mock.calls.filter(
        ([message]) => message === 'Seeded default gallery items',
      ),
    ).toHaveLength(1);
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('starts with one query when every item has a category', async () => {
    await insert('plain', '["exterior"]');
    await insert('padded', '["", " wheels "]');
    await insert('non-ascii', '["日本"]');
    const logQuery = vi.spyOn(context.dataSource.logger, 'logQuery');

    await start();

    expect(logQuery).toHaveBeenCalledTimes(1);
    expect(logger.error).not.toHaveBeenCalled();
  });

  it.each([
    ['SQL NULL', null],
    ['JSON null', 'null'],
    ['an empty list', '[]'],
    ['blank strings', '["", "  "]'],
    [
      'every character trim() removes',
      JSON.stringify([
        ' \t\n\v\f\r\u00a0\u1680\u2000\u200a\u2028\u2029\u202f\u205f\u3000\ufeff',
      ]),
    ],
  ])('backfills %s and leaves other items alone', async (_, categories) => {
    await insert('blank', categories);
    await insert('kept', '["exterior"]');

    await start();

    expect(await storedCategories()).toEqual({
      blank: ['interior'],
      kept: ['exterior'],
    });
    expect(logger.error).not.toHaveBeenCalled();
  });

  it.each(['"exterior"', '{"name": "exterior"}', '5', '[5]'])(
    'still reports categories that are not a list of strings: %s',
    async (categories) => {
      await insert('malformed', categories);

      await expect(start()).resolves.toBeUndefined();

      expect(await storedCategories()).toEqual({
        malformed: JSON.parse(categories),
      });
      expect(logger.error).toHaveBeenCalledTimes(1);
    },
  );

  it('does not fail startup when the check fails', async () => {
    const closed = await context.connect();
    await closed.destroy();

    await expect(start(closed)).resolves.toBeUndefined();

    expect(logger.error).toHaveBeenCalledTimes(1);
  });
});
