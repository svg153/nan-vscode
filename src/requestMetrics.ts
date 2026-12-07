/**
 * Bounded in-memory counters for the per-key request queue and the opt-in
 * failover (#558).
 *
 * Both behaviours are invisible today: a user who feels "it is slow" cannot tell
 * whether the request waited for a slot, was retried, or hopped to another
 * profile. Only structural values are kept — durations and counts — so nothing
 * here can leak a key, a URL or message text.
 */

/** Samples kept per window; older ones are dropped so memory stays bounded. */
export const MAX_METRIC_SAMPLES = 200;

export interface QueueSummary {
  readonly samples: number;
  /** Milliseconds a request waited for a slot; absent when nothing waited. */
  readonly p50Ms?: number;
  readonly p95Ms?: number;
  readonly maxMs?: number;
}

export interface FailoverSummary {
  readonly hops: number;
  /** Profile ids involved, in hop order; ids only, never keys. */
  readonly profileIds: readonly string[];
}

/**
 * Fixed-window sample buffer. Percentiles use nearest-rank on the sorted copy,
 * which is exact for the sample sizes involved and needs no interpolation.
 */
export class RequestMetrics {
  private readonly waits: number[] = [];
  private hops = 0;
  private readonly hopProfiles: string[] = [];

  recordQueueWait(waitedMs: number): void {
    if (!Number.isFinite(waitedMs) || waitedMs < 0) {
      return;
    }
    this.waits.push(Math.round(waitedMs));
    if (this.waits.length > MAX_METRIC_SAMPLES) {
      this.waits.shift();
    }
  }

  recordFailoverHop(toProfileId: string | undefined): void {
    this.hops += 1;
    if (toProfileId && toProfileId.trim()) {
      const id = toProfileId.trim();
      this.hopProfiles.push(id);
      if (this.hopProfiles.length > MAX_METRIC_SAMPLES) {
        this.hopProfiles.shift();
      }
    }
  }

  queueSummary(): QueueSummary {
    if (this.waits.length === 0) {
      return { samples: 0 };
    }
    // oxlint-disable-next-line unicorn/no-array-sort
    const sorted = [...this.waits].sort((a, b) => a - b);
    return {
      samples: sorted.length,
      p50Ms: percentile(sorted, 50),
      p95Ms: percentile(sorted, 95),
      maxMs: sorted[sorted.length - 1],
    };
  }

  failoverSummary(): FailoverSummary {
    return { hops: this.hops, profileIds: [...this.hopProfiles] };
  }

  /** Exposed for tests and for `resetCounters`-style callers. */
  reset(): void {
    this.waits.length = 0;
    this.hops = 0;
    this.hopProfiles.length = 0;
  }
}

/** Nearest-rank percentile on an ascending array. */
function percentile(sorted: readonly number[], rank: number): number {
  if (sorted.length === 0) {
    return 0;
  }
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((rank / 100) * sorted.length) - 1));
  return sorted[index] as number;
}

/** Report lines for the diagnostics document; empty when nothing happened. */
export function describeRequestMetrics(
  queue: QueueSummary,
  failoverSummary: FailoverSummary,
  failoverEnabled: boolean,
): string[] {
  const lines: string[] = [];
  if (queue.samples > 0) {
    lines.push(
      `- Per-key queue: ${queue.samples} request${queue.samples === 1 ? "" : "s"} waited` +
        ` (p50 ${queue.p50Ms}ms, p95 ${queue.p95Ms}ms, max ${queue.maxMs}ms)`,
    );
  } else {
    lines.push("- Per-key queue: no request had to wait for a slot");
  }
  if (failoverSummary.hops > 0) {
    const profiles = failoverSummary.profileIds.length > 0 ? ` (to: ${failoverSummary.profileIds.join(", ")})` : "";
    lines.push(`- Failover: ${failoverSummary.hops} hop${failoverSummary.hops === 1 ? "" : "s"}${profiles}`);
  } else if (failoverEnabled) {
    lines.push("- Failover: enabled, no hop has happened");
  }
  return lines;
}
