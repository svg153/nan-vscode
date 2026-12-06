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

export class Profiler {
  private entries: ProfileEntry[] = [];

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