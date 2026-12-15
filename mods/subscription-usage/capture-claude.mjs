import { readFileSync, renameSync, writeFileSync, rmSync } from "node:fs";
import { claudeQuotas } from "./quotas.mjs";

const target = process.argv[2];
if (!target) process.exit(1);
const incoming = claudeQuotas(JSON.parse(readFileSync(0, "utf8")));
if (!incoming.length) process.exit(0);

const temp = `${target}.${process.pid}.tmp`;
try {
  let previous;
  try {
    previous = JSON.parse(readFileSync(target, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT" && !(error instanceof SyntaxError)) throw error;
  }
  const now = Date.now();
  const windows = new Map((previous?.rows ?? []).map(row => [row.label, row]));
  // shortcut: a status-line repaint can replay an older window; use a live account API when Claude exposes one.
  for (const row of incoming) {
    const current = windows.get(row.label);
    if (row.reset && row.reset <= now) continue;
    if (JSON.stringify(row) === JSON.stringify(current?.quota)) continue;
    if (current?.quota.reset > now && row.reset && row.reset < current.quota.reset) continue;
    windows.set(row.label, { label: row.label, quota: row, checkedAt: now });
  }
  const rows = [...windows.values()];
  if (rows.length && JSON.stringify(previous?.rows) !== JSON.stringify(rows)) {
    writeFileSync(temp, JSON.stringify({ rows }), { flag: "wx", mode: 0o600 });
    renameSync(temp, target);
  }
} finally {
  rmSync(temp, { force: true });
}
