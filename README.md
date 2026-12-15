# Herdr Workspace Git

A Herdr desktop layout for working across Git repositories and linked worktrees. It combines three mods with Herdr's Spaces, Agents, and terminal panes.

- **Files Editor** shows checkout branches, linked worktrees, file status, and change counts. Open a file in Editor, or click a changed-file count on a checkout row to open its changes.
- **Nested Diff** shows changes for the active space, with a terminal-directory fallback when the space has no folder. **All repositories** returns from a checkout to the space view. The graph provides Git history and checkout actions.
- **Subscription Usage** shows available limits for Codex, Claude, GitHub Copilot, and Google Antigravity using your own sign-ins.

## Install on macOS

Use Herdr desktop 0.1.21, Git, and Node.js 24 with npm. Make sure `herdr-app`, `node`, and `npm` are on the PATH in your terminal.

```sh
git clone https://github.com/marshallhere/herdr-mods.git
cd herdr-mods
./install.sh
```

Open Herdr's layout picker and select **workspace-git**. Open a space at a repository or a directory containing multiple repositories. Use the Files and Changes buttons in the workspace chrome. You can also switch panels from a terminal with `herdr-app do layout.select '{"stack":"panel-body","child":"files"}'` or use `changes` as the child. Use the same Herdr home for installation and app launch if you set `HERDR_APP_HOME`.

For in-app file editing, install the upstream [Herdr Editor](https://github.com/ReidenXerx/herdr-editor/tree/v0.1.0). If you already have its `editor` mod, keep it. For a fresh install, copy only the `editor` mod since this repo supplies `files-editor`.

```sh
git clone --branch v0.1.0 --depth 1 https://github.com/ReidenXerx/herdr-editor.git
cp -R herdr-editor/mods/editor "${HERDR_APP_HOME:-$HOME/.config/herdr-app}/mods/editor"
```

Run the copy only if that destination is absent. See the upstream instructions for optional Editor keyboard shortcuts.

## Configure Usage

Codex and Antigravity use the signed-in `codex` and `agy` CLIs. Copilot uses the machine's GitHub Copilot login via its SDK, which the installer installs from the pinned npm lockfile. Missing sign-ins or data show an unavailable or sign-in status.

If Herdr's GUI PATH needs help, create `subscription-usage.json` in your Herdr home. Include only the executable paths you want to override. Use full paths, since the panel launches executables directly.

```json
{
  "node": "/path/to/node",
  "codex": "/path/to/codex",
  "antigravity": "/path/to/agy"
}
```

Claude is optional. If your Claude Code status-line input includes rate limits, pipe a copy of that JSON to the capture helper when the status line runs. Keep forwarding the original JSON to your status-line renderer. The helper does not print a status line. For a script that already stores its input in a variable named `input`:

```sh
herdr_home="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
mkdir -p "$herdr_home/data"
printf '%s' "$input" | node "$herdr_home/mods/subscription-usage/capture-claude.mjs" \
  "$herdr_home/data/claude-subscription-usage.json"
```

Usage reads this private quota snapshot and shows its age. It remains unavailable until Claude supplies a supported snapshot.

The mods run local Git commands and provider clients. Git sync actions and provider clients can reach their configured services. The installer uses npm to install the pinned SDK dependencies.

## Update

From the same clone:

```sh
git pull --ff-only
./install.sh
```

The installer stages dependencies and checks the mods before replacing the installed files. It stops if a managed file was edited locally or if a first install would overwrite an existing layout or mod. For a first-install conflict, move the existing files to a backup outside `mods/` and `layouts/`. For a managed installation, save your edits elsewhere and restore the managed file from the version you last installed, or move all four managed paths and `.workspace-git/` aside and reinstall. Put personal layout edits in a duplicate made with Herdr's layout picker. Project spaces, provider logins, Usage path overrides, and Herdr's saved layout state are stored separately and stay in place.

The previous installation is backed up under `.workspace-git/previous` in your Herdr home after a successful update. If an install was interrupted and left a lock, inspect the `.workspace-git/install-*` recovery folder before clearing the lock. A caught install failure restores any files it already moved.

To remove the setup, switch to another layout and move `layouts/workspace-git.json` and the three managed mod directories out of your Herdr home. Move `.workspace-git/` out as well if you no longer need its manifest or backup. Leave the upstream Editor and your local settings in place.

## Maintainers

Make shared changes in this repo. Update [the changelog](CHANGELOG.md), run the tests below, and try the installer against a disposable Herdr home. Check the staged changes for personal data before pushing to `main`. Apply shared changes locally through the same installer. Keep local-only overrides in Herdr's home.

```sh
node --test mods/files-editor/git.test.js mods/subscription-usage/quotas.test.mjs tests/install.test.mjs
```

## Credits

The layout and Files mod build on [Herdr desktop](https://github.com/herdrdev/herdr-app) under Apache-2.0. Files Editor's editor handoff derives from [Herdr Editor](https://github.com/ReidenXerx/herdr-editor) under Apache-2.0. Files Editor and the layout were modified for Git status and checkout-scoped Changes. Nested Diff includes adapted [Herdr Git Graph](https://github.com/rabeeh-ta/herdr-git-graph) code and Lucide icons with their notices alongside the source.
