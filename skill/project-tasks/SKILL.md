---
name: project-tasks
description: Set up or update the Task Panel (VS Code extension) for any project by writing .vscode/task-panel.json — the buttons for running the project, tests, builds, migrations, etc. Use when the user asks to "set up tasks", "add a task/button", "tạo task", "thêm nút chạy", "cấu hình Task Panel", wants a one-click way to run/start/stop a project, or asks how to run the project and a panel would help. Also installs the extension if missing.
---

# Project Tasks (Task Panel)

The Task Panel extension lives at `~/Projects/task-panel` and is installed as a symlink named
`local.task-panel-0.1.0 -> ~/Projects/task-panel` in **each editor's extensions folder**:

| Editor | Extensions folder |
|---|---|
| VS Code | `~/.vscode/extensions/` |
| Antigravity IDE (the user's main editor) | `~/.antigravity-ide/extensions/` |

Each VS Code fork has its own folder, so installing in one does not make it appear in the other. It shows a sidebar with ▶/■/↻ buttons;
each task runs in its own VS Code terminal. Tasks come from `<project>/.vscode/task-panel.json` plus auto-detection
(package.json scripts, Makefile, Go `cmd/*`, uv, Cargo) in the root and first-level subfolders.

## Steps

1. **Check install in every editor that exists.** For each extensions folder that exists, link the extension if missing,
   then tell the user to *Reload Window* in the editor(s) where it was just added:
   ```bash
   for d in ~/.vscode/extensions ~/.antigravity-ide/extensions; do
     [ -d "$d" ] && [ ! -e "$d/local.task-panel-0.1.0" ] && ln -s ~/Projects/task-panel "$d/local.task-panel-0.1.0" && echo "linked: $d"
   done
   ```
   Skip a folder that doesn't exist (that editor isn't installed). If another VS Code fork turns up (Cursor:
   `~/.cursor/extensions`, Windsurf: `~/.windsurf/extensions`), the same symlink works there too.
2. **Learn how the project really runs.** Read README / CLAUDE.md / AGENTS.md, `package.json`, `Makefile`, `go.mod`,
   `pyproject.toml`, `docker-compose.yml`, `Cargo.toml`, and the vault note `~/Documents/Obsidian Vault/Dự án/<name>.md`
   if it exists. Prefer commands documented there (with their real flags) over guesses.
3. **Read the existing `.vscode/task-panel.json`** if present and merge — never drop the user's tasks.
4. **Write the file.** Keep it short: the 4–10 things the user actually does. Don't duplicate what auto-detection already
   gives unless the task needs flags, a cwd, env, or a nicer label.

## Format

```json
{
  "tasks": [
    { "label": "Backend API", "command": "go run ./cmd/server -runtime ../runtime", "cwd": "backend",
      "category": "Run", "icon": "🚀", "url": "http://127.0.0.1:8080", "description": "API ở :8080" },
    { "label": "Test", "command": "go test ./...", "cwd": "backend", "category": "Test" },
    { "label": "Reset DB", "command": "rm -f runtime/app.db", "category": "Khác", "confirm": true }
  ],
  "groups": [ { "name": "Dev", "tasks": ["Backend API", "Frontend"] } ],
  "autoDetect": true
}
```

- `label`, `command` required. `cwd` is relative to the workspace root. `env` is a string map.
- `category` groups buttons (use `Run`, `Test`, `Build`, `Setup`, `Khác`). Labels in the user's language (Vietnamese is fine).
- `url`: shown as ↗ while the task runs — set it for dev servers.
- `confirm: true` for anything destructive (delete data, reset DB, deploy, push).
- `groups`: start several long-running tasks together (backend + frontend). Names must match `label`s exactly.
- Long-running servers should stop cleanly on Ctrl+C (the panel sends Ctrl+C first, then kills the terminal after
  `taskPanel.stopTimeoutMs`, default 5s).
- Set `"autoDetect": false` if the detected list is noisy and the config already covers everything.

5. **Verify**: `python3 -m json.tool .vscode/task-panel.json` (or `node -e`), and check each `cwd` exists.
   Then tell the user what buttons were added. Don't run long-running tasks yourself unless asked.

If `.vscode/` is git-ignored or the user doesn't want it committed, that's fine — the file is just local config.
