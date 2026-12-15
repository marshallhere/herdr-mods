import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync,
  readdirSync, renameSync, rmSync, writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const source = dirname(fileURLToPath(import.meta.url));
const home = resolve(process.env.HERDR_APP_HOME || join(homedir(), ".config/herdr-app"));
const state = join(home, ".workspace-git");
const manifest = join(state, "installed.json");
const mods = ["files-editor", "nested-diff", "subscription-usage"];
const paths = [...mods.map(mod => `mods/${mod}`), "layouts/workspace-git.json"];
const generated = new Set(["gpui-kit.d.ts", "herdr.d.ts", "jsconfig.json", ".DS_Store"]);

function entry(path) {
  try {
    return lstatSync(path);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

function digest(path, rel = "") {
  const stat = entry(path);
  if (!stat) return null;
  const hash = createHash("sha256");
  if (stat.isFile()) return hash.update("file\0").update(readFileSync(path)).digest("hex");
  if (!stat.isDirectory()) throw new Error(`Unsupported installed file: ${path}`);
  hash.update("directory\0");
  for (const name of readdirSync(path).sort()) {
    if (generated.has(name)) continue;
    if (rel === "mods/subscription-usage" && name === "node_modules") continue;
    hash.update(JSON.stringify([name, digest(join(path, name), `${rel}/${name}`)]));
  }
  return hash.digest("hex");
}

function run(command, args, cwd) {
  const result = spawnSync(command, args, { cwd, env: { ...process.env, HERDR_APP_HOME: home }, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} ${args[0]} failed`);
}

function install() {
  const previous = existsSync(manifest) ? JSON.parse(readFileSync(manifest, "utf8")) : {};
  const validate = () => {
    for (const rel of paths) {
      if (digest(join(home, rel), rel) !== (previous[rel] ?? null)) {
        throw new Error(`Existing or locally edited path: ${join(home, rel)}. Back it up before installing.`);
      }
    }
  };
  validate();

  const work = mkdtempSync(join(state, "install-"));
  const stage = join(work, "stage");
  const backup = join(work, "backup");
  const installed = [];
  const saved = [];
  let keepWork = false;
  let committed = false;
  try {
    const next = {};
    for (const rel of paths) {
      const target = join(stage, rel);
      mkdirSync(dirname(target), { recursive: true });
      const from = join(source, rel);
      cpSync(from, target, {
        recursive: true,
        filter: file => file.split("/").pop() !== "node_modules" && !generated.has(file.split("/").pop()),
      });
      next[rel] = digest(target, rel);
    }
    const usage = join(stage, "mods/subscription-usage");
    run("npm", ["ci", "--no-audit", "--no-fund"], usage);
    for (const mod of mods) run("herdr-app", ["check", join(stage, "mods", mod)], stage);
    writeFileSync(join(work, "installed.json"), JSON.stringify(next, null, 2) + "\n");
    if (existsSync(manifest)) {
      mkdirSync(backup);
      cpSync(manifest, join(backup, "installed.json"));
    }
    validate();

    for (const rel of paths) {
      const target = join(home, rel);
      mkdirSync(dirname(target), { recursive: true });
      if (entry(target)) {
        const old = join(backup, rel);
        mkdirSync(dirname(old), { recursive: true });
        renameSync(target, old);
        saved.push(rel);
      }
      renameSync(join(stage, rel), target);
      installed.push(rel);
    }
    renameSync(join(work, "installed.json"), manifest);
    committed = true;
  } catch (error) {
    try {
      for (const rel of installed.reverse()) rmSync(join(home, rel), { recursive: true });
      for (const rel of saved.reverse()) renameSync(join(backup, rel), join(home, rel));
    } catch (rollbackError) {
      keepWork = true;
      throw new Error(`Install and rollback failed. Recovery files are in ${work}: ${rollbackError.message}`, { cause: error });
    }
    throw error;
  } finally {
    if (committed && saved.length) {
      // The manifest rename committed the update. Keep this backup until the next successful update.
      try {
        rmSync(join(state, "previous"), { recursive: true, force: true });
        renameSync(backup, join(state, "previous"));
      } catch (error) {
        keepWork = true;
        console.warn(`Update installed. Backup rotation failed, recovery files are in ${work}: ${error.message}`);
      }
    }
    if (!keepWork) {
      try {
        rmSync(work, { recursive: true, force: true });
      } catch (error) {
        console.warn(`Could not remove scratch files in ${work}: ${error.message}`);
      }
    }
  }
  console.log("Installed Workspace Git. Select it from Herdr’s layout picker.");
}

try {
  if (process.argv.length !== 2) throw new Error("Usage: ./install.sh");
  mkdirSync(state, { recursive: true, mode: 0o700 });
  const lock = join(state, "lock");
  if (entry(lock)) throw new Error(`Install lock exists at ${lock}. Check for an active or interrupted install.`);
  mkdirSync(lock);
  try {
    install();
  } finally {
    rmSync(lock, { recursive: true });
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
