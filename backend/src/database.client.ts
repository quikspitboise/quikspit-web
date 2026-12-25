import pg from 'pg';

/**
 * Closes the connection when a query gets no answer within `query_timeout`.
 *
 * pg only rejects the query. The connection still waits for the reply, and
 * TypeORM hands it back to the pool as if it were healthy, so when a connection
 * dies silently every later request picks it up and times out as well. Ending
 * the client makes the pool drop it and open a new one.
 */
export class DatabaseClient extends pg.Client {
  // pg declares many overloads; this passes every call through unchanged.
  override query(...args: unknown[]): any {
    const result: unknown = (
      super.query as (...values: unknown[]) => unknown
    ).apply(this, args);
    if (result instanceof Promise) {
      // This handler runs before the caller sees the error, so the pool knows
      // the client is closing by the time TypeORM releases it.
      result.catch((error: unknown) => {
        if (error instanceof Error && error.message === 'Query read timeout') {
          void this.end();
        }
      });
    }
    return result;
  }
}
