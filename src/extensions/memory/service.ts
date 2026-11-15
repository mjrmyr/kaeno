import type { MemoryQuery, MemoryPage, MemoryWindow } from "./memory.ts";
import type { MemoryStore } from "./store.ts";

/** Authenticated owner API operations; no extension types cross into channels. */
export class Memory {
  private readonly store: MemoryStore;
  constructor(store: MemoryStore) {
    this.store = store;
  }
  list(query?: MemoryQuery): MemoryPage {
    return this.store.list(query);
  }
  search(text: string, query?: MemoryQuery): MemoryPage {
    return this.store.search(text, query);
  }
  get(
    id: string,
    offset?: number,
    maxChars?: number,
    version?: number,
  ): MemoryWindow | undefined {
    return this.store.read(id, offset, maxChars, version);
  }
  update(
    id: string,
    content: {
      title?: string;
      text: string;
      alwaysActive?: boolean;
      expectedVersion: number;
    },
  ): boolean {
    return this.store.update(id, content);
  }
  remove(id: string): boolean {
    return this.store.forget(id);
  }
}
