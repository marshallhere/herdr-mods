const number = value => typeof value === "number" && Number.isFinite(value);

function quota(label, { percent, count, unit, unlimited, reset }) {
  const validPercent = number(percent) && percent >= 0 && percent <= 100;
  const validCount = number(count) && count >= 0;
  if (!unlimited && !validPercent && !validCount) return [];
  return [{
    label,
    ...(unlimited ? { unlimited: true } : {
      ...(validPercent ? { percent } : {}),
      ...(validCount ? { count, unit } : {}),
    }),
    ...(number(reset) && reset > 0 ? { reset } : {}),
  }];
}

function windowLabel(minutes) {
  return minutes === 10080 ? "Weekly"
    : minutes === 1440 ? "Daily"
    : minutes === 43200 ? "Monthly"
    : number(minutes) && minutes > 0
      ? (minutes % 60 === 0 ? `${minutes / 60}-hour` : `${minutes}-minute`)
      : "Usage window";
}

export function codexQuotas(data) {
  const groups = Object.entries(data.rateLimitsByLimitId ?? {});
  if (!groups.length && data.rateLimits) groups.push(["codex", data.rateLimits]);
  return groups.flatMap(([id, limit]) => {
    const group = id === "codex" ? "" : `${limit.limitName || id} · `;
    return [limit.primary, limit.secondary].filter(Boolean).flatMap(window =>
      quota(group + windowLabel(window.windowDurationMins), {
        percent: number(window.usedPercent) && 100 - window.usedPercent,
        reset: window.resetsAt * 1000,
      }));
  });
}

export function claudeQuotas(input) {
  return [["five_hour", "5-hour"], ["seven_day", "Weekly"]].flatMap(([key, label]) => {
    const window = input.rate_limits?.[key];
    return window ? quota(label, {
      percent: number(window.used_percentage) && 100 - window.used_percentage,
      reset: window.resets_at * 1000,
    }) : [];
  });
}

const copilotLabels = {
  premium_interactions: "Premium requests",
  ai_credits: "AI credits",
  chat: "Chat",
  completions: "Completions",
};

export function copilotQuotas(data) {
  return Object.entries(data.quotaSnapshots ?? {}).flatMap(([id, limit]) => {
    if (!limit || limit.hasQuota === false) return [];
    const unlimited = limit.entitlementRequests === -1 || limit.isUnlimitedEntitlement === true;
    const tokenBilling = limit.tokenBasedBilling && id === "premium_interactions";
    const count = number(limit.entitlementRequests) && number(limit.usedRequests)
      ? Math.max(0, limit.entitlementRequests - limit.usedRequests) : undefined;
    return quota(tokenBilling ? "Included allowance" : copilotLabels[id] ?? id.replaceAll("_", " "), {
      unlimited, count: tokenBilling ? undefined : count,
      unit: id === "ai_credits" ? "credits" : "requests",
      percent: limit.remainingPercentage,
      reset: Date.parse(limit.resetDate),
    });
  });
}

export function antigravityQuotas(data) {
  return (data.command?.data?.groups ?? []).flatMap(group =>
    (group.buckets ?? []).flatMap(bucket => quota(`${group.name} · ${bucket.window || bucket.name}`, {
      percent: number(bucket.remaining_fraction) && 100 * bucket.remaining_fraction,
      count: bucket.remaining_amount,
      unit: bucket.unit,
      reset: Date.parse(bucket.reset_time),
    })));
}

export function remaining(row, now) {
  if (row.reset && row.reset <= now) return "Awaiting new reading";
  if (row.unlimited) return "Unlimited";
  const percent = row.percent === undefined ? ""
    : row.percent > 0 && row.percent < 0.1 ? "<0.1%"
    : row.percent < 100 && row.percent > 99.9 ? ">99.9%"
    : `${Math.round(row.percent * 10) / 10}%`;
  const count = row.count === undefined ? "" : `${row.count.toLocaleString()}${row.unit ? " " + row.unit : ""}`;
  if (!percent && !count) return "Unknown";
  return `${count || percent}${count && percent ? ` (${percent})` : ""} left`;
}
