import { Office } from './office.js';
import { STATUS } from './robot.js';

const ORDER = ['working', 'waiting', 'blocked', 'error', 'done', 'idle'];
const $ = (s) => document.querySelector(s);
const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const store = {
  get(k, d) {
    try {
      const v = localStorage.getItem(`agent-office:${k}`);
      return v == null ? d : JSON.parse(v);
    } catch {
      return d;
    }
  },
  set(k, v) {
    try {
      localStorage.setItem(`agent-office:${k}`, JSON.stringify(v));
    } catch {}
  },
};

let snapshot = null;
let sessions = new Map();
let selectedId = null;
const filter = new Set();
let hours = store.get('hours', 24);
let lastChangeAt = 0;
let es = null;

const office = new Office($('#scene'), {
  onSelect: (id) => {
    selectedId = id;
    renderPanel(true);
  },
  onBackground: () => {
    if (selectedId) office.select(null, { focus: false });
  },
});

function connect() {
  es?.close();
  setLive('connecting');
  es = new EventSource(`/events?hours=${hours}`);
  es.onopen = () => setLive('live');
  es.onmessage = (e) => {
    lastChangeAt = Date.now();
    setLive('live');
    apply(JSON.parse(e.data));
  };
  es.onerror = () => setLive(es.readyState === EventSource.CLOSED ? 'down' : 'connecting');
}

function setLive(state) {
  $('#live').dataset.state = state;
  tick();
}

function apply(snap) {
  snapshot = snap;
  sessions = new Map(snap.projects.flatMap((p) => p.sessions).map((s) => [s.id, s]));
  office.setData(snap);
  if (selectedId && !sessions.has(selectedId)) selectedId = null;
  renderChips();
  renderAttention();
  renderPanel();
  $('#empty').hidden = sessions.size > 0;
  $('#empty p').textContent = `No Claude Code sessions in the ${windowLabel()}. Start one and its robot will roll in here.`;
}

function windowLabel() {
  return { 24: 'last 24 hours', 72: 'last 3 days', 168: 'last 7 days' }[hours] || `last ${hours} hours`;
}

function renderChips() {
  const c = snapshot?.counts || {};
  $('#chips').innerHTML = ORDER.filter((k) => k !== 'idle' || c.idle)
    .map(
      (k) => `<button type="button" class="chip" data-status="${k}" title="${STATUS[k].label}" aria-pressed="${filter.has(k)}" ${c[k] ? '' : 'data-zero'}>
        <span class="dot"></span><span class="num">${c[k] || 0}</span><span class="lbl">${STATUS[k].label}</span></button>`,
    )
    .join('');
  $('#chips').classList.toggle('filtering', filter.size > 0);
}

$('#chips').addEventListener('click', (e) => {
  const b = e.target.closest('.chip');
  if (!b) return;
  const k = b.dataset.status;
  filter.has(k) ? filter.delete(k) : filter.add(k);
  office.setFilter(filter);
  renderChips();
});

function renderAttention() {
  const ids = snapshot?.attention || [];
  const el = $('#attention');
  if (!sessions.size) {
    el.hidden = true;
    return;
  }
  el.hidden = false;
  if (!ids.length) {
    el.innerHTML = `<h2>Needs attention</h2><p class="clear"><span class="ok-icon">✓</span>All clear. Nothing needs you right now.</p>`;
    return;
  }
  el.innerHTML =
    `<h2>Needs attention <span class="count">${ids.length}</span></h2><ul>` +
    ids
      .map((id) => {
        const s = sessions.get(id);
        return `<li><button type="button" class="att" data-id="${esc(id)}" data-status="${s.status}" aria-current="${id === selectedId}">
          <span class="bar"></span>
          <span class="att-main">
            <span class="att-top"><span class="tag">${STATUS[s.status].label}</span><span class="proj">${esc(s.project)}</span><time data-ts="${s.lastAt}"></time></span>
            <span class="att-title">${esc(s.title)}</span>
            <span class="att-reason">${esc(s.reason)}</span>
          </span></button></li>`;
      })
      .join('') +
    '</ul>';
  tick();
}

$('#attention').addEventListener('click', (e) => {
  const b = e.target.closest('.att');
  if (b) office.select(b.dataset.id);
});

function renderPanel(scrollTop = false) {
  const panel = $('#panel');
  const body = $('#panel-body');
  const s = selectedId && sessions.get(selectedId);
  document.querySelectorAll('.att').forEach((b) => b.setAttribute('aria-current', String(b.dataset.id === selectedId)));
  if (!s) {
    panel.hidden = true;
    return;
  }
  const keep = scrollTop ? 0 : body.scrollTop;
  panel.hidden = false;
  panel.dataset.status = s.status;

  const meta = [
    `<strong>${esc(s.project)}</strong>`,
    s.branch && `<span class="branch">⎇ ${esc(s.branch)}</span>`,
    entryLabel(s.entrypoint) && esc(entryLabel(s.entrypoint)),
  ]
    .filter(Boolean)
    .join('<span class="sep">·</span>');

  const pct = s.taskProgress.total ? Math.round((s.taskProgress.done / s.taskProgress.total) * 100) : 0;
  const tasks = s.tasks.length
    ? `<section><h3>Tasks <span class="muted">${s.taskProgress.done} of ${s.taskProgress.total}</span></h3>
        <div class="progress" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100"><i style="width:${pct}%"></i></div>
        <ul class="tasks">${s.tasks.map((t) => `<li data-st="${t.status}"><span class="box"></span><span>${esc(t.content)}</span></li>`).join('')}</ul></section>`
    : '';

  const problems = s.errors.length
    ? `<section><h3>Problems <span class="muted">${s.errorCount} total${s.deniedCount ? `, ${s.deniedCount} denied` : ''}</span></h3>
        <ul class="problems">${s.errors
          .map(
            (e) => `<li data-kind="${e.kind}"><div class="p-top"><span class="kind">${{ denied: 'Denied', error: 'Failed', api: 'API' }[e.kind]}</span>
              ${e.helper ? `<span class="who">${esc(e.helper)}</span>` : ''}<span class="tool">${esc(e.tool)}</span><time data-ts="${e.at}"></time></div><p>${esc(e.text)}</p></li>`,
          )
          .join('')}</ul></section>`
    : '';

  const activity = s.activity.length
    ? `<section><h3>Recent activity</h3><ol class="timeline">${s.activity
        .map(
          (a) => `<li data-ok="${a.ok}"><span class="mark">${a.ok === false ? '✕' : a.ok ? '✓' : '•'}</span><span class="what">${a.helper ? `<span class="who">${esc(a.helper)}</span>` : ''}${esc(a.label)}</span><time data-ts="${a.at}"></time></li>`,
        )
        .join('')}</ol></section>`
    : '';

  const activeHelpers = s.helpers.filter((h) => h.active).length;
  const helpers = s.helpers.length
    ? `<section><h3>Helper agents <span class="muted">${activeHelpers ? `${activeHelpers} active` : 'all finished'}</span></h3>
        <ul class="helpers">${s.helpers
          .map(
            (h) => `<li data-status="${h.status}" style="--depth:${h.depth - 1}">
              <span class="hdot"></span>
              <span class="h-main">
                <span class="h-top"><strong>${esc(h.type)}</strong><span class="h-status">${STATUS[h.status].label}</span><time data-ts="${h.lastAt}"></time></span>
                <span class="h-desc">${esc(h.description)}</span>
                ${h.active || h.status === 'error' ? `<span class="h-reason">${esc(h.reason)}</span>` : ''}
                <span class="h-meta">${h.toolCount} steps${h.taskProgress.total ? ` · ${h.taskProgress.done}/${h.taskProgress.total} tasks` : ''}${h.errorCount ? ` · <b>${h.errorCount} problem${h.errorCount > 1 ? 's' : ''}</b>` : ''}</span>
              </span></li>`,
          )
          .join('')}</ul></section>`
    : '';

  const files = s.filesTouched.count
    ? `<section><h3>Files changed <span class="muted">${s.filesTouched.count}</span></h3><ul class="files">${s.filesTouched.recent
        .map((f) => `<li>${esc(f)}</li>`)
        .join('')}${s.filesTouched.count > s.filesTouched.recent.length ? `<li class="more">+${s.filesTouched.count - s.filesTouched.recent.length} more</li>` : ''}</ul></section>`
    : '';

  body.innerHTML = `
    <header class="p-head">
      <div class="p-row">
        <span class="status-pill" data-status="${s.status}"><span class="dot"></span>${STATUS[s.status].label}</span>
        <button type="button" class="icon-btn close" id="close" aria-label="Close details">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
        </button>
      </div>
      <h2>${esc(s.title)}</h2>
      <p class="p-meta">${meta}</p>
    </header>
    <div class="reason" data-status="${s.status}">${esc(s.reason)}</div>
    ${s.askText && s.askText !== s.reason ? `<div class="ask"><span>Asking you</span>${esc(s.askText)}</div>` : ''}
    <dl class="stats">
      <div><dt>Last activity</dt><dd><time data-ts="${s.lastAt}"></time></dd></div>
      <div><dt>Started</dt><dd><time data-ts="${s.startedAt}"></time></dd></div>
      <div><dt>Cost</dt><dd>${s.cost != null ? `$${s.cost.toFixed(2)}` : '—'}</dd></div>
      <div><dt>Lines</dt><dd>${s.linesAdded != null ? `<span class="add">+${s.linesAdded}</span> <span class="del">−${s.linesRemoved}</span>` : '—'}</dd></div>
      <div><dt>Tool calls</dt><dd>${s.toolCount}</dd></div>
      <div><dt>Turns</dt><dd>${s.turns}</dd></div>
    </dl>
    ${tasks}
    ${problems}
    ${s.recap ? `<section><h3>Latest summary</h3><p class="recap">${esc(s.recap.text)}</p></section>` : ''}
    ${s.lastPrompt ? `<section><h3>Latest request</h3><blockquote>${esc(s.lastPrompt)}</blockquote></section>` : ''}
    ${helpers}
    ${activity}
    ${files}
    <footer class="p-foot">${esc(modelLabel(s.model))}<span class="sep">·</span><code>${esc(s.id.slice(0, 8))}</code></footer>`;
  body.scrollTop = keep;
  $('#close').addEventListener('click', () => office.select(null, { focus: false }));
  tick();
}

function entryLabel(e) {
  return { 'claude-desktop': 'Desktop app', cli: 'Terminal', 'sdk-ts': 'Agent SDK', 'sdk-py': 'Agent SDK', 'claude-vscode': 'VS Code' }[e] || e || '';
}

function modelLabel(m) {
  if (!m) return 'Unknown model';
  const x = m.match(/claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-|$)/);
  if (!x) return m;
  return `${x[1][0].toUpperCase()}${x[1].slice(1)} ${x[2]}${x[3] ? '.' + x[3] : ''}`;
}

function rel(ts) {
  if (!ts) return '—';
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (s < 10) return 'just now';
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

function tick() {
  document.querySelectorAll('time[data-ts]').forEach((t) => {
    const ts = Number(t.dataset.ts);
    t.textContent = rel(ts);
    if (ts) t.dateTime = new Date(ts).toISOString();
  });
  const state = $('#live').dataset.state;
  $('#live-text').textContent =
    state === 'live' ? (lastChangeAt ? `Live · last change ${rel(lastChangeAt)}` : 'Live') : state === 'down' ? 'Disconnected, retrying…' : 'Connecting…';
}
setInterval(tick, 1000);

$('#window').value = String(hours);
$('#window').addEventListener('change', (e) => {
  hours = Number(e.target.value);
  store.set('hours', hours);
  connect();
});
$('#reset').addEventListener('click', () => office.resetView());

window.addEventListener('keydown', (e) => {
  if (e.target.closest('input, select, textarea')) return;
  if (e.key === 'Escape' && selectedId) office.select(null, { focus: false });
  else if (e.key === 'r' || e.key === 'R') office.resetView();
  else if ((e.key === 'f' || e.key === 'F') && selectedId) office.focusRobot(selectedId);
});

connect();
