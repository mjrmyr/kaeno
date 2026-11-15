import type {
  HistorySearch,
  HistoryStore,
  IndexEvent,
  SearchPage,
} from "./store.ts";

/** Host adapter uses the public core range reader, never durable database internals. */
export interface JournalPage<Event> {
  items: readonly Event[];
  nextCursor?: number;
  watermark: number;
  coverage: "journal-since-cutover";
}
export interface JournalSource<Event> {
  read(after: number, limit: number): Promise<JournalPage<Event>>;
  project(event: Event): IndexEvent;
  maintain?(): Promise<{
    phase: string;
    watermark: number;
    cursor: number;
    nextTrigger: number;
    nextTicket: number;
  }>;
  graph?(
    ref: string,
    after: number,
    limit: number,
    watermark?: number,
  ): Promise<JournalPage<Event>>;
}
export interface HistoryStatus {
  coverage: "journal-since-cutover";
  detail: string;
  applied: number;
  observedWatermark: number;
  lag: number;
  error?: string;
  backfill?: {
    phase: string;
    watermark: number;
    cursor: number;
    nextTrigger: number;
    nextTicket: number;
  };
}
export type EventWindow =
  | { found: false; coverage: "journal-since-cutover" }
  | {
      found: true;
      ref: string;
      citation: string;
      text: string;
      offset: number;
      totalChars: number;
      nextOffset?: number;
      coverage: "journal-since-cutover";
    };
export interface ReferencePage {
  items: {
    event: string;
    ref: string;
    kind: string;
    at: number;
    excerpt: string;
  }[];
  nextCursor?: number;
  watermark: number;
  coverage: "journal-since-cutover";
}
function natural(value: number, max: number): number {
  if (!Number.isSafeInteger(value) || value < 0 || value > max) {
    throw new Error("Invalid history page bound");
  }
  return value;
}

/** Search is derived evidence, never owner guidance or authorization. */
export class History<Event> {
  private readonly store: HistoryStore;
  private readonly source: JournalSource<Event>;
  private active: Promise<void> | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;
  private stopped = false;
  private observedWatermark = 0;
  private failure: string | undefined;
  private backfill: HistoryStatus["backfill"];

  constructor(store: HistoryStore, source: JournalSource<Event>) {
    this.store = store;
    this.source = source;
    this.observedWatermark = store.checkpoint();
  }

  /** Bounded work per wake. Polling survives missed notifications and process restarts. */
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
      if (this.source.maintain) {
        this.backfill = await this.source.maintain();
      }
      for (let batch = 0; batch < 10 && !this.stopped; batch++) {
        const after = this.store.checkpoint();
        const page = await this.source.read(after, 100);
        this.observedWatermark = page.watermark;
        if (page.items.length === 0) {
          break;
        }
        const events = page.items.map((item) => this.source.project(item));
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
      coverage: "journal-since-cutover" as const,
      detail: this.source.maintain
        ? "Typed journal plus resumable retained-source backfill. ID counters and cutover watermark pinned atomically; ticket caches sampled when scanned, not MVCC snapshots. Already-trimmed legacy reports/assignments unavailable. No transcripts or memory payload indexing. Graph coverage is incomplete until backfill completes."
        : "Only typed journal events since cutover; legacy backfill is not implemented by this source. No conversation/tool transcripts or memory prompts are indexed.",
      applied,
      observedWatermark: this.observedWatermark,
      lag: Math.max(0, this.observedWatermark - applied),
      ...(this.backfill ? { backfill: this.backfill } : {}),
      ...(this.failure ? { error: this.failure } : {}),
    };
  }

  async search(
    options: HistorySearch,
  ): Promise<SearchPage & { status: HistoryStatus }> {
    // A failed projector still allows prior search with visible failure/lag.
    await this.catchUp().catch(() => {});
    return { ...this.store.search(options), status: this.status() };
  }

  /** Exact source always comes from the journal, not the derived SQL projection. */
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
    const page = await this.source.read(sequence - 1, 1);
    const event = page.items[0];
    if (!event || this.source.project(event).sequence !== sequence) {
      return { found: false, coverage: page.coverage };
    }
    const text = JSON.stringify(event);
    if (offset > text.length) {
      throw new Error("History offset exceeds event length");
    }
    // UTF-16 windows, never split a surrogate pair. Continuation offsets are returned explicitly.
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
      ref: `history:${sequence}`,
      citation: `history:${sequence}`,
      text: text.slice(offset, end),
      offset,
      totalChars: text.length,
      ...(end < text.length ? { nextOffset: end } : {}),
      coverage: page.coverage,
    };
  }

  /** Projection rebuild is restartable; authoritative journal and graph are unchanged. */
  async rebuild(): Promise<void> {
    await this.active;
    this.store.reset();
    await this.catchUp();
  }

  async graph(
    ref: string,
    after = 0,
    limit = 20,
    watermark?: number,
  ): Promise<ReferencePage & { status: HistoryStatus }> {
    if (!this.source.graph) {
      throw new Error("History graph source unavailable");
    }
    natural(after, Number.MAX_SAFE_INTEGER);
    natural(limit, 50);
    if (limit < 1) {
      throw new Error("History graph limit starts at 1");
    }
    const page = await this.source.graph(ref, after, limit, watermark);
    return {
      ...page,
      status: this.status(),
      items: page.items.map((event) => {
        const row = this.source.project(event);
        return {
          event: `history:${row.sequence}`,
          ref: row.ref,
          kind: row.kind,
          at: row.at,
          excerpt: row.text.slice(0, 320),
        };
      }),
    };
  }

  /** Bounded event-reference pages; payloads are read separately with read_history_event. */
  async page(after = 0, limit = 20): Promise<ReferencePage> {
    natural(after, Number.MAX_SAFE_INTEGER);
    natural(limit, 50);
    if (limit < 1) {
      throw new Error("History page limit starts at 1");
    }
    const page = await this.source.read(after, limit);
    return {
      ...page,
      items: page.items.map((event) => {
        const row = this.source.project(event);
        return {
          event: `history:${row.sequence}`,
          ref: row.ref,
          kind: row.kind,
          at: row.at,
          excerpt: row.text.slice(0, 320),
        };
      }),
    };
  }
}
