# Task Panel (VS Code extension)

Bảng bên trái (icon terminal ở Activity Bar) để chạy các việc của dự án: run, test, build, seed DB…
Bấm ▶ để chạy, ■ để dừng (gửi Ctrl+C, quá `taskPanel.stopTimeoutMs` thì đóng hẳn terminal), ↻ để chạy lại.
Mỗi task một terminal riêng; trạng thái (đang chạy / xong / lỗi + exit code) lấy từ shell integration.

## Nguồn task
1. `.vscode/task-panel.json` trong dự án (ưu tiên, xem `schema.json`)
2. Tự phát hiện ở gốc và thư mục con cấp 1: script `package.json` (npm/pnpm/yarn/bun), target `Makefile`,
   Go (`cmd/*` → `go run`, `go test`, `go build`), `uv sync`, Cargo. Bấm ＋ trên task tự phát hiện để lưu vào file cấu hình.

```json
{
  "tasks": [
    { "label": "Backend API", "command": "go run ./cmd/server -runtime ../runtime", "cwd": "backend", "category": "Run", "icon": "🚀", "url": "http://127.0.0.1:8080" },
    { "label": "Go test", "command": "go test ./...", "cwd": "backend", "category": "Test" },
    { "label": "Xoá dữ liệu", "command": "rm -rf runtime/profiles", "category": "Khác", "confirm": true }
  ],
  "groups": [ { "name": "Dev", "tasks": ["Backend API"] } ],
  "autoDetect": true
}
```

## Cài (không cần build)
Trên máy mới:
```bash
git clone https://github.com/Ductran-05/task-panel.git ~/Projects/task-panel
# Link vào thư mục extensions của từng editor đang có (VS Code, Antigravity IDE, Cursor...)
for d in ~/.vscode/extensions ~/.antigravity-ide/extensions ~/.cursor/extensions; do
  [ -d "$d" ] && ln -sfn ~/Projects/task-panel "$d/local.task-panel-0.1.0" && echo "linked: $d"
done
# Skill cho Claude Code
mkdir -p ~/.claude/skills && cp -R ~/Projects/task-panel/skill/project-tasks ~/.claude/skills/
# rồi Reload Window trong editor
```
Không dùng symlink được (ví dụ trên Windows) thì đóng gói: `npx @vscode/vsce package` → *Extensions: Install from VSIX…*.

Thiết kế chi tiết: [docs/DESIGN.md](docs/DESIGN.md).

Lệnh: `Task Panel: Chạy task...` (cũng bấm được ở status bar), `Thêm task`, `Dừng tất cả`, `Mở file cấu hình`.

Claude Code: skill global `project-tasks` (`~/.claude/skills/project-tasks`, bản lưu trong repo ở `skill/project-tasks/`) tự đọc dự án và viết `task-panel.json`.
