(() => {
  const vscode = acquireVsCodeApi();
  const root = document.getElementById('root');
  const q = document.getElementById('q');
  const saved = vscode.getState() || {};
  const collapsed = new Set(saved.collapsed || []);
  q.value = saved.q || '';
  let state = { folders: [] };

  const send = (type, extra) => vscode.postMessage({ type, ...extra });
  const save = () => vscode.setState({ q: q.value, collapsed: [...collapsed] });
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const STATUS = {
    idle: ['', 'Chưa chạy'],
    running: ['running', 'Đang chạy'],
    stopping: ['stopping', 'Đang dừng…'],
    stopped: ['stopped', 'Đã dừng'],
    success: ['success', 'Xong (exit 0)'],
    failed: ['failed', 'Lỗi'],
  };

  const ago = (t) => {
    if (!t) return '';
    const s = Math.floor((Date.now() - t) / 1000);
    if (s < 60) return `${s}s`;
    if (s < 3600) return `${Math.floor(s / 60)}m`;
    return `${Math.floor(s / 3600)}h${Math.floor((s % 3600) / 60)}m`;
  };

  function taskRow(t) {
    const [cls, text] = STATUS[t.status] || STATUS.idle;
    const live = t.status === 'running' || t.status === 'stopping';
    const tip = `${t.command}${t.cwd ? `\n(cwd: ${t.cwd})` : ''}${t.description && t.description !== t.command ? `\n${t.description}` : ''}`;
    const statusText = t.status === 'failed' ? `Lỗi (exit ${t.exitCode})` : t.status === 'running' ? `${text} · ${ago(t.startedAt)}` : text;
    return `<div class="task ${cls}" title="${esc(tip)}">
      <span class="dot" title="${esc(statusText)}"></span>
      <div class="info" data-act="${live ? 'show' : 'run'}" data-id="${esc(t.id)}">
        <div class="label">${t.icon ? `<span class="ic">${esc(t.icon)}</span>` : ''}${esc(t.label)}</div>
        <div class="cmd">${esc(t.command)}${t.status !== 'idle' ? ` · <span class="st">${esc(statusText)}</span>` : ''}</div>
        ${t.url && live ? `<div class="url-row"><a class="url-link" data-act="url" data-url="${esc(t.url)}" title="Mở ${esc(t.url)}">↗ ${esc(t.url)}</a></div>` : ''}
      </div>
      <div class="btns">
        ${t.url && live ? `<button data-act="url" data-url="${esc(t.url)}" title="Mở ${esc(t.url)}">↗</button>` : ''}
        ${t.source === 'auto' ? `<button class="ghost" data-act="pin" data-id="${esc(t.id)}" title="Lưu vào task-panel.json">＋</button>` : ''}
        ${t.status !== 'idle' ? `<button class="ghost" data-act="show" data-id="${esc(t.id)}" title="Xem terminal">▤</button>` : ''}
        ${live
          ? `<button data-act="restart" data-id="${esc(t.id)}" title="Chạy lại">↻</button><button class="stop" data-act="stop" data-id="${esc(t.id)}" title="Dừng">■</button>`
          : `<button class="play" data-act="run" data-id="${esc(t.id)}" title="Chạy">▶</button>`}
      </div>
    </div>`;
  }

  function render() {
    const filter = q.value.trim().toLowerCase();
    const multi = state.folders.length > 1;
    if (!state.folders.length) {
      root.innerHTML = '<p class="empty">Mở một thư mục dự án để xem task.</p>';
      return;
    }
    const runningCount = state.folders.reduce((n, f) => n + f.tasks.filter((t) => t.status === 'running').length, 0);
    let html = runningCount ? `<div class="summary"><span>${runningCount} task đang chạy</span><button class="link" data-act="stopAll">Dừng tất cả</button></div>` : '';

    for (const f of state.folders) {
      if (multi) html += `<h2>${esc(f.name)}</h2>`;
      if (f.error) html += `<p class="err">⚠ ${esc(f.error)} — <a data-act="openConfig" data-root="${esc(f.root)}">mở file</a></p>`;
      if (f.groups?.length && !filter) {
        html += '<div class="groups">' + f.groups.map((g) => `<button class="chip" data-act="group" data-root="${esc(f.root)}" data-name="${esc(g.name)}" title="${esc(g.tasks.join(', '))}">▶ ${esc(g.name)}</button>`).join('') + '</div>';
      }
      const tasks = f.tasks.filter((t) => !filter || `${t.label} ${t.command} ${t.category}`.toLowerCase().includes(filter));
      const cats = [];
      for (const t of tasks) {
        let c = cats.find((x) => x.name === t.category);
        if (!c) cats.push((c = { name: t.category, tasks: [] }));
        c.tasks.push(t);
      }
      // mục do người dùng định nghĩa lên trước, mục tự phát hiện xuống cuối
      cats.sort((a, b) => (a.name.startsWith('Tự phát hiện') ? 1 : 0) - (b.name.startsWith('Tự phát hiện') ? 1 : 0));
      for (const c of cats) {
        const key = `${f.root}|${c.name}`;
        const isCollapsed = !filter && (collapsed.has(key) || (c.name.startsWith('Tự phát hiện') && !collapsed.has('!' + key) && f.configExists));
        const live = c.tasks.filter((t) => t.status === 'running').length;
        html += `<section><h3 data-act="toggle" data-key="${esc(key)}" data-auto="${c.name.startsWith('Tự phát hiện') && f.configExists ? 1 : 0}">
          <span class="chev">${isCollapsed ? '▸' : '▾'}</span>${esc(c.name)}<span class="count">${live ? `${live}/` : ''}${c.tasks.length}</span></h3>
          ${isCollapsed ? '' : c.tasks.map(taskRow).join('')}</section>`;
      }
      if (!tasks.length && !filter) html += '<p class="empty">Chưa có task nào.</p>';
      html += `<div class="footer"><button class="link" data-act="addTask" data-root="${esc(f.root)}">＋ Thêm task</button>
        <button class="link" data-act="openConfig" data-root="${esc(f.root)}">${f.configExists ? 'Sửa task-panel.json' : 'Tạo task-panel.json'}</button></div>`;
    }
    root.innerHTML = html;
  }

  root.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (!el) return;
    const { act, id, url, root: r, name, key, auto } = el.dataset;
    if (act === 'toggle') {
      // nhóm tự phát hiện mặc định gập: dùng khoá "!" để nhớ là người dùng đã mở ra
      if (auto === '1') {
        if (collapsed.has('!' + key)) collapsed.delete('!' + key); else collapsed.add('!' + key);
      } else if (collapsed.has(key)) collapsed.delete(key); else collapsed.add(key);
      save(); render(); return;
    }
    send(act, { id, url, root: r, name });
  });

  q.addEventListener('input', () => { save(); render(); });
  window.addEventListener('message', (e) => {
    if (e.data.type === 'state') { state = e.data; render(); }
  });
  setInterval(() => { if (state.folders.some((f) => f.tasks.some((t) => t.status === 'running'))) render(); }, 10000);
  send('ready');
})();
