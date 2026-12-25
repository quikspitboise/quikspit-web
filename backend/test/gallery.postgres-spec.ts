import { DataSource } from 'typeorm';
import { CloudinaryService } from '../src/cloudinary/cloudinary.service';
import { LoggerService } from '../src/common/logger.service';
import {
  GalleryAssetType,
  GalleryItemEntity,
} from '../src/gallery/entities/gallery-item.entity';
import { GalleryService } from '../src/gallery/gallery.service';
import { createPostgresTestContext } from './postgres-helper';

describe('gallery reordering on PostgreSQL', () => {
  let context: Awaited<ReturnType<typeof createPostgresTestContext>>;
  let other: DataSource;
  let blocker: DataSource;
  let gallery: GalleryService;
  let otherGallery: GalleryService;
  const seededAt = new Date('2026-01-01T00:00:00.000Z');
  const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
  const createService = (source: DataSource) =>
    new GalleryService(
      source.getRepository(GalleryItemEntity),
      { deleteFile: vi.fn() } as unknown as CloudinaryService,
      { log: vi.fn(), error: vi.fn() } as unknown as LoggerService,
    );
  const items = () => context.dataSource.getRepository(GalleryItemEntity);
  const storedOrder = async () =>
    (await items().find({ order: { displayOrder: 'ASC' } })).map(
      (item) => item.id,
    );
  const waitForBlocked = (count: number) =>
    vi.waitFor(
      async () => {
        const [row] = await context.dataSource.query(
          `SELECT count(*)::int AS count FROM pg_stat_activity
           WHERE datname = current_database() AND wait_event_type = 'Lock'`,
        );
        expect(row.count).toBe(count);
      },
      { timeout: 3000, interval: 20 },
    );
  /** Runs `during` while another session's transaction holds the given write. */
  const whileHolding = async (
    sql: string,
    during: (holderPid: number) => Promise<void>,
  ) => {
    const runner = blocker.createQueryRunner();
    await runner.startTransaction();
    try {
      await runner.query(sql);
      const [holder] = await runner.query('SELECT pg_backend_pid() AS pid');
      await during(holder.pid);
      await runner.commitTransaction();
    } finally {
      if (runner.isTransactionActive) await runner.rollbackTransaction();
      await runner.release();
    }
  };

  beforeAll(async () => {
    context = await createPostgresTestContext();
    other = await context.connect();
    blocker = await context.connect();
    gallery = createService(context.dataSource);
    otherGallery = createService(other);
  });

  beforeEach(async () => {
    await items().clear();
    await items().insert(
      ids.map((id, index) => ({
        id,
        title: `Item ${id}`,
        categories: ['exterior'],
        assetType: GalleryAssetType.SINGLE,
        displayOrder: index,
        createdByUserId: 'owner',
        updatedByUserId: 'owner',
        createdAt: seededAt,
        updatedAt: seededAt,
      })),
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await context?.close();
  });

  it.each([
    ['a full list', ['f', 'a', 'b', 'c', 'd', 'e'], 'fabcde'],
    ['a partial list', ['d', 'b'], 'dbacef'],
    ['duplicate ids', ['c', 'a', 'c', 'c', 'a'], 'cabdef'],
  ])('applies %s and returns the stored rows', async (_, requested, order) => {
    const response = await gallery.reorder('editor', { ids: requested });

    expect(response.map((item) => item.id).join('')).toBe(order);
    expect(response.map((item) => item.displayOrder)).toEqual([
      0, 1, 2, 3, 4, 5,
    ]);
    expect(response).toEqual(await gallery.listAdmin());
    for (const item of response) {
      expect(item.updatedByUserId).toBe('editor');
      expect(item.createdByUserId).toBe('owner');
      expect(item.createdAt).toBe(seededAt.toISOString());
      expect(Date.parse(item.updatedAt)).toBeGreaterThan(seededAt.getTime());
    }
  });

  it('uses the same number of statements for any number of moved items', async () => {
    const logQuery = vi.spyOn(context.dataSource.logger, 'logQuery');
    await gallery.reorder('editor', { ids: [...ids].reverse() });
    // One read and one write.
    expect(logQuery).toHaveBeenCalledTimes(2);
  });

  it('only touches rows whose position or editor changed', async () => {
    const response = await gallery.reorder('owner', { ids: ['b', 'a'] });
    const touched = response.filter(
      (item) => item.updatedAt !== seededAt.toISOString(),
    );
    expect(touched.map((item) => item.id)).toEqual(['b', 'a']);
    expect(response).toEqual(await gallery.listAdmin());
  });

  it('gives a position to a row that has none', async () => {
    // The column allows NULL, and NULL <> n is not true.
    await context.dataSource.query(
      `UPDATE gallery_items SET "displayOrder" = NULL WHERE id = 'c'`,
    );
    const response = await gallery.reorder('owner', { ids });
    expect(await storedOrder()).toEqual(ids);
    expect(response).toEqual(await gallery.listAdmin());
  });

  it('changes nothing when an id is unknown', async () => {
    const before = await gallery.listAdmin();
    await expect(
      gallery.reorder('editor', { ids: ['f', 'missing', 'a'] }),
    ).rejects.toMatchObject({ status: 404 });
    expect(await gallery.listAdmin()).toEqual(before);
  });

  it('lets the later of two overlapping reorders replace the earlier one', async () => {
    // Both read the original order before either can write. The second keeps
    // "a" and "f" where it saw them, although the first moves both.
    const first = [...ids].reverse();
    const second = ['a', 'c', 'b', 'e', 'd', 'f'];
    let results: Promise<PromiseSettledResult<unknown>[]>;
    await whileHolding(
      `UPDATE gallery_items SET title = 'Held' WHERE id = 'c'`,
      async () => {
        const one = gallery.reorder('owner', { ids: first });
        await waitForBlocked(1);
        const two = otherGallery.reorder('owner', { ids: second });
        results = Promise.allSettled([one, two]);
        await waitForBlocked(2);
      },
    );
    expect((await results!).map((result) => result.status)).toEqual([
      'fulfilled',
      'fulfilled',
    ]);
    expect(await storedOrder()).toEqual(second);
    // The held edit is not overwritten by the reorders.
    expect((await items().findOneByOrFail({ id: 'c' })).title).toBe('Held');
  });

  it('never deadlocks when opposite reorders race', async () => {
    const reversed = [...ids].reverse();
    for (let round = 0; round < 25; round += 1) {
      await Promise.all([
        gallery.reorder(`one-${round}`, { ids }),
        otherGallery.reorder(`two-${round}`, { ids: reversed }),
      ]);
      expect([ids, reversed]).toContainEqual(await storedOrder());
    }
  });

  it('leaves out an item deleted during the reorder', async () => {
    let reorder: ReturnType<GalleryService['reorder']>;
    await whileHolding(`DELETE FROM gallery_items WHERE id = 'c'`, async () => {
      reorder = gallery.reorder('editor', { ids: [...ids].reverse() });
      await waitForBlocked(1);
    });
    const response = await reorder!;
    expect(response.map((item) => item.id)).toEqual(['f', 'e', 'd', 'b', 'a']);
    expect(response).toEqual(await gallery.listAdmin());
  });

  it('keeps an item created during the reorder last', async () => {
    let reorder: ReturnType<GalleryService['reorder']>;
    let createdId = '';
    await whileHolding(
      `UPDATE gallery_items SET title = 'Held' WHERE id = 'c'`,
      async () => {
        reorder = gallery.reorder('editor', { ids: [...ids].reverse() });
        await waitForBlocked(1);
        const created = await otherGallery.create('editor', {
          title: 'New item',
          categories: [],
          tags: [],
          assetType: GalleryAssetType.SINGLE,
          imageAsset: {
            publicId: 'quikspit/gallery/new',
            secureUrl: 'https://res.cloudinary.com/demo/image/upload/new.jpg',
            width: 1200,
            height: 800,
            format: 'jpg',
            bytes: 1024,
          },
        });
        createdId = created.id;
      },
    );
    await reorder!;
    expect(await storedOrder()).toEqual([...ids].reverse().concat(createdId));
  });

  it('applies nothing when the database connection drops mid-reorder', async () => {
    const before = await gallery.listAdmin();
    await whileHolding(
      `SELECT id FROM gallery_items WHERE id = 'c' FOR UPDATE`,
      async (holderPid) => {
        const outcome = expect(
          otherGallery.reorder('editor', { ids: [...ids].reverse() }),
        ).rejects.toThrow();
        await waitForBlocked(1);
        await context.dataSource.query(
          `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
           WHERE $1 = ANY(pg_blocking_pids(pid))`,
          [holderPid],
        );
        await outcome;
      },
    );
    expect(await gallery.listAdmin()).toEqual(before);
    // The pool recovers once it has noticed the closed connection.
    await vi.waitFor(() =>
      otherGallery.reorder('editor', { ids: [...ids].reverse() }),
    );
    expect(await storedOrder()).toEqual([...ids].reverse());
  });
});
