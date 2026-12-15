// Based on Herdr 0.1.21 Files and Herdr Editor. Modified for Git status and checkout-scoped Changes.
// A lazy file browser for the focused pane's folder, with bounded read-only previews.
import { View, div, svg } from "gpui-kit";
import { Button, v_flex, h_flex, Editor, EditorState } from "gpui-base";
import { spaces, panes, focused, exec, readTextFile, watchFolder, theme, settings, window, props, setShared, run } from "herdr";
import { editorInstalled, openInEditor } from "./open.js";
import { STATUS, parseStatus } from "./git.js";

// Files copies share scans, but their host tasks belong to separate copies.
const scans = new Map();

async function repoStatus(root, on, { after, visiting, urgent, allowInactive }, cx, current) {
  const repo = JSON.stringify([on, root]), now = Date.now();
  for (const [key, scan] of scans) {
    if (scan.pollAt <= now || (!scan.pollAt && scan.task.is_done())) scans.delete(key);
  }
  while (current()) {
    let scan = scans.get(repo);
    const pending = scan && !scan.pollAt && !scan.task.is_done();
    const reusable = scan?.git && Date.now() < scan.pollAt
      && (scan.started >= after || (!urgent && Date.now() < scan.watchAt));
    if (!reusable && (!pending || (visiting && scan.started !== undefined && scan.started < after))) {
      if (!allowInactive && window()?.active === false) return null;
      const next = {};
      next.task = cx.spawn(async cx => {
        await cx.sleep(25); // Let Files copies join the same watch batch.
        if (!allowInactive && window()?.active === false) return;
        next.started = Date.now();
        try {
          const status = await exec("git", STATUS, { cwd: root, on });
          if (status.code === 0 && status.stdout.endsWith("\0")) next.git = parseStatus(status.stdout);
        } catch {
          // A failed Git scan must leave the file tree usable.
        } finally {
          const finished = Date.now(), duration = finished - next.started;
          const delay = duration < 500 ? 0 : Math.min(60000, 5 * duration);
          next.watchAt = finished + delay;
          next.pollAt = finished + Math.max(POLL_MS, delay);
          if (!next.git && scans.get(repo) === next) scans.delete(repo);
        }
      });
      scans.set(repo, next);
      scan = next;
    }
    // Resume through our own host task, so another copy's close cannot cancel our follow-up work.
    while (current() && !scan.pollAt && !scan.task.is_done()) await cx.sleep(50);
    if (!current()) return null;
    if (!scan.pollAt) continue; // The scanning copy closed or reloaded.
    return scan;
  }
  return null;
}

const lastTerminalByTab = new Map();

function location() {
  const space = spaces().find(s => s.active), f = focused();
  const all = panes();
  let pane = f?.pane ? all.find(p => p.pane === f.pane) : null;
  if (pane?.terminal && pane.cwd) lastTerminalByTab.set(pane.tab, pane.pane);
  if (pane?.mod === "editor") {
    const terminals = all.filter(p => p.tab === pane.tab && p.terminal && p.cwd);
    pane = terminals.find(p => p.pane === lastTerminalByTab.get(p.tab)) ?? terminals[0] ?? pane;
  }
  const on = f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : space?.machine ?? null;
  return { cwd: pane?.cwd || f?.cwd || space?.folder, on, space: space?.id };
}
const key = () => JSON.stringify(location());
const under = (root, path) => `${root.endsWith("/") ? root : root + "/"}${path}`;
const LANG = { ts: "js", tsx: "js", mts: "js", cts: "js", jsx: "js", mjs: "js", toml: "yaml", jsonc: "json", svelte: "html", vue: "html" };
const PER_FOLDER = 500, TOTAL = 5000, POLL_MS = 10000;

async function checkout(cwd, on) {
  const result = await exec("git", ["rev-parse", "--path-format=absolute",
    "--show-toplevel", "--absolute-git-dir", "--git-common-dir", "--show-prefix"], { cwd, on }).catch(() => null);
  if (result?.code !== 0) return null;
  const [root, gitDir, commonDir, prefix] = result.stdout.split(/\r?\n/);
  if (!root || !gitDir || !commonDir || prefix === undefined) return null;
  return { root, prefix, linked: gitDir !== commonDir };
}

async function directory(path, on) {
  const windowsDirectory = async () => {
    // Windows PowerShell otherwise uses the console code page; exec decodes UTF-8.
    // Links keep directory attributes even when dangling; check their target.
    // Other reparse points (OneDrive's folders) have no LinkType and are folders.
    // PowerShell reads curly single quotes as quotes too, so they're doubled like '.
    const r = await exec("powershell", ["-NoProfile", "-Command", "[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); & { param($p) @(Get-ChildItem -LiteralPath $p -Force -ErrorAction Stop | Where-Object Name -ne '.git' | Select-Object -First 501 | ForEach-Object { @{ name=$_.Name; dir=($_.PSIsContainer -and (-not ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) -or -not $_.LinkType -or ($_.Target -and [IO.Directory]::Exists(([IO.Path]::Combine([IO.Path]::GetDirectoryName($_.FullName), $_.Target[0])))))); checkout=($_.PSIsContainer -and -not $_.LinkType -and (Test-Path -LiteralPath (Join-Path $_.FullName '.git'))) } }) | ConvertTo-Json -Compress } '" + path.replace(/['‘’‚‛]/g, "$&$&") + "'"], { on });
    if (r.code !== 0) throw new Error(r.stderr || "Cannot list this folder");
    const result = JSON.parse(r.stdout || "[]");
    return Array.isArray(result) ? result : [result];
  };
  if (!on && window()?.platform === "windows" && !settings()?.wsl) return windowsDirectory();
  const script = 'n=0; for p in "$1"/* "$1"/.[!.]* "$1"/..?*; do [ -e "$p" ] || [ -L "$p" ] || continue; name=${p##*/}; [ "$name" = .git ] && continue; if [ -d "$p" ]; then kind=d; [ ! -L "$p" ] && [ -e "$p/.git" ] && kind=g; else kind=f; fi; printf "%s\\0%s\\0" "$kind" "$name"; n=$((n+1)); [ "$n" -gt 500 ] && break; done; test -d "$1"';
  let r;
  try { r = await exec("sh", ["-c", script, "files", path], { on }); }
  catch (e) {
    if (on && String(e).includes("cannot start sh: program not found")) return windowsDirectory();
    throw e;
  }
  if (r.code !== 0) throw new Error(r.stderr || "Cannot list this folder");
  const fields = r.stdout.split("\0"), out = [];
  for (let i = 0; i + 1 < fields.length; i += 2) {
    out.push({ name: fields[i + 1], dir: fields[i] !== "f", checkout: fields[i] === "g" });
  }
  return out;
}

export default class Files extends View {
  init(_props, cx) {
    this.saved = new Map();
    this.entries = new Map(); this.folders = new Set(); this.checkouts = new Map();
    this.refresh(cx);
    cx.timer.every(500, cx => this.refreshIfDue(cx));
  }

  refreshIfDue(cx) {
    const active = window()?.active !== false, context = this.context;
    const refocused = active && this.windowActive === false;
    this.windowActive = active;
    if (!context) return;
    if (refocused && (context.dirtyAt || !context.watch)) context.catchUp = true;
    if (!active || this.loading) return;
    const now = Date.now();
    if (context.catchUp || context.discover || (context.dirtyAt && now >= context.watchAt) || now >= context.pollAt) this.refresh(cx);
  }

  watch(root, context, cx) {
    if (context.on || context.watch?.root === root) return;
    context.watch?.pending?.cancel();
    const watch = { root };
    context.watch = watch;
    cx.spawn(async cx => {
      try {
        while (this.context === context && context.watch === watch) {
          watch.pending = watchFolder(root);
          const paths = await watch.pending;
          if (paths.length && context.watch === watch && this.current(context)) {
            context.dirtyAt = Date.now() + 1;
            this.refreshIfDue(cx);
          }
        }
      } catch {
        if (context.watch === watch) context.watch = null;
      }
    });
  }

  current(context) {
    return this.context === context && key() === context.key;
  }

  async loadFolder(path, context) {
    const { on, cwd: root } = context;
    const entries = await directory(path ? under(root, path) : root, on);
    if (!this.current(context) || (path && !this.folders.has(path))) return;
    const used = [...this.entries.entries()].filter(([p]) => p !== path).reduce((n, [, e]) => n + e.length, 0);
    this.entries.set(path, entries.slice(0, Math.max(0, Math.min(PER_FOLDER, TOTAL - used))).sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name)));
    if (entries.length > PER_FOLDER || used + entries.length > TOTAL) this.limited = true;
  }

  refresh(cx) {
    const { cwd, on, space } = location(), next = key();
    const visiting = next !== this.context?.key;
    if (visiting) {
      if (this.context) {
        this.saved.set(this.context.key, { folders: this.folders, file: this.file });
        this.context.watch?.pending?.cancel();
      }
      const saved = this.saved.get(next);
      this.context = { key: next, cwd, on, space, dirtyAt: 0 }; this.root = cwd; this.on = on; this.entries = new Map(); this.folders = new Set(saved?.folders);
      this.checkouts = new Map(); this.show(null); this.error = null; this.limited = false;
      this.loading = false;
      if (saved?.file) this.show(saved.file, cx);
    }
    const context = this.context;
    const now = Date.now();
    if (!cwd) {
      context.catchUp = false;
      context.dirtyAt = 0;
      context.pollAt = now + POLL_MS;
      return;
    }
    if (this.loading) return;
    if (context.catchUp && !context.dirtyAt) context.dirtyAt = now + 1;
    const request = {
      after: visiting ? now : context.dirtyAt,
      visiting,
      urgent: visiting || context.catchUp,
      allowInactive: visiting,
    };
    context.catchUp = context.discover = false;
    context.pollAt = context.watchAt = now + POLL_MS;
    this.loading = true;
    this.limited = false;
    cx.spawn(async cx => {
      try {
        this.watch(cwd, context, cx);
        const dirtyAtListing = context.dirtyAt;
        for (const path of ["", ...this.folders]) {
          if (!this.current(context)) return;
          if (!path) {
            await this.loadFolder(path, context);
            continue;
          }
          const slash = path.lastIndexOf("/");
          const parent = slash < 0 ? "" : path.slice(0, slash);
          const name = path.slice(slash + 1);
          if (!this.folders.has(path) || !this.entries.get(parent)?.some(entry => entry.dir && entry.name === name)) {
            this.collapse(path);
            continue;
          }
          await this.loadFolder(path, context).catch(() => this.current(context) && this.collapse(path));
        }
        const paths = [""];
        for (const [folder, entries] of this.entries) {
          if (folder && !this.folders.has(folder)) continue;
          for (const entry of entries) {
            if (entry.checkout) paths.push(folder ? under(folder, entry.name) : entry.name);
          }
        }
        const checkouts = new Map(), current = () => this.current(context);
        let next = 0, watchAt = Infinity, pollAt = Infinity, scanned = Date.now();
        const scanVisible = async (cx) => {
          while (current() && next < paths.length) {
            const path = paths[next++];
            if (!request.allowInactive && window()?.active === false) return;
            const repo = await checkout(path ? under(cwd, path) : cwd, on);
            if (!current()) return;
            if (!repo || (path && repo.prefix)) continue;
            const scan = await repoStatus(repo.root, on, request, cx, current);
            if (!scan) continue;
            const { git, started } = scan;
            if (git) {
              checkouts.set(path, { ...repo, ...git });
              scanned = Math.min(scanned, started);
              if (started < request.after) watchAt = Math.min(watchAt, Math.max(scan.watchAt, Date.now()));
            }
            pollAt = Math.min(pollAt, scan.pollAt);
          }
        };
        await Promise.all(Array.from({ length: Math.min(3, paths.length) }, () => scanVisible(cx)));
        if (!current() || (!request.allowInactive && window()?.active === false)) return;
        const now = Date.now();
        context.pollAt = Number.isFinite(pollAt) ? Math.max(now + 500, pollAt) : now + POLL_MS;
        context.watchAt = Number.isFinite(watchAt) ? watchAt : now;
        if (context.dirtyAt <= Math.min(dirtyAtListing, scanned)) context.dirtyAt = 0;
        this.checkouts = checkouts; this.error = null;
      } catch (e) { if (this.current(context)) this.error = String(e); }
      finally {
        if (this.context === context) this.loading = false;
        cx.notify();
      }
    });
  }

  collapse(path) {
    for (const folder of this.folders) {
      if (folder === path || folder.startsWith(path + "/")) {
        this.folders.delete(folder);
        this.entries.delete(folder);
      }
    }
  }

  toggle(path, cx) {
    if (this.folders.has(path)) {
      this.collapse(path);
    } else {
      this.folders.add(path);
      this.context.discover = true;
      this.refreshIfDue(cx);
    }
    cx.notify();
  }

  open(path, cx) {
    const { context, root, on } = this, tab = focused()?.tab;
    cx.spawn(async (cx) => {
      const installed = await editorInstalled();
      if (!this.current(context) || focused()?.tab !== tab) return;
      if (installed) openInEditor({ file: under(root, path), root, machine: on ?? null });
      else this.show(path, cx);
    });
  }

  show(path, cx) {
    this.code?.release(); this.code = null; this.file = path; this.fileError = null;
    if (!path || !cx) return;
    const context = this.context, root = this.root, on = this.on;
    cx.spawn(async cx => {
      try {
        const text = await readTextFile(under(root, path), { on });
        if (this.file !== path || !this.current(context)) return;
        if (text === null) { this.fileError = "This file is no longer available"; return; }
        if (text.includes("\0")) { this.fileError = "Binary file · no text preview"; return; }
        const t = theme(), ext = path.includes(".") ? path.split(".").pop() : "txt";
        this.code = EditorState.new({ language: LANG[ext] ?? ext, readonly: true,
          value: text.length > 400000 ? text.slice(0, 400000) + "\n… (file truncated)" : text,
          syntax: { keyword: t.ansi5, string: t.ansi2, comment: t.dim, function: t.ansi4, type: t.ansi3, number: t.ansi1, constant: t.ansi6 } });
      } catch { if (this.file === path && this.current(context)) this.fileError = "Cannot preview this file (binary, too large, or unreadable)"; }
      finally { cx.notify(); }
    });
  }

  rows(prefix, depth, out, t, repo, repoPrefix) {
    if (out.length >= TOTAL || depth > 40) return out;
    const context = this.context;
    for (const entry of this.entries.get(prefix) ?? []) {
      if (out.length >= TOTAL) break;
      const path = prefix ? under(prefix, entry.name) : entry.name;
      const open = this.folders.has(path), nested = this.checkouts.get(path);
      const repoPath = repoPrefix + entry.name;
      const mark = entry.dir ? null : repo?.marks.get(repoPath);
      const count = entry.checkout ? nested?.marks.size : entry.dir && !open ? repo?.counts.get(repoPath) : 0;
      const changeLabel = `${count} changed ${count === 1 ? "path" : "paths"}`;
      out.push(h_flex().id(`file-${path}`).h(28).flex_none().pl(8 + depth * 18).pr(8).gap(7).items_center().rounded(7).cursor_pointer().hover(s => s.bg(t.hover))
        .on_click((_e, cx) => entry.dir ? this.toggle(path, cx) : this.open(path, cx))
        .child(entry.dir ? svg(`mods/files/chevron-${open ? "down" : "right"}.svg`).size(12).flex_none().text_color(t.dim) : div().w(12).flex_none())
        .child(svg(`mods/files/${entry.dir ? "folder" : "file"}.svg`).size(14).flex_none().text_color(t.muted))
        .child(div().flex_1().min_w(0).truncate().child(entry.name).when(Boolean(nested), el => el.tooltip(entry.name)))
        .when(Boolean(nested?.branch), el => el.child(div().max_w(120).min_w(0).truncate().text_size(11).text_color(t.muted).child(nested.branch).tooltip(nested.branch)))
        .when(Boolean(nested?.linked), el => el.child(div().flex_none().text_size(11).text_color(t.muted).child("Worktree")))
        .when(Boolean(count), el => el.child(nested && props()?.checkoutChanges && context?.space
          ? Button.new(`file-changes-${path}`).h(22).px(5).flex_none().rounded(4).text_size(11).text_color(t.foreground)
            .hover(s => s.bg(t.raised))
            .tooltip(`Open Changes for ${entry.name} · ${changeLabel}`)
            .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
            .on_click((_e, cx) => {
              cx.stop_propagation();
              if (!this.current(context)) return;
              const checkout = { cwd: nested.root, on: context.on, space: context.space };
              setShared("nested-diff.changes-request", JSON.stringify({ checkout, at: Date.now() }));
              run("layout.select", { stack: "panel-body", child: "changes" });
            }).child(String(count))
          : div().flex_none().text_size(11).text_color(t.foreground).child(String(count)).tooltip(changeLabel)))
        .when(Boolean(mark), el => el.child(div().text_size(11).text_color(mark === "A" ? t.ansi2 : mark === "U" ? t.ansi1 : mark === "?" ? t.muted : t.blocked).child(mark))));
      if (entry.dir && open) this.rows(path, depth + 1, out, t, entry.checkout ? nested : repo, entry.checkout ? "" : repoPath + "/");
    }
    return out;
  }

  render(cx) {
    if (key() !== this.context?.key) this.refresh(cx);
    else this.refreshIfDue(cx);
    const t = theme();
    const font = this.code ? settings() : null;
    const bare = props()?.bare === true;
    const repo = this.checkouts.get("");
    const name = (repo?.root ?? this.root)?.split(/[\\/]/).pop() ?? "";
    const title = this.file ?? [name, repo?.branch].filter(Boolean).join(" · ");
    return v_flex().id("files").size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(13)
      .when(!bare, el => el.rounded(10).bg(t.background).border_1().border_color(t.border))
      .child(h_flex().h(bare ? 32 : 42).flex_none().px(14).gap(8).items_center()
        .when(bare, el => el.text_size(12.5))
        .when(!bare, el => el.border_b(1).border_color(t.border))
        .when(Boolean(this.file), el => el.child(div().id("files-back").w(20).cursor_pointer().text_color(t.muted).on_click((_e, cx) => { this.show(null); cx.notify(); }).child("←")))
        .child((bare ? div().font_medium() : div().font_semibold()).child("Files"))
        .when(Boolean(repo?.linked && !this.file), el => el.child(div().flex_none().text_size(11).text_color(t.muted).child("Worktree")))
        .child(div().flex_1().min_w(0).truncate().text_right().text_size(bare ? 12.5 : 12).text_color(t.dim).child(title)
          .when(Boolean(repo && !this.file), el => el.tooltip(title))))
      .when(!this.file, el => el.child(v_flex().id("files-tree").flex_1().min_h(0).overflow_y_scrollbar().p(6).children(this.rows("", 0, [], t, repo, repo?.prefix ?? ""))
        .when(Boolean(this.error) || !this.entries.get("")?.length, el => el.child(div().p(8).text_size(12).text_color(t.dim).child(this.error || (this.loading ? "Loading files…" : this.root ? "No files" : "No folder"))))
        .when(this.limited, el => el.child(div().p(8).text_size(11).text_color(t.dim).child("File list limited to 500 entries per folder and 5,000 total")))))
      .when(Boolean(this.file), el => el.child(this.code
        ? Editor.new(this.code).font_family(font.font_family).text_size(font.font_size).flex_1().min_h(0)
        : div().p(12).text_color(t.dim).child(this.fileError || "Loading file…")));
  }
}
