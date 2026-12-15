import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { antigravityQuotas, claudeQuotas, codexQuotas, copilotQuotas, remaining } from "./quotas.mjs";

test("Codex preserves zero, ignores a missing limit and labels resets", () => {
  assert.deepEqual(codexQuotas({ rateLimits: { primary: {
    usedPercent: 100, windowDurationMins: 300, resetsAt: 123,
  }, secondary: null } }), [{ label: "5-hour", percent: 0, reset: 123000 }]);
  assert.deepEqual(codexQuotas({}), []);
  assert.equal(remaining({ percent: 0, reset: 123000 }, 123000), "Awaiting new reading");
  assert.equal(remaining({ percent: 0, reset: 123000 }, 122999), "0% left");
});

test("Copilot keeps unlimited and count-based allowances without guessing token-based units", () => {
  assert.deepEqual(copilotQuotas({ quotaSnapshots: {
    chat: { isUnlimitedEntitlement: true, entitlementRequests: 0, remainingPercentage: 100 },
    premium_interactions: { tokenBasedBilling: true, entitlementRequests: 1500, usedRequests: 2, remainingPercentage: 95 },
    completions: { entitlementRequests: 100, usedRequests: 30, remainingPercentage: 70 },
    unknown: { hasQuota: false, remainingPercentage: 0 },
  } }), [
    { label: "Chat", unlimited: true },
    { label: "Included allowance", percent: 95 },
    { label: "Completions", count: 70, percent: 70, unit: "requests" },
  ]);
});

test("Antigravity preserves the reported model group and quota window", () => {
  assert.deepEqual(antigravityQuotas({ command: { data: { groups: [{
    name: "Gemini Models", buckets: [
      { window: "weekly", remaining_fraction: 0, reset_time: "2026-12-22T03:40:43Z" },
      { window: "daily", remaining_amount: 7, unit: "requests" },
      { window: "unknown" },
    ],
  }] } } }), [
    { label: "Gemini Models · weekly", percent: 0, reset: Date.parse("2026-12-22T03:40:43Z") },
    { label: "Gemini Models · daily", count: 7, unit: "requests" },
  ]);
});

test("Claude capture stores only private quota data and retains the age on repaint", () => {
  const temp = mkdtempSync(join(tmpdir(), "herdr-claude-test-"));
  const file = join(temp, "snapshot.json");
  const reset = Math.floor(Date.now() / 1000) + 3600;
  const input = {
    rate_limits: { five_hour: { used_percentage: 50, resets_at: reset } },
    transcript_path: "/private/transcript.jsonl",
  };
  const capture = data => {
    const script = new URL("./capture-claude.mjs", import.meta.url);
    const result = spawnSync(process.execPath, [decodeURIComponent(script.pathname), file], {
      input: JSON.stringify(data),
    });
    assert.equal(result.status, 0, result.stderr.toString());
    return readFileSync(file, "utf8");
  };
  try {
    assert.deepEqual(claudeQuotas({}), []);
    const first = capture(input);
    assert.deepEqual(JSON.parse(first).rows.map(row => row.quota), [{ label: "5-hour", percent: 50, reset: reset * 1000 }]);
    assert.ok(!first.includes("transcript"));
    assert.equal(statSync(file).mode & 0o777, 0o600);
    assert.equal(capture(input), first);
    assert.equal(capture({}), first);
    assert.equal(capture({ rate_limits: { five_hour: { used_percentage: 30, resets_at: reset - 100 } } }), first);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});
