import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";

const sourceSchema = z.string().regex(/^[a-z0-9-]{1,40}$/);
const inputSchema = z.object({ secret: z.string().min(32).max(1024) }).strict();

export class WebhookSecretStore {
  private readonly database: DatabaseSync;
  constructor(database: DatabaseSync) {
    this.database = database;
    database.exec(`CREATE TABLE IF NOT EXISTS webhook_secrets (
      source TEXT PRIMARY KEY,
      secret TEXT NOT NULL
    ) STRICT`);
  }

  describe(): string[] {
    return this.database
      .prepare("SELECT source FROM webhook_secrets ORDER BY source")
      .all()
      .map((row) => z.object({ source: z.string() }).parse(row).source);
  }

  get(source: string): string | undefined {
    const row = this.database
      .prepare("SELECT secret FROM webhook_secrets WHERE source = ?")
      .get(source);
    return row ? z.object({ secret: z.string() }).parse(row).secret : undefined;
  }

  put(source: string, input: unknown): { source: string } {
    const name = sourceSchema.parse(source);
    const { secret } = inputSchema.parse(input);
    this.database
      .prepare(
        `INSERT INTO webhook_secrets (source, secret) VALUES (?, ?)
         ON CONFLICT(source) DO UPDATE SET secret = excluded.secret`,
      )
      .run(name, secret);
    return { source: name };
  }

  remove(source: string): boolean {
    return (
      this.database
        .prepare("DELETE FROM webhook_secrets WHERE source = ?")
        .run(source).changes > 0
    );
  }
}
