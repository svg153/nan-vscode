import assert from "node:assert/strict";
import test from "node:test";
import { MAX_METRIC_SAMPLES, RequestMetrics, describeRequestMetrics } from "../src/requestMetrics";

test("an untouched tracker reports nothing recorded (#558)", () => {
  const metrics = new RequestMetrics();
  assert.deepEqual(metrics.queueSummary(), { samples: 0 });
  assert.deepEqual(metrics.failoverSummary(), { hops: 0, profileIds: [] });
});

test("queue percentiles use nearest rank on the sorted samples (#558)", () => {
  const metrics = new RequestMetrics();
  for (const value of [10, 20, 30, 40, 50, 60, 70, 80, 90, 100]) {
    metrics.recordQueueWait(value);
  }
  const summary = metrics.queueSummary();
  assert.equal(summary.samples, 10);
  assert.equal(summary.p50Ms, 50);
  assert.equal(summary.p95Ms, 100);
  assert.equal(summary.maxMs, 100);
});

test("a single wait reports the same value for every percentile (#558)", () => {
  const metrics = new RequestMetrics();
  metrics.recordQueueWait(37);
  assert.deepEqual(metrics.queueSummary(), { samples: 1, p50Ms: 37, p95Ms: 37, maxMs: 37 });
});

test("negative and non-finite waits are ignored (#558)", () => {
  const metrics = new RequestMetrics();
  metrics.recordQueueWait(-5);
  metrics.recordQueueWait(Number.NaN);
  metrics.recordQueueWait(Number.POSITIVE_INFINITY);
  assert.equal(metrics.queueSummary().samples, 0);
});

test("the sample buffer stays bounded (#558)", () => {
  const metrics = new RequestMetrics();
  for (let index = 0; index < MAX_METRIC_SAMPLES + 50; index += 1) {
    metrics.recordQueueWait(index);
  }
  const summary = metrics.queueSummary();
  assert.equal(summary.samples, MAX_METRIC_SAMPLES);
  assert.equal(summary.maxMs, MAX_METRIC_SAMPLES + 49, "the newest sample is kept");
});

test("failover hops count and keep only profile ids (#558)", () => {
  const metrics = new RequestMetrics();
  metrics.recordFailoverHop("work");
  metrics.recordFailoverHop("home");
  metrics.recordFailoverHop(undefined);
  assert.deepEqual(metrics.failoverSummary(), { hops: 3, profileIds: ["work", "home"] });
});

test("describeRequestMetrics explains the quiet case and the busy case (#558)", () => {
  const quiet = describeRequestMetrics({ samples: 0 }, { hops: 0, profileIds: [] }, false);
  assert.deepEqual(quiet, ["- Per-key queue: no request had to wait for a slot"]);

  const busy = describeRequestMetrics(
    { samples: 3, p50Ms: 20, p95Ms: 90, maxMs: 120 },
    { hops: 2, profileIds: ["work", "home"] },
    true,
  );
  assert.match(busy[0] ?? "", /3 requests waited \(p50 20ms, p95 90ms, max 120ms\)/);
  assert.match(busy[1] ?? "", /2 hops \(to: work, home\)/);
});

test("describeRequestMetrics reports an enabled failover with no hop (#558)", () => {
  const lines = describeRequestMetrics({ samples: 0 }, { hops: 0, profileIds: [] }, true);
  assert.deepEqual(lines[1], "- Failover: enabled, no hop has happened");
});

test("reset clears every counter (#558)", () => {
  const metrics = new RequestMetrics();
  metrics.recordQueueWait(10);
  metrics.recordFailoverHop("work");
  metrics.reset();
  assert.deepEqual(metrics.queueSummary(), { samples: 0 });
  assert.deepEqual(metrics.failoverSummary(), { hops: 0, profileIds: [] });
});