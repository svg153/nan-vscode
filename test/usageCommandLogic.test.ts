import assert from "node:assert/strict";
import test from "node:test";
import type { AccountUsageSnapshot } from "../src/accountUsage";
import {
  buildAccountItems,
  buildCreditsItems,
  buildUsagePickerItems,
  formatLowCreditsWarning,
  usageButtonAction,
  USAGE_LINK_ICON,
  usageLinkForLabel,
  usageLinkItems,
} from "../src/usageCommandLogic";
import { usageLinks } from "../src/usagePresentation";

const REPORT = {
  object: "usage.report" as const,
  startDate: "2026-11-01",
  endDate: "2026-11-20",
  rows: [],
  totals: {
    promptTokens: 300,
    completionTokens: 200,
    totalTokens: 500,
    apiRequests: 5,
    credits: 1.2,
    byModel: [
      {
        model: "m-a",
        promptTokens: 300,
        completionTokens: 200,
        totalTokens: 500,
        apiRequests: 5,
        credits: 1.2,
      },
    ],
  },
  credits: {
    periodStart: "2026-11-01",
    periodEnd: "2026-12-01",
    allowance: 10,
    used: 3,
    remaining: 7,
  },
  allTime: {
    promptTokens: 1000,
    completionTokens: 100,
    totalTokens: 1100,
    apiRequests: 12,
    cachedAt: "2026-11-20",
  },
  hasMore: false,
};

const SNAPSHOT: AccountUsageSnapshot = {
  startDate: "2026-11-01",
  endDate: "2026-11-20",
  fetchedAt: "2026-11-20T10:00:00Z",
  report: REPORT,
};

test("buildUsagePickerItems interleaves sections with separators", () => {
  const items = buildUsagePickerItems({
    accountItems: [{ label: "acct" }],
    quotaItems: [{ label: "quota" }],
    historyItems: [{ label: "hist" }],
  });
  assert.deepEqual(items.slice(0, 7).map((item) => item.label), [
    "acct",
    "Billing posture (local session)",
    "quota",
    "Recent local daily history",
    "hist",
    "Open",
    `${USAGE_LINK_ICON} ${usageLinks()[0].label}`,
  ]);
  assert.deepEqual(
    items.filter((item) => item.separator).map((item) => item.label),
    ["Billing posture (local session)", "Recent local daily history", "Open"],
  );
});

test("buildAccountItems without snapshot explains how to load usage", () => {
  const items = buildAccountItems(undefined, undefined);
  assert.equal(items.length, 1);
  assert.equal(items[0].label, "$(pulse) Account usage");
  assert.match(items[0].detail ?? "", /Not loaded yet/);
});

test("buildAccountItems without snapshot but with error shows the unavailable row only", () => {
  const items = buildAccountItems(undefined, { message: "rate limited", retryAfterSeconds: 30, at: "now" });
  assert.equal(items.length, 1, "the dropped error row must not appear when no snapshot exists");
  assert.equal(items[0].label, "$(warning) Account usage unavailable");
  assert.equal(items[0].detail, "rate limited");
});

test("buildAccountItems renders header, totals, credits, model rows and cutoffs", () => {
  const items = buildAccountItems(SNAPSHOT, undefined);
  assert.equal(items[0].label, "$(pulse) Account usage");
  assert.equal(items[0].description, "2026-11-01 → 2026-11-20");
  assert.match(items[0].detail ?? "", /Window totals: 500 tokens .*5 API requests · fetched 2026-11-20T10:00:00Z/);
  assert.equal(items[1].label, "All-time totals");
  assert.match(items[1].detail ?? "", /cached at 2026-11-20/);
  assert.ok(items.some((item) => item.label === "$(credit-card) Plan credits"));
  assert.ok(items.some((item) => item.label === "$(credit-card) Window credits (calendar month)"));
  assert.ok(items.some((item) => item.label === "  m-a"));
  assert.ok(items.some((item) => item.label === "Daily API-request counts start"));
  assert.ok(items.some((item) => item.label === "Credits billing starts"));
});

test("buildAccountItems includes cached tokens when reported", () => {
  const snapshot: AccountUsageSnapshot = {
    ...SNAPSHOT,
    report: { ...REPORT, totals: { ...REPORT.totals, cachedTokens: 100 } },
  };
  const [header] = buildAccountItems(snapshot, undefined);
  assert.match(header?.detail ?? "", /100 cached/);
});

test("buildAccountItems appends the refresh-failure row when a snapshot exists", () => {
  const items = buildAccountItems(SNAPSHOT, { message: "gateway 502", retryAfterSeconds: 45, at: "now" });
  const failure = items.find((item) => item.label === "$(warning) Last refresh failed");
  assert.match(failure?.detail ?? "", /gateway 502 \(retry after 45s\)/);
});

test("buildAccountItems without error omits retry text", () => {
  const items = buildAccountItems(SNAPSHOT, { message: "no retry hint", at: "now" });
  const failure = items.find((item) => item.label === "$(warning) Last refresh failed");
  assert.equal(failure?.detail, "no retry hint");
});

test("buildAccountItems skips credit rows for token-billed accounts", () => {
  const snapshot: AccountUsageSnapshot = {
    ...SNAPSHOT,
    report: {
      ...REPORT,
      credits: undefined,
      totals: { ...REPORT.totals, credits: undefined, byModel: [{ ...REPORT.totals.byModel[0], credits: undefined }] },
    },
  };
  const items = buildAccountItems(snapshot, undefined);
  assert.equal(items.some((item) => item.label.includes("Plan credits")), false);
  assert.equal(items.some((item) => item.label.includes("Window credits")), false);
});

test("buildCreditsItems is empty without credit data", () => {
  assert.deepEqual(buildCreditsItems(undefined), []);
  assert.deepEqual(buildCreditsItems({}), []);
});

test("buildCreditsItems summarizes allowance, usage, and period", () => {
  const items = buildCreditsItems({ allowance: 10, used: 3, remaining: 7, periodStart: "2026-11-01", periodEnd: "2026-12-01" });
  assert.equal(items.length, 1);
  assert.equal(items[0].label, "$(credit-card) Plan credits");
  assert.equal(items[0].description, "10 allowance");
  assert.match(items[0].detail ?? "", /3 used · 7 remaining · 2026-11-01 → 2026-12-01/);
});

test("buildCreditsItems flags frozen subscriptions", () => {
  const items = buildCreditsItems({ allowance: 10, used: 1, frozen: true, periodEnd: "2026-12-01" });
  assert.equal(items[0].label, "$(warning) Plan credits (frozen)");
  assert.match(items[0].detail ?? "", /refused until the subscription is active again/);
});

test("buildCreditsItems adds the pack expiry row only with pack and expiry", () => {
  const withPack = buildCreditsItems({ allowance: 10, used: 1, packCredits: 5, packExpiresAt: "2999-01-01" });
  assert.equal(withPack.length, 2);
  assert.equal(withPack[1].label, "Credit pack expiry");
  assert.equal(withPack[1].detail, "Pack credits are consumed after the plan allowance runs out.");
  const noExpiry = buildCreditsItems({ allowance: 10, used: 1, packCredits: 5 });
  assert.equal(noExpiry.length, 1);
});

test("buildCreditsItems falls back to renews text and pack summary part", () => {
  const items = buildCreditsItems({ used: 2, periodEnd: "2026-12-01", packCredits: 4 });
  assert.equal(items[0].description, "4 pack");
  assert.match(items[0].detail ?? "", /renews 2026-12-01/);
});

test("usageButtonAction maps icon ids and ignores unknown ones", () => {
  assert.equal(usageButtonAction("refresh"), "refresh");
  assert.equal(usageButtonAction("trash"), "clear");
  assert.equal(usageButtonAction("gear"), "manage");
  assert.equal(usageButtonAction("globe"), "dashboard");
  assert.equal(usageButtonAction("other"), undefined);
});

test("usage link rows round-trip through their labels", () => {
  const items = usageLinkItems();
  assert.equal(items.length, usageLinks().length);
  const first = usageLinks()[0];
  assert.equal(items[0].label, `${USAGE_LINK_ICON} ${first.label}`);
  assert.equal(items[0].detail, first.url);
  assert.deepEqual(usageLinkForLabel(items[0].label), first);
  assert.equal(usageLinkForLabel("no such row"), undefined);
  assert.equal(usageLinkForLabel(undefined), undefined);
});

test("formatLowCreditsWarning rounds the percentage to one decimal", () => {
  assert.equal(
    formatLowCreditsWarning({ remaining: 0.5, allowance: 10, percent: 4.94 }),
    "NaN Builders: only 4.9% of your plan credits remain (0.5 of 10). Agent requests fail once the allowance is used up.",
  );
  assert.match(formatLowCreditsWarning({ remaining: 5, allowance: 100, percent: 5 }), /only 5% of your plan credits/);
});
