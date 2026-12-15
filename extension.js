// Task Panel: bảng chạy các việc của dự án trong VS Code.
// Task lấy từ .vscode/task-panel.json + tự phát hiện (npm, Makefile, Go, uv, Cargo).
// Mỗi task chạy trong một terminal riêng; trạng thái lấy từ shell integration.
const vscode = require('vscode');
const fs = require('fs');
const path = require('path');

const CONFIG_REL = path.join('.vscode', 'task-panel.json');
const SKIP_DIRS = new Set(['node_modules', '.git', '.venv', 'venv', 'dist', 'build', 'target', 'bin', 'vendor', '__pycache__', 'runtime']);

/** @type {Map<string, {terminal: vscode.Terminal, status: string, exitCode?: number, startedAt: number, task: any, detectedUrl?: string, detectedUrlScore?: number, execution?: any, stopTimer?: NodeJS.Timeout}>} */
const runs = new Map();
let provider;
let statusItem;

// ---------- bắt URL từ log terminal ----------

const ANSI_RE = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;
const URL_RE = /https?:\/\/[^\s"'<>)\]]+/g;
const LOCAL_HOST_RE = /^(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\])$/i;
const LAN_HOST_RE = /^(?:192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+|[^.]+\.local)$/i;
const TUNNEL_HOST_RE = /\.(?:gradio\.live|ngrok(?:-free)?\.(?:app|io)|trycloudflare\.com)$/i;

function extractLocalUrl(text) {
  const clean = String(text || '').replace(ANSI_RE, '');
  let best = null;
  for (const m of clean.matchAll(URL_RE)) {
    const raw = m[0].replace(/[.,;:!?]+$/, '');
    let u;
    try { u = new URL(raw); } catch { continue; }
    const host = u.hostname;
    let score = 0;
    if (LOCAL_HOST_RE.test(host)) score = 2;
    else if (LAN_HOST_RE.test(host) || TUNNEL_HOST_RE.test(host)) score = 1;
    else continue;
    if (host === '0.0.0.0' || host === '[::]') u.hostname = '127.0.0.1';
    const url = u.toString().replace(/\/$/, '');
    if (!best || score > best.score) best = { url, score };
  }
  return best;
}

async function watchExecutionOutput(run, execution) {
  if (!execution || typeof execution.read !== 'function') return;
  let tail = '';
  try {
    for await (const chunk of execution.read()) {
      if (run.execution !== execution) break;
      const sample = tail + chunk;
      tail = sample.slice(-200);
      const found = extractLocalUrl(sample);
      if (found && (!run.detectedUrl || found.score > (run.detectedUrlScore || 0))) {
        run.detectedUrl = found.url;
        run.detectedUrlScore = found.score;
        refresh();
      }
    }
  } catch { /* terminal đóng hoặc stream kết thúc */ }
}

// ---------- đọc task ----------

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return undefined; }
}

function readConfig(root) {
  const file = path.join(root, CONFIG_REL);
  if (!fs.existsSync(file)) return { exists: false, tasks: [], groups: [] };
  const raw = readJson(file);
  if (!raw) return { exists: true, error: 'task-panel.json lỗi cú pháp JSON', tasks: [], groups: [] };
  return { exists: true, autoDetect: raw.autoDetect, tasks: raw.tasks || [], groups: raw.groups || [] };
}

function candidateDirs(root) {
  const dirs = [root];
  try {
    for (const e of fs.readdirSync(root, { withFileTypes: true })) {
      if (e.isDirectory() && !e.name.startsWith('.') && !SKIP_DIRS.has(e.name)) dirs.push(path.join(root, e.name));
    }
  } catch { /* ignore */ }
  return dirs;
}

function detectTasks(root) {
  const out = [];
  for (const dir of candidateDirs(root)) {
    const rel = path.relative(root, dir);
    const prefix = rel ? `${rel}: ` : '';
    const cwd = rel || undefined;
    const cat = rel || 'Gốc';

    const pkg = readJson(path.join(dir, 'package.json'));
    if (pkg && pkg.scripts) {
      const pm = fs.existsSync(path.join(dir, 'pnpm-lock.yaml')) ? 'pnpm'
        : fs.existsSync(path.join(dir, 'yarn.lock')) ? 'yarn'
        : fs.existsSync(path.join(dir, 'bun.lockb')) || fs.existsSync(path.join(dir, 'bun.lock')) ? 'bun' : 'npm';
      for (const [name, script] of Object.entries(pkg.scripts)) {
        if (name === 'test' && /no test specified/.test(String(script))) continue;
        out.push({ label: `${prefix}${name}`, command: `${pm} run ${name}`, cwd, category: cat, description: String(script) });
      }
    }

    const makefile = ['Makefile', 'makefile'].map((f) => path.join(dir, f)).find((f) => fs.existsSync(f));
    if (makefile) {
      const text = fs.readFileSync(makefile, 'utf8');
      const seen = new Set();
      for (const m of text.matchAll(/^([A-Za-z0-9][A-Za-z0-9_.\-/]*)\s*:(?!=)/gm)) {
        const t = m[1];
        if (seen.has(t) || t.includes('%')) continue;
        seen.add(t);
        out.push({ label: `${prefix}make ${t}`, command: `make ${t}`, cwd, category: cat });
      }
    }

    if (fs.existsSync(path.join(dir, 'go.mod'))) {
      const cmdDir = path.join(dir, 'cmd');
      let mains = [];
      try { mains = fs.readdirSync(cmdDir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name); } catch { /* none */ }
      if (mains.length) for (const m of mains) out.push({ label: `${prefix}go run ${m}`, command: `go run ./cmd/${m}`, cwd, category: cat });
      else if (fs.existsSync(path.join(dir, 'main.go'))) out.push({ label: `${prefix}go run`, command: 'go run .', cwd, category: cat });
      out.push({ label: `${prefix}go test`, command: 'go test ./...', cwd, category: cat });
      out.push({ label: `${prefix}go build`, command: 'go build ./...', cwd, category: cat });
    }

    if (fs.existsSync(path.join(dir, 'pyproject.toml')) && fs.existsSync(path.join(dir, 'uv.lock'))) {
      out.push({ label: `${prefix}uv sync`, command: 'uv sync', cwd, category: cat });
    }

    if (fs.existsSync(path.join(dir, 'Cargo.toml'))) {
      for (const c of ['run', 'test', 'build']) out.push({ label: `${prefix}cargo ${c}`, command: `cargo ${c}`, cwd, category: cat });
    }
  }
  return out;
}

function loadFolder(folder) {
  const root = folder.uri.fsPath;
  const cfg = readConfig(root);
  const auto = cfg.autoDetect ?? vscode.workspace.getConfiguration('taskPanel').get('autoDetect', true);
  const tasks = cfg.tasks.filter((t) => t && t.label && t.command).map((t) => ({ ...t, source: 'config' }));
  if (auto) {
    const labels = new Set(tasks.map((t) => t.label));
    for (const t of detectTasks(root)) {
      if (!labels.has(t.label)) tasks.push({ ...t, source: 'auto', category: `Tự phát hiện · ${t.category}` });
    }
  }
  for (const t of tasks) {
    t.id = `${root}::${t.label}`;
    t.root = root;
    t.category = t.category || 'Task';
  }
  return { name: folder.name, root, configExists: cfg.exists, error: cfg.error, tasks, groups: cfg.groups };
}

function loadAll() {
  return (vscode.workspace.workspaceFolders || []).map(loadFolder);
}

function findTask(id) {
  for (const f of loadAll()) {
    const t = f.tasks.find((x) => x.id === id);
    if (t) return t;
  }
  return runs.get(id)?.task;
}

// ---------- chạy / dừng ----------

async function runTask(task) {
  if (!task) return;
  if (task.confirm) {
    const ok = await vscode.window.showWarningMessage(`Chạy "${task.label}"?\n${task.command}`, { modal: true }, 'Chạy');
    if (ok !== 'Chạy') return;
  }
  let run = runs.get(task.id);
  if (run && run.status === 'running') { run.terminal.show(true); return; }
  if (!run || run.terminal.exitStatus !== undefined) {
    const terminal = vscode.window.createTerminal({
      name: `▶ ${task.label}`,
      cwd: task.cwd ? path.join(task.root, task.cwd) : task.root,
      env: task.env,
      iconPath: new vscode.ThemeIcon('play'),
    });
    run = { terminal, status: 'running', startedAt: Date.now(), task, detectedUrl: undefined, detectedUrlScore: 0 };
    runs.set(task.id, run);
  } else {
    Object.assign(run, { status: 'running', exitCode: undefined, startedAt: Date.now(), task, detectedUrl: undefined, detectedUrlScore: 0 });
  }
  run.terminal.show(true);
  run.terminal.sendText(task.command, true);
  refresh();
}

function stopTask(id) {
  const run = runs.get(id);
  if (!run || run.status !== 'running') return Promise.resolve();
  run.status = 'stopping';
  refresh();
  run.terminal.sendText('\x03', false); // Ctrl+C cho tiến trình tự dọn
  const timeout = vscode.workspace.getConfiguration('taskPanel').get('stopTimeoutMs', 5000);
  return new Promise((resolve) => {
    const started = Date.now();
    const tick = setInterval(() => {
      if (run.status !== 'stopping' || run.terminal.exitStatus !== undefined) { clearInterval(tick); resolve(); return; }
      if (Date.now() - started > timeout) {
        clearInterval(tick);
        run.terminal.dispose(); // vẫn chưa thoát → đóng hẳn terminal (kill)
        run.status = 'stopped';
        refresh();
        resolve();
      }
    }, 200);
  });
}

async function restartTask(id) {
  const task = findTask(id);
  await stopTask(id);
  await new Promise((r) => setTimeout(r, 300));
  await runTask(task);
}

async function runGroup(root, name) {
  const f = loadAll().find((x) => x.root === root);
  const g = f?.groups.find((x) => x.name === name);
  if (!g) return;
  for (const label of g.tasks) {
    const t = f.tasks.find((x) => x.label === label);
    if (t) await runTask(t);
    else vscode.window.showWarningMessage(`Nhóm "${name}": không thấy task "${label}"`);
  }
}

async function stopAll() {
  await Promise.all([...runs.keys()].map(stopTask));
}

// ---------- cấu hình ----------

function pickFolder() {
  const folders = vscode.workspace.workspaceFolders || [];
  if (folders.length <= 1) return Promise.resolve(folders[0]);
  return vscode.window.showWorkspaceFolderPick();
}

function ensureConfig(root) {
  const file = path.join(root, CONFIG_REL);
  if (!fs.existsSync(file)) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ tasks: [], groups: [] }, null, 2) + '\n');
  }
  return file;
}

async function openConfig(root) {
  root = root || (await pickFolder())?.uri.fsPath;
  if (!root) return;
  const doc = await vscode.workspace.openTextDocument(ensureConfig(root));
  vscode.window.showTextDocument(doc);
}

async function addTask(root, preset) {
  root = root || (await pickFolder())?.uri.fsPath;
  if (!root) return;
  const label = await vscode.window.showInputBox({ prompt: 'Tên task', value: preset?.label, placeHolder: 'Chạy backend' });
  if (!label) return;
  const command = await vscode.window.showInputBox({ prompt: 'Lệnh', value: preset?.command, placeHolder: 'npm run dev' });
  if (!command) return;
  const cwd = await vscode.window.showInputBox({ prompt: 'Thư mục chạy (tương đối, để trống = gốc)', value: preset?.cwd || '' });
  if (cwd === undefined) return;
  const category = await vscode.window.showInputBox({ prompt: 'Mục (Run, Test, Build...)', value: 'Run' });
  if (category === undefined) return;
  const file = ensureConfig(root);
  const raw = readJson(file);
  if (!raw) { vscode.window.showErrorMessage('task-panel.json lỗi cú pháp, sửa trước đã.'); return; }
  raw.tasks = (raw.tasks || []).filter((t) => t.label !== label);
  const task = { label, command, category: category || 'Run' };
  if (cwd) task.cwd = cwd;
  raw.tasks.push(task);
  fs.writeFileSync(file, JSON.stringify(raw, null, 2) + '\n');
  refresh();
}

// ---------- UI ----------

function statusOf(id) {
  const r = runs.get(id);
  if (!r) return { status: 'idle' };
  if (r.terminal.exitStatus !== undefined && r.status === 'running') r.status = 'stopped';
  return { status: r.status, exitCode: r.exitCode, startedAt: r.startedAt, detectedUrl: r.detectedUrl };
}

function refresh() {
  const running = [...runs.values()].filter((r) => r.status === 'running').length;
  if (statusItem) {
    statusItem.text = running ? `$(terminal) ${running} task đang chạy` : '$(terminal) Tasks';
    statusItem.show();
  }
  provider?.post();
}

class PanelProvider {
  constructor(ctx) { this.ctx = ctx; }

  resolveWebviewView(view) {
    this.view = view;
    view.webview.options = { enableScripts: true };
    view.webview.html = this.html(view.webview);
    view.webview.onDidReceiveMessage(async (m) => {
      switch (m.type) {
        case 'ready': this.post(); break;
        case 'run': runTask(findTask(m.id)); break;
        case 'stop': stopTask(m.id); break;
        case 'restart': restartTask(m.id); break;
        case 'show': runs.get(m.id)?.terminal.show(); break;
        case 'url': vscode.env.openExternal(vscode.Uri.parse(m.url)); break;
        case 'group': runGroup(m.root, m.name); break;
        case 'addTask': addTask(m.root); break;
        case 'pin': { const t = findTask(m.id); if (t) addTask(t.root, t); break; }
        case 'openConfig': openConfig(m.root); break;
        case 'stopAll': stopAll(); break;
      }
    });
    view.onDidChangeVisibility(() => view.visible && this.post());
  }

  post() {
    if (!this.view) return;
    const folders = loadAll().map((f) => ({
      ...f,
      tasks: f.tasks.map((t) => {
        const st = statusOf(t.id);
        return { id: t.id, label: t.label, command: t.command, cwd: t.cwd, category: t.category, description: t.description, icon: t.icon, url: t.url || st.detectedUrl, source: t.source, ...st };
      }),
    }));
    this.view.webview.postMessage({ type: 'state', folders });
  }

  html(webview) {
    const nonce = Math.random().toString(36).slice(2) + Date.now().toString(36);
    const js = fs.readFileSync(path.join(this.ctx.extensionPath, 'media', 'panel.js'), 'utf8');
    const css = fs.readFileSync(path.join(this.ctx.extensionPath, 'media', 'panel.css'), 'utf8');
    return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';">
<style>${css}</style></head><body>
<div class="toolbar"><input id="q" type="search" placeholder="Lọc task…" /></div>
<div id="root"></div>
<script nonce="${nonce}">${js}</script></body></html>`;
  }
}

// ---------- vòng đời ----------

function activate(ctx) {
  provider = new PanelProvider(ctx);
  ctx.subscriptions.push(vscode.window.registerWebviewViewProvider('taskPanel.view', provider, { webviewOptions: { retainContextWhenHidden: true } }));

  statusItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50);
  statusItem.command = 'taskPanel.runTask';
  statusItem.tooltip = 'Task Panel: chạy task';
  ctx.subscriptions.push(statusItem);

  ctx.subscriptions.push(
    vscode.commands.registerCommand('taskPanel.refresh', refresh),
    vscode.commands.registerCommand('taskPanel.openConfig', () => openConfig()),
    vscode.commands.registerCommand('taskPanel.addTask', () => addTask()),
    vscode.commands.registerCommand('taskPanel.stopAll', stopAll),
    vscode.commands.registerCommand('taskPanel.runTask', async () => {
      const items = loadAll().flatMap((f) => f.tasks.map((t) => ({
        label: `${statusOf(t.id).status === 'running' ? '$(sync~spin) ' : ''}${t.label}`,
        description: t.command,
        detail: t.category,
        task: t,
      })));
      const pick = await vscode.window.showQuickPick(items, { placeHolder: 'Chọn task để chạy', matchOnDescription: true });
      if (pick) runTask(pick.task);
    }),
  );

  // Trạng thái từ shell integration: bắt đầu / kết thúc lệnh trong terminal của task.
  const byTerminal = (term) => [...runs.values()].find((r) => r.terminal === term);
  if (vscode.window.onDidEndTerminalShellExecution) {
    ctx.subscriptions.push(
      vscode.window.onDidStartTerminalShellExecution((e) => {
        const r = byTerminal(e.terminal);
        if (!r) return;
        r.execution = e.execution;
        if (r.status !== 'stopping') { r.status = 'running'; refresh(); }
        watchExecutionOutput(r, e.execution);
      }),
      vscode.window.onDidEndTerminalShellExecution((e) => {
        const r = byTerminal(e.terminal);
        if (!r) return;
        r.exitCode = e.exitCode;
        r.status = r.status === 'stopping' ? 'stopped' : e.exitCode === 0 ? 'success' : 'failed';
        refresh();
      }),
    );
  }
  ctx.subscriptions.push(vscode.window.onDidCloseTerminal((term) => {
    for (const [id, r] of runs) if (r.terminal === term) runs.delete(id);
    refresh();
  }));

  const watch = (glob) => {
    const w = vscode.workspace.createFileSystemWatcher(glob);
    w.onDidChange(refresh); w.onDidCreate(refresh); w.onDidDelete(refresh);
    ctx.subscriptions.push(w);
  };
  watch('**/.vscode/task-panel.json');
  watch('{package.json,*/package.json,Makefile,*/Makefile,go.mod,*/go.mod}');
  ctx.subscriptions.push(
    vscode.workspace.onDidChangeWorkspaceFolders(refresh),
    vscode.workspace.onDidChangeConfiguration((e) => e.affectsConfiguration('taskPanel') && refresh()),
  );
  refresh();
}

function deactivate() {}

module.exports = { activate, deactivate, _detectTasks: detectTasks, _extractLocalUrl: extractLocalUrl };
