/** The Redis commands the session store uses. Bun's client and the preview memory store both speak this. */
export interface SessionRedis {
  get(key: string): Promise<string | null>;
  del(key: string): Promise<number>;
  send(command: string, args: string[]): Promise<unknown>;
}
