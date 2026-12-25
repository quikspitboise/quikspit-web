import net from 'node:net';
import { DataSource } from 'typeorm';
import { getDatabaseConnectionOptions } from '../src/database.config';

const TIMEOUT_MS = 300;

/** Forwards to Postgres. `silence()` freezes the open connections, not new ones. */
async function createProxy(target: URL) {
  const links: Array<{ silent: boolean; close: () => void }> = [];
  const server = net.createServer((client) => {
    const upstream = net.connect(Number(target.port || 5432), target.hostname);
    const link = {
      silent: false,
      close: () => {
        client.destroy();
        upstream.destroy();
      },
    };
    links.push(link);
    client.on('data', (data) => link.silent || upstream.write(data));
    upstream.on('data', (data) => link.silent || client.write(data));
    for (const socket of [client, upstream]) {
      socket.on('error', link.close);
      socket.on('close', link.close);
    }
  });
  await new Promise<void>((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve()),
  );
  return {
    port: (server.address() as net.AddressInfo).port,
    accepted: () => links.length,
    silence: () => links.forEach((link) => (link.silent = true)),
    close: () => {
      links.forEach((link) => link.close());
      server.close();
    },
  };
}

describe('database connections that stop answering', () => {
  const originalEnv = process.env;
  let proxy: Awaited<ReturnType<typeof createProxy>>;
  let dataSource: DataSource;

  beforeEach(async () => {
    const url = new URL(process.env.TEST_DATABASE_URL!);
    proxy = await createProxy(new URL(url));
    url.hostname = '127.0.0.1';
    url.port = String(proxy.port);
    process.env = {
      ...originalEnv,
      DATABASE_URL: url.toString(),
      DB_SSL: 'false',
      VERCEL: '1',
    };
    const options = getDatabaseConnectionOptions();
    dataSource = new DataSource({
      ...options,
      extra: { ...options.extra, query_timeout: TIMEOUT_MS },
    });
    await dataSource.initialize();
  });
  afterEach(async () => {
    process.env = originalEnv;
    await dataSource.destroy();
    proxy.close();
  });

  const openBothConnections = () =>
    Promise.all([1, 2].map(() => dataSource.query('SELECT pg_sleep(0.05)')));

  it('replaces them, so only the requests that hit them fail', async () => {
    await openBothConnections();
    proxy.silence();

    // Two fail on the dead connections. The third was already waiting for one.
    const results = await Promise.allSettled(
      [1, 2, 3].map(() => dataSource.query('SELECT 1 AS ok')),
    );
    expect(results.map((result) => result.status)).toEqual([
      'rejected',
      'rejected',
      'fulfilled',
    ]);
    await expect(dataSource.query('SELECT 1 AS ok')).resolves.toEqual([
      { ok: 1 },
    ]);
  });

  it('fails a transaction once instead of also waiting for its rollback', async () => {
    await openBothConnections();
    const startedAt = Date.now();
    await expect(
      dataSource.transaction(async (manager) => {
        await manager.query('SELECT 1');
        proxy.silence();
        await manager.query('SELECT 1');
      }),
    ).rejects.toThrow();
    expect(Date.now() - startedAt).toBeLessThan(TIMEOUT_MS * 2);
  });

  it('keeps a healthy connection after an ordinary query error', async () => {
    await openBothConnections();
    const before = proxy.accepted();
    await expect(dataSource.query('SELECT nope')).rejects.toThrow('nope');
    await openBothConnections();
    expect(proxy.accepted()).toBe(before);
  });
});
