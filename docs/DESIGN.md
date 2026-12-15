# Task Panel: thiết kế

Extension VS Code (cũng chạy trên các bản fork như Antigravity IDE, Cursor) để chạy các việc của một dự án
(run, test, build, seed DB…) bằng một cú bấm. Viết bằng JavaScript thuần: không có bước build, không phụ thuộc npm.

## 1. Mục tiêu và giới hạn

- Một cú bấm để chạy, dừng hoặc chạy lại một task. Thấy ngay trạng thái: đang chạy, xong, lỗi kèm exit code.
- Dùng được cho mọi dự án: task khai báo trong `.vscode/task-panel.json` của dự án, cộng với các task tự phát hiện.
- Mỗi task chạy trong **terminal thật của VS Code**, để người dùng vẫn đọc log và gõ tiếp vào đó được.
- Không build và không có dependency, để cài bằng symlink và sửa code xong chỉ cần *Reload Window*.
- Không thay thế `tasks.json` của VS Code. Đây là một bảng nút bấm gọn, hợp với các server chạy lâu.

Yêu cầu VS Code ≥ 1.93: cần shell integration API (`onDidStart/EndTerminalShellExecution`, `execution.read()`).
Trên bản cũ hơn, task vẫn chạy được nhưng không biết khi nào lệnh kết thúc và không bắt được URL.

## 2. Cấu trúc file

| File | Vai trò |
|---|---|
| `package.json` | Manifest: view container ở Activity Bar, webview view `taskPanel.view`, các lệnh, cài đặt, `jsonValidation` gắn `schema.json` vào `.vscode/task-panel.json` |
| `extension.js` | Toàn bộ logic phía extension (Node): đọc task, tự phát hiện, chạy/dừng terminal, theo dõi trạng thái, bắt URL, cấp dữ liệu cho webview |
| `media/panel.js` | Script của webview: vẽ danh sách task, ô lọc, gửi lệnh bấm nút về extension |
| `media/panel.css` | Giao diện, dùng biến màu theme của VS Code |
| `media/icon.svg` | Icon ở Activity Bar |
| `schema.json` | JSON Schema của `task-panel.json` (gợi ý và kiểm tra lỗi khi gõ) |
| `skill/project-tasks/SKILL.md` | Skill Claude Code đi kèm: đọc dự án rồi viết `task-panel.json` (bản gốc ở `~/.claude/skills/project-tasks/`) |

## 3. Luồng dữ liệu

```
 .vscode/task-panel.json ─┐
 package.json, Makefile,  ├─► loadAll() ──► danh sách task ──► PanelProvider.post() ──► webview (panel.js)
 go.mod, uv.lock, Cargo   ┘    (mỗi lần cần)     + trạng thái từ `runs`                      │
                                                                                            │ postMessage
 terminal VS Code ◄── runTask / stopTask / restartTask / runGroup ◄── onDidReceiveMessage ◄─┘
        │
        └─ shell integration: start/end execution, output stream ─► cập nhật `runs` ─► refresh()
```

- **Không có cache.** `loadAll()` đọc lại file mỗi lần cần. Dự án nhỏ nên việc này rẻ, và nhờ vậy dữ liệu luôn đúng với file trên đĩa.
- `refresh()` cập nhật status bar ("N task đang chạy") và đẩy toàn bộ trạng thái mới sang webview.
- Có file watcher trên `**/.vscode/task-panel.json` và các `package.json`, `Makefile`, `go.mod` ở gốc và ở thư mục con cấp 1.
  Khi một file đổi thì gọi `refresh()`. Đổi cài đặt `taskPanel.*` hay đổi workspace folder cũng gọi `refresh()`.

## 4. Nguồn task

### 4.1 File cấu hình `.vscode/task-panel.json`
Đây là nguồn ưu tiên (`source: 'config'`). Định dạng xem `schema.json`. Các trường chính:
`label` và `command` (bắt buộc), `cwd` (tương đối với gốc workspace), `env`, `category`, `icon`, `description`,
`url` (hiện nút ↗ khi task đang chạy), `confirm` (hỏi trước khi chạy). Ở mức file còn có `groups` (chạy nhiều task một lúc)
và `autoDetect` (ghi đè cài đặt chung).

Nếu file lỗi cú pháp JSON, panel hiện lỗi và vẫn hiện các task tự phát hiện.

### 4.2 Tự phát hiện (`detectTasks`)
Quét thư mục gốc và **các thư mục con cấp 1**. Bỏ qua thư mục ẩn và `node_modules`, `.venv`, `dist`, `build`, `target`, `vendor`, `runtime`…

| Dấu hiệu | Task sinh ra |
|---|---|
| `package.json` có `scripts` | `<pm> run <script>`; trình quản lý gói đoán từ lockfile (pnpm, yarn, bun, mặc định npm); bỏ script `test` mặc định của npm |
| `Makefile` | `make <target>` cho mỗi target thường (bỏ pattern `%` và phép gán `:=`) |
| `go.mod` | `go run ./cmd/<x>` cho mỗi thư mục trong `cmd/` (hoặc `go run .` nếu có `main.go`), `go test ./...`, `go build ./...` |
| `pyproject.toml` + `uv.lock` | `uv sync` |
| `Cargo.toml` | `cargo run`, `cargo test`, `cargo build` |

Task tự phát hiện có `source: 'auto'` và nằm trong mục `Tự phát hiện · <thư mục>`. Nếu nhãn trùng với một task
trong file cấu hình thì task trong file thắng. Nút ＋ (`pin`) trên task tự phát hiện sẽ lưu nó vào file cấu hình.

### 4.3 Định danh
`id = "<đường dẫn gốc workspace>::<label>"`. Vì vậy **label phải duy nhất trong một workspace folder**.
Đổi label của task đang chạy sẽ làm panel mất dấu terminal đó, nhưng terminal vẫn tiếp tục chạy.

## 5. Chạy và dừng

Trạng thái của các task đang chạy giữ trong `runs: Map<id, run>`. Mỗi `run` gồm `terminal`, `status`, `exitCode`,
`startedAt`, `task`, `execution`, `detectedUrl`.

**Trạng thái:** `idle` → `running` → `success` | `failed` (theo exit code), hoặc `running` → `stopping` → `stopped`.

- **Chạy (`runTask`):** nếu `confirm` thì hiện hộp hỏi. Nếu task đang chạy thì chỉ đưa terminal lên trước.
  Nếu terminal cũ còn sống (lệnh đã kết thúc) thì dùng lại terminal đó, không thì tạo terminal mới tên `▶ <label>` với `cwd`/`env`.
  Lệnh được gửi bằng `sendText`, nên nó chạy trong shell đăng nhập của người dùng, có sẵn PATH, nvm, pyenv…
- **Dừng (`stopTask`):** gửi Ctrl+C (`\x03`) để chương trình tự dọn (đóng DB, tắt browser con…).
  Kiểm tra mỗi 200 ms. Quá `taskPanel.stopTimeoutMs` (mặc định 5000) mà lệnh chưa thoát thì `dispose()` terminal (kill).
- **Chạy lại:** dừng, chờ 300 ms, rồi chạy.
- **Nhóm (`runGroup`):** chạy lần lượt các task theo label. Label nào không tìm thấy thì cảnh báo và bỏ qua.
- **Dừng tất cả:** dừng mọi task song song.
- **Trạng thái kết thúc** lấy từ `onDidEndTerminalShellExecution` (có exit code). Đóng terminal (`onDidCloseTerminal`)
  thì xoá task khỏi `runs`. Nếu shell integration không bật, trạng thái chỉ đổi khi terminal bị đóng.

## 6. Bắt URL từ log

Khi một lệnh bắt đầu, `watchExecutionOutput` đọc luồng output (`execution.read()`), bỏ mã màu ANSI rồi tìm URL.
Để không lỡ một URL bị cắt ngang giữa hai lần đọc, mỗi lần quét nối thêm 200 ký tự cuối của lần đọc trước. Điểm của URL:

- 2: `localhost`, `127.0.0.1`, `0.0.0.0`, `[::1]`. `0.0.0.0` và `[::]` được đổi thành `127.0.0.1` để bấm mở được.
- 1: mạng LAN (`192.168.*`, `10.*`, `172.16–31.*`, `*.local`) hoặc tunnel (`gradio.live`, `ngrok`, `trycloudflare.com`)
- Các host khác thì bỏ qua (tránh bắt nhầm link tài liệu trong log).

URL có điểm cao hơn thắng. `url` khai báo trong cấu hình luôn được ưu tiên hơn URL bắt từ log.

## 7. Webview

- Đăng ký với `retainContextWhenHidden` để không mất trạng thái khi ẩn sidebar.
- CSP chặt: `default-src 'none'`, script chỉ chạy với nonce, CSS inline. `panel.js` và `panel.css` được nhúng thẳng vào HTML.
- Giao thức tin nhắn:
  - extension → webview: `{ type: 'state', folders: [{ name, root, configExists, error, groups, tasks: [...] }] }`
  - webview → extension: `ready`, `run`, `stop`, `restart`, `show`, `url`, `group`, `addTask`, `pin`, `openConfig`, `stopAll`
- Ô lọc và trạng thái giao diện được lưu bằng `vscode.setState` của webview.

## 8. Lệnh và cài đặt

Lệnh: `taskPanel.runTask` (Quick Pick, cũng mở được bằng nút ở status bar), `taskPanel.addTask` (hỏi lần lượt label, lệnh,
cwd, category rồi ghi vào file), `taskPanel.stopAll`, `taskPanel.openConfig` (tạo file nếu chưa có), `taskPanel.refresh`.

Cài đặt: `taskPanel.autoDetect` (mặc định `true`), `taskPanel.stopTimeoutMs` (mặc định `5000`).

## 9. Quyết định đã chọn

- **Extension VS Code, không phải app hay Chrome extension:** cần chạy lệnh trên máy và cần terminal thật để xem log.
- **JS thuần, không TypeScript, không bundler:** cài bằng symlink, sửa xong *Reload Window* là xong, không phải nhớ bước build.
- **Một terminal cho mỗi task** (không dùng `tasks.json` hay pseudo-terminal): người dùng tương tác được với tiến trình, và shell nạp đúng môi trường.
- **Ctrl+C trước, kill sau:** các server như backend của antidetect-orchestrator cần tự dọn tiến trình con.
- **Không cache:** đơn giản hơn và không bao giờ lệch với file trên đĩa.

## 10. Giới hạn đã biết

- Không có test tự động. Hai hàm thuần `_detectTasks` và `_extractLocalUrl` được export để sau này viết test.
- Chỉ quét thư mục con cấp 1. Monorepo sâu hơn thì khai báo task trong file cấu hình.
- Trạng thái chạy chỉ nằm trong bộ nhớ: *Reload Window* làm panel quên các terminal đang chạy.
- Đổi định dạng `task-panel.json` thì phải sửa cả `schema.json` và `skill/project-tasks/SKILL.md`
  (và bản đang cài ở `~/.claude/skills/project-tasks/`).
