/**
 * Lightweight profiler for tracking per-request latency and token usage.
 * Tracks a sliding window of the most recent requests.
 */

export interface ProfileEntry {
  readonly modelId: string;
  readonly requestLatencyMs: number;
  readonly firstTokenMs: number;
  readonly totalMs: number;
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly timestamp: number;
}

const MAX_ENTRIES = 20;

/** `globalState` key holding the persisted profiler window. */
export const PROFILER_STORAGE_KEY = "nanBuilders.profilerEntries";

/** Structural subset of `vscode.Memento` used to persist the profiler window. */
export interface ProfilerMemento {
  get<T>(key: string): T | undefined;
  update(key: string, value: unknown): Thenable<void>;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/**
 * Validates a persisted entry. Entries carry only timings, token counts and
 * the model id — never prompt/response content — so persisting them is safe.
 */
function isValidEntry(value: unknown): value is ProfileEntry {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const entry = value as Record<string, unknown>;
  return (
    typeof entry.modelId === "string" &&
    entry.modelId.length > 0 &&
    isFiniteNumber(entry.requestLatencyMs) &&
    isFiniteNumber(entry.firstTokenMs) &&
    isFiniteNumber(entry.totalMs) &&
    isFiniteNumber(entry.promptTokens) &&
    isFiniteNumber(entry.completionTokens) &&
    isFiniteNumber(entry.timestamp)
  );
}

/** Parse a persisted value into a bounded list of valid entries. */
export function parseProfileEntries(raw: unknown): ProfileEntry[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw
    .filter(isValidEntry)
    .slice(0, MAX_ENTRIES)
    // Project onto known fields only: never carry unknown (potentially
    // content-bearing) properties from storage back into the window.
    .map((entry) => ({
      modelId: entry.modelId,
      requestLatencyMs: entry.requestLatencyMs,
      firstTokenMs: entry.firstTokenMs,
      totalMs: entry.totalMs,
      promptTokens: entry.promptTokens,
      completionTokens: entry.completionTokens,
      timestamp: entry.timestamp,
    }));
}

/** One latency phase across the window: min / avg / p95 (nearest-rank). */
export interface PhaseTrend {
  readonly phase: "request" | "firstToken" | "total";
  readonly count: number;
  readonly min: number;
  readonly avg: number;
  readonly p95: number;
}

function trendFor(samples: readonly number[]): { count: number; min: number; avg: number; p95: number } | undefined {
  if (samples.length === 0) {
    return undefined;
  }
  // oxlint-disable-next-line unicorn/no-array-sort -- sorting a private copy, never shared
  const sorted = [...samples].sort((a: number, b: number) => a - b);
  const sum = sorted.reduce((acc, value) => acc + value, 0);
  const p95Index = Math.max(0, Math.ceil(0.95 * sorted.length) - 1);
  return {
    count: sorted.length,
    min: sorted[0],
    avg: Math.round(sum / sorted.length),
    p95: sorted[p95Index],
  };
}

/** Compute min/avg/p95 trends per phase for the given entries. */
export function computeTrends(entries: readonly ProfileEntry[]): PhaseTrend[] {
  const request = trendFor(entries.map((e) => e.requestLatencyMs));
  // firstTokenMs < 0 marks "no text token"; exclude from the trend math.
  const firstToken = trendFor(entries.filter((e) => e.firstTokenMs >= 0).map((e) => e.firstTokenMs));
  const total = trendFor(entries.map((e) => e.totalMs));
  const trends: PhaseTrend[] = [];
  if (request) {
    trends.push({ phase: "request", ...request });
  }
  if (firstToken) {
    trends.push({ phase: "firstToken", ...firstToken });
  }
  if (total) {
    trends.push({ phase: "total", ...total });
  }
  return trends;
}

export class Profiler {
  private entries: ProfileEntry[];

  constructor(private readonly storage?: ProfilerMemento) {
    this.entries = storage ? parseProfileEntries(storage.get<unknown>(PROFILER_STORAGE_KEY)) : [];
  }

  private persist(): void {
    if (!this.storage) {
      return;
    }
    void this.storage.update(PROFILER_STORAGE_KEY, this.entries);
  }

  /** Record a completed request. Call this after the stream finishes. */
  record(
    modelId: string,
    requestLatencyMs: number,
    firstTokenMs: number,
    totalMs: number,
    promptTokens: number,
    completionTokens: number,
  ): void {
    this.entries.unshift({
      modelId,
      requestLatencyMs,
      firstTokenMs,
      totalMs,
      promptTokens,
      completionTokens,
      timestamp: Date.now(),
    });
    if (this.entries.length > MAX_ENTRIES) {
      this.entries.length = MAX_ENTRIES;
    }
    this.persist();
  }

  /** Get all recorded entries, most recent first. */
  getEntries(): readonly ProfileEntry[] {
    return this.entries;
  }

  /** Get aggregate stats for the current window. */
  getStats(): {
    requestCount: number;
    totalPromptTokens: number;
    totalCompletionTokens: number;
    avgRequestLatencyMs: number;
    avgFirstTokenMs: number;
    avgTotalMs: number;
    minRequestLatencyMs: number;
    maxRequestLatencyMs: number;
    minTotalMs: number;
    maxTotalMs: number;
  } {
    if (this.entries.length === 0) {
      return {
        requestCount: 0,
        totalPromptTokens: 0,
        totalCompletionTokens: 0,
        avgRequestLatencyMs: 0,
        avgFirstTokenMs: 0,
        avgTotalMs: 0,
        minRequestLatencyMs: 0,
        maxRequestLatencyMs: 0,
        minTotalMs: 0,
        maxTotalMs: 0,
      };
    }
    let totalPrompt = 0;
    let totalCompletion = 0;
    let sumRequest = 0;
    let sumFirst = 0;
        let firstCount = 0;
    let sumTotal = 0;
    let minRequest = Infinity;
    let maxRequest = 0;
    let minTotal = Infinity;
    let maxTotal = 0;
    for (const e of this.entries) {
      totalPrompt += e.promptTokens;
      totalCompletion += e.completionTokens;
      sumRequest += e.requestLatencyMs;
      sumTotal += e.totalMs;
      minRequest = Math.min(minRequest, e.requestLatencyMs);
      maxRequest = Math.max(maxRequest, e.requestLatencyMs);
      minTotal = Math.min(minTotal, e.totalMs);
      maxTotal = Math.max(maxTotal, e.totalMs);
          if (e.firstTokenMs >= 0) {
            sumFirst += e.firstTokenMs;
            firstCount += 1;
          }
    }
    const n = this.entries.length;
    return {
      requestCount: n,
      totalPromptTokens: totalPrompt,
      totalCompletionTokens: totalCompletion,
      avgRequestLatencyMs: Math.round(sumRequest / n),
          avgFirstTokenMs: firstCount > 0 ? Math.round(sumFirst / firstCount) : -1,
      avgTotalMs: Math.round(sumTotal / n),
      minRequestLatencyMs: minRequest,
      maxRequestLatencyMs: maxRequest,
      minTotalMs: minTotal,
      maxTotalMs: maxTotal,
    };
  }

  /** Clear all recorded entries. */
  clear(): void {
    this.entries = [];
    this.persist();
  }
}

/**
 * Aggregate per-model stats for the profiler window.
 */
export function getModelStats(
  entries: readonly ProfileEntry[],
): Map<string, { count: number; avgLatency: number; totalPrompt: number; totalCompletion: number }> {
  const map = new Map<string, { count: number; totalLatency: number; totalPrompt: number; totalCompletion: number }>();
  for (const e of entries) {
    const existing = map.get(e.modelId) ?? { count: 0, totalLatency: 0, totalPrompt: 0, totalCompletion: 0 };
    existing.count += 1;
    existing.totalLatency += e.totalMs;
    existing.totalPrompt += e.promptTokens;
    existing.totalCompletion += e.completionTokens;
    map.set(e.modelId, existing);
  }
  const result = new Map<string, { count: number; avgLatency: number; totalPrompt: number; totalCompletion: number }>();
  for (const [modelId, data] of map) {
    result.set(modelId, {
      count: data.count,
      avgLatency: Math.round(data.totalLatency / data.count),
      totalPrompt: data.totalPrompt,
      totalCompletion: data.totalCompletion,
    });
  }
  return result;
}
