import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import handler from './vercel';

// The database settings are read while the modules load, so set them first.
vi.hoisted(() => {
  // Nothing listens on port 1, so the connection is refused at once.
  process.env.DATABASE_URL = 'postgres://user:pass@127.0.0.1:1/none';
  process.env.DB_SSL = 'false';
  process.env.ALLOWED_ORIGINS = 'http://localhost:3000';
  process.env.ENABLE_FILE_LOGGING = 'false';
});

describe('Vercel handler', () => {
  let server: Server;

  afterEach(() => {
    server?.close();
    vi.restoreAllMocks();
  });

  it('answers 503 instead of exiting when the database is unreachable', async () => {
    const exit = vi
      .spyOn(process, 'exit')
      .mockImplementation(() => undefined as never);
    server = createServer((req, res) => void handler(req, res));
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    const { port } = server.address() as AddressInfo;

    const response = await fetch(`http://127.0.0.1:${port}/api/health`, {
      signal: AbortSignal.timeout(10_000),
    });

    expect(response.status).toBe(503);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(exit).not.toHaveBeenCalled();
  }, 20_000);
});
