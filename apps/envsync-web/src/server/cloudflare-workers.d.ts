/** Minimal `cloudflare:workers` types so Bun can typecheck the Worker entry without the Workers lib. */
declare module "cloudflare:workers" {
  type SqlValue = string | number | null;

  export interface SqlCursor<T extends Record<string, SqlValue>> {
    toArray(): T[];
    readonly rowsWritten: number;
  }

  export interface SqlStorage {
    exec<T extends Record<string, SqlValue>>(query: string, ...bindings: SqlValue[]): SqlCursor<T>;
  }

  export interface DurableObjectState {
    readonly storage: {
      readonly sql: SqlStorage;
      getAlarm(): Promise<number | null>;
      setAlarm(scheduledTime: number | Date): Promise<void>;
      deleteAlarm(): Promise<void>;
    };
    blockConcurrencyWhile<T>(callback: () => Promise<T>): Promise<T>;
  }

  export abstract class DurableObject<Env = unknown> {
    constructor(ctx: DurableObjectState, env: Env);
    protected ctx: DurableObjectState;
    protected env: Env;
  }

  export const env: { readonly SESSION_STORE?: unknown };
}
