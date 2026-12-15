import { View, div, svg } from "gpui-kit";
import { Button, Link, h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec, layout, props, readTextFile, run, shared, theme, window } from "herdr";
import { remaining } from "./quotas.mjs";

const providers = [
  ["codex", "Codex", "https://chatgpt.com/codex/settings/usage"],
  ["claude", "Claude", "https://claude.ai/settings/usage"],
  ["copilot", "GitHub Copilot", "https://github.com/settings/billing/ai-usage"],
  ["antigravity", "Google Antigravity", "https://antigravity.google/docs/cli/commands/usage/"],
];
const defaultCommands = { node: "node", codex: "codex", antigravity: "agy" };
const refreshInterval = 5 * 60 * 1000;
const sidebarWidth = () => layout()?.children?.find(child => child.id === "sidebar")?.size?.px ?? 268;
const isNarrow = () => sidebarWidth() < 160;
const chevron = (open) => svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(10).flex_none();
const timestamp = time => new Date(time).toISOString().slice(5, 16).replace("T", " ") + " UTC";

function ageLabel(time, now) {
  const age = Math.max(0, Math.floor((now - time) / 60000));
  return age < 1 ? "just now" : age < 60 ? `${age}m ago`
    : age < 1440 ? `${Math.floor(age / 60)}h ago` : `${Math.floor(age / 1440)}d ago`;
}

export default class SubscriptionUsage extends View {
  init(_props, cx) {
    this.results = {};
    this.pending = new Set();
    this.failures = {};
    this.open = localStorage.getItem("open") !== "false";
    this.lastRefresh = 0;
    this.now = Date.now();
    if (checking()) return;
    cx.timer.every(15000, cx => {
      const narrow = isNarrow();
      if (narrow !== this.narrow) this.resize(narrow);
      if (!this.open || narrow || !window()?.visible) return;
      this.now = Date.now();
      if (this.now >= this.lastRefresh + refreshInterval) this.refresh(cx);
      else this.refreshClaude(cx);
    });
    this.resize(isNarrow());
    if (this.open && !this.narrow && window()?.visible) this.refresh(cx);
  }

  resize(narrow = isNarrow()) {
    this.narrow = narrow;
    run("layout.resize", { id: "subscription-usage", px: narrow || !this.open ? 30 : this.selected ? 245 : 142 });
  }

  toggle(cx) {
    if (isNarrow()) {
      run("layout.resize", { id: "sidebar", px: shared("sidebar.width") ?? 268 });
      this.open = true;
      this.resize(false);
    } else {
      this.open = !this.open;
      this.selected = undefined;
      this.resize();
    }
    localStorage.setItem("open", String(this.open));
    if (this.open) this.refresh(cx);
    cx.notify();
  }

  refreshClaude(cx) {
    if (this.pending.has("claude")) return;
    this.pending.add("claude");
    cx.spawn(async cx => {
      try {
        const raw = await readTextFile(`${appHome()}/data/claude-subscription-usage.json`);
        const snapshot = raw ? JSON.parse(raw) : undefined;
        this.results.claude = snapshot ? {
          rows: snapshot.rows.map(({ quota, checkedAt }) => ({ ...quota, checkedAt })),
        } : undefined;
        delete this.failures.claude;
      } catch {
        this.failures.claude = "Snapshot unavailable";
      } finally {
        this.pending.delete("claude");
        cx.notify();
      }
    });
  }

  refresh(cx) {
    if (this.pending.size && [...this.pending].some(id => id !== "claude")) return;
    this.pending.add("commands");
    this.lastRefresh = this.now = Date.now();
    this.refreshClaude(cx);
    cx.spawn(async cx => {
      let local;
      try {
        const raw = await readTextFile(`${appHome()}/subscription-usage.json`);
        if (raw) local = JSON.parse(raw);
      } catch {}
      const commands = { ...defaultCommands, ...props()?.commands };
      for (const key of Object.keys(defaultCommands)) {
        if (typeof local?.[key] === "string" && local[key].trim()) commands[key] = local[key];
      }
      this.pending.delete("commands");
      this.refreshProviders(cx, commands);
    });
  }

  refreshProviders(cx, commands) {
    for (const [id] of providers) {
      if (id === "claude") continue;
      this.pending.add(id);
      cx.spawn(async cx => {
        try {
          const result = await exec(commands.node,
            [`${appHome()}/mods/subscription-usage/read-usage.mjs`, id, commands[id] ?? id],
            { timeout: 22000 });
          if (result.code !== 0) throw new Error();
          const response = JSON.parse(result.stdout);
          if (!response.rows?.length) {
            const status = response.status || "Limits unavailable";
            if (status.startsWith("Sign in") || status.endsWith("required")) delete this.results[id];
            this.failures[id] = status;
          } else {
            this.results[id] = { ...response, checkedAt: Date.now() };
            delete this.failures[id];
          }
        } catch {
          this.failures[id] = "Refresh unavailable";
        } finally {
          this.pending.delete(id);
          this.now = Date.now();
          cx.notify();
        }
      });
    }
    cx.notify();
  }

  details(id, link, t) {
    const data = this.results[id];
    const failure = this.failures[id];
    const box = v_flex().flex_none().gap(4).px(10).py(4);
    if (failure) box.child(div().text_color(t.muted).child(failure));
    if (data?.plan) box.child(div().text_color(t.muted).child(`Plan · ${data.plan}`));
    for (const [index, quota] of (data?.rows ?? []).entries()) {
      const expired = quota.reset && quota.reset <= this.now;
      const lastSeen = quota.checkedAt ? `Last seen ${ageLabel(quota.checkedAt, this.now)}` : "";
      box.child(v_flex().id(`${id}-quota-${index}`).gap(1)
        .child(div().text_color(t.foreground).child(quota.label))
        .child(div().text_color(t.muted).child(
          remaining(quota, this.now) + (quota.reset && !expired ? ` · Resets ${timestamp(quota.reset)}` : "")))
        .when(Boolean(lastSeen), el => el.child(div().text_color(t.dim).tooltip(timestamp(quota.checkedAt)).child(lastSeen))));
    }
    if (data?.checkedAt) {
      const freshness = failure ? "Stale · Checked" : "Checked";
      box.child(div().text_color(t.dim).tooltip(timestamp(data.checkedAt)).child(`${freshness} ${ageLabel(data.checkedAt, this.now)}`));
    }
    return box.child(Link.new(`${id}-usage-link`).href(link).child(id === "antigravity" ? "About agy usage" : "Open provider usage"));
  }

  render() {
    const t = theme();
    const narrow = isNarrow();
    const open = this.open && !narrow;
    const box = v_flex().size_full().min_h(0).border_t(1).border_color(t.border).text_size(11.5);
    const header = Button.new("usage-section").h(28).min_w(0).px(8).flex_1().gap(5).justify_start()
      .tooltip(open ? "Collapse subscription usage" : "Show subscription usage")
      .on_click((_, cx) => this.toggle(cx))
      .child(chevron(open)).child("Usage");
    const refreshing = [...this.pending].some(id => id !== "claude");
    box.child(h_flex().flex_none().px(4).items_center().child(header)
      .when(open, el => el.child(Button.new("usage-refresh").h(25).px(8)
        .disabled(refreshing).tooltip("Refresh subscription usage")
        .on_click((_, cx) => this.refresh(cx)).child(refreshing ? "Checking…" : "Refresh"))));
    if (!open) return box;
    const list = v_flex().flex_1().min_h(0).px(4).overflow_y_scrollbar();
    for (const [id, label, link] of providers) {
      const data = this.results[id];
      const expanded = this.selected === id;
      const currentRows = data?.rows?.filter(row => !row.reset || row.reset > this.now) ?? [];
      const current = currentRows.find(row => !row.unlimited) ?? currentRows[0];
      const summary = current
        ? `${this.failures[id] ? "Stale · " : id === "claude" ? "Last · " : ""}${remaining(current, this.now)}`
        : this.pending.has(id) ? "Checking…" : this.failures[id] || (data?.rows?.length
          ? "Awaiting new reading" : id === "claude" ? "Waiting for activity" : data ? "Limits unavailable" : "—");
      list.child(Button.new(`usage-${id}`).h(25).w_full().min_w(0).px(8).gap(5).justify_start()
        .tooltip(`${label} · ${summary}`)
        .on_click((_, cx) => { this.selected = expanded ? undefined : id; this.resize(); cx.notify(); })
        .child(chevron(expanded))
        .child(div().flex_1().min_w(0).truncate().child(label))
        .child(div().max_w(110).truncate().text_color(t.muted).child(summary)));
      if (expanded) list.child(this.details(id, link, t));
    }
    return box.child(list);
  }
}
