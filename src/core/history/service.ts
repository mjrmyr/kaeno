import { references, type HistoryEvent, type HistoryPage } from "./journal.ts";
import type {
  HistorySearch,
  HistoryStore,
  IndexEvent,
  SearchPage,
} from "./store.ts";

export type JournalReader = (
  after: number,
  limit: number,
) => Promise<HistoryPage>;
export function indexEventOf(event: HistoryEvent): IndexEvent {
  return {
    sequence: event.sequence,
    at: event.at,
    kind: event.payload.kind,
    refs: references(event.payload),
    text: JSON.stringify(event.payload),
  };
}
export interface HistoryStatus {
  applied: number;
  observedWatermark: number;
  lag: number;
  error?: string;
}
export type EventWindow =
  | { found: false }
  | {
      found: true;
      citation: string;
      text: string;
      offset: number;
      totalChars: number;
      nextOffset?: number;
    };
export interface ReferencePage {
  items: {
    event: string;
    refs: readonly string[];
    kind: string;
    at: number;
    excerpt: string;
  }[];
  nextCursor?: number;
  watermark: number;
}
function natural(value: number, max: number): number {
  if (!Number.isSafeInteger(value) || value < 0 || value > max) {
    throw new Error("Invalid history page bound");
  }
  return value;
}

export class History {
  private readonly store: HistoryStore;
  private readonly journal: JournalReader;
  private active: Promise<void> | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;
  private stopped = false;
  private observedWatermark = 0;
  private failure: string | undefined;

  constructor(store: HistoryStore, journal: JournalReader) {
    this.store = store;
    this.journal = journal;
    this.observedWatermark = store.checkpoint();
  }

  catchUp(): Promise<void> {
    if (this.active) {
      return this.active;
    }
    this.active = this.pump().finally(() => {
      this.active = undefined;
    });
    return this.active;
  }

  private async pump(): Promise<void> {
    try {
      for (let batch = 0; batch < 10 && !this.stopped; batch++) {
        const page = await this.journal(this.store.checkpoint(), 100);
        this.observedWatermark = page.watermark;
        const events = page.items.map(indexEventOf);
        const last = events.at(-1);
        if (!last) {
          break;
        }
        this.store.apply(events, last.sequence);
        if (this.store.checkpoint() >= page.watermark) {
          break;
        }
      }
      this.failure = undefined;
    } catch (error) {
      this.failure =
        error instanceof Error
          ? error.message.slice(0, 500)
          : "History projection failed";
      throw error;
    }
  }

  start(onError: (error: unknown) => void, intervalMs = 1000): void {
    if (this.timer) {
      return;
    }
    this.stopped = false;
    const tick = () => {
      void this.catchUp().catch(onError);
    };
    this.timer = setInterval(tick, intervalMs);
    this.timer.unref();
    tick();
  }

  async close(): Promise<void> {
    this.stopped = true;
    if (this.timer) {
      clearInterval(this.timer);
    }
    this.timer = undefined;
    await this.active?.catch(() => {});
  }

  status(): HistoryStatus {
    const applied = this.store.checkpoint();
    return {
      applied,
      observedWatermark: this.observedWatermark,
      lag: Math.max(0, this.observedWatermark - applied),
      ...(this.failure ? { error: this.failure } : {}),
    };
  }

  async search(
    options: HistorySearch,
  ): Promise<SearchPage & { status: HistoryStatus }> {
    await this.catchUp().catch(() => {});
    return { ...this.store.search(options), status: this.status() };
  }

  async read(
    sequence: number,
    offset = 0,
    maxChars = 4000,
  ): Promise<EventWindow> {
    natural(sequence, Number.MAX_SAFE_INTEGER);
    if (sequence === 0) {
      throw new Error("History sequence starts at 1");
    }
    natural(offset, Number.MAX_SAFE_INTEGER);
    natural(maxChars, 8000);
    if (maxChars < 2) {
      throw new Error("History maxChars must be at least 2");
    }
    const page = await this.journal(sequence - 1, 1);
    const event = page.items[0];
    if (!event || event.sequence !== sequence) {
      return { found: false };
    }
    const text = JSON.stringify(event);
    if (offset > text.length) {
      throw new Error("History offset exceeds event length");
    }
    if (
      offset > 0 &&
      /[\uDC00-\uDFFF]/u.test(text.charAt(offset)) &&
      /[\uD800-\uDBFF]/u.test(text.charAt(offset - 1))
    ) {
      throw new Error("History offset splits a surrogate pair");
    }
    let end = Math.min(text.length, offset + maxChars);
    if (
      end < text.length &&
      /[\uD800-\uDBFF]/u.test(text.charAt(end - 1)) &&
      /[\uDC00-\uDFFF]/u.test(text.charAt(end))
    ) {
      end--;
    }
    return {
      found: true,
      citation: `history:${sequence}`,
      text: text.slice(offset, end),
      offset,
      totalChars: text.length,
      ...(end < text.length ? { nextOffset: end } : {}),
    };
  }

  async page(after = 0, limit = 20): Promise<ReferencePage> {
    natural(after, Number.MAX_SAFE_INTEGER);
    natural(limit, 50);
    if (limit < 1) {
      throw new Error("History page limit starts at 1");
    }
    return this.references(await this.journal(after, limit));
  }

  private references(page: HistoryPage): ReferencePage {
    return {
      ...page,
      items: page.items.map((event) => {
        const row = indexEventOf(event);
        return {
          event: `history:${row.sequence}`,
          refs: row.refs,
          kind: row.kind,
          at: row.at,
          excerpt: row.text.slice(0, 320),
        };
      }),
    };
  }
}
