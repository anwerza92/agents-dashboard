const MAX_ACTIVITY = 40;
const MAX_ERRORS = 12;
const STUCK_TOOL_MS = 2 * 60 * 1000;
const STALLED_MS = 5 * 60 * 1000;
const ABANDONED_MS = 3 * 60 * 60 * 1000;
const WAITING_MAX_MS = 24 * 60 * 60 * 1000;

const QUIET_TOOLS = new Set([
  'mcp__ccd_turn__update_plan',
  'mcp__ccd_turn__wrap_up',
  'TodoWrite',
  'ToolSearch',
  'TaskUpdate',
  'TaskList',
  'TaskGet',
  'SubagentHandback',
]);
const ESCALATE = { error: 3, blocked: 2, waiting: 1 };
const RESTING = new Set(['done', 'idle']);
const HELPER_TOOLS = new Set(['Agent', 'Task']);
const DENIAL_RE = /permission for this action was denied|doesn't want to proceed|user rejected|was rejected by the user|denied by/i;

export function createState(sessionId, { sidechain = false } = {}) {
  return {
    sessionId,
    sidechain,
    cwd: null,
    gitBranch: null,
    entrypoint: null,
    model: null,
    customTitle: null,
    aiTitle: null,
    agentName: null,
    firstPrompt: null,
    lastPrompt: null,
    lastPromptAt: null,
    startedAt: null,
    lastAt: null,
    turnOpen: false,
    turns: 0,
    pending: new Map(),
    lastAssistantText: null,
    askingUser: false,
    askText: null,
    interrupted: false,
    endedAfter: null,
    lastResult: null,
    recap: null,
    tasks: [],
    activity: [],
    errors: [],
    errorCount: 0,
    deniedCount: 0,
    consecutiveErrors: 0,
    apiError: null,
    filesTouched: [],
    toolCount: 0,
    cost: null,
    linesAdded: null,
    linesRemoved: null,
  };
}

export function feedRecord(s, rec) {
  if (!rec || typeof rec !== 'object') return;
  const ts = rec.timestamp ? Date.parse(rec.timestamp) : NaN;
  if (!Number.isNaN(ts)) {
    if (s.startedAt == null) s.startedAt = ts;
    if (s.lastAt == null || ts > s.lastAt) s.lastAt = ts;
  }
  if (rec.isSidechain && !s.sidechain) return;
  if (rec.cwd) s.cwd = rec.cwd;
  if (rec.gitBranch) s.gitBranch = rec.gitBranch;
  if (rec.entrypoint) s.entrypoint = rec.entrypoint;
  const at = Number.isNaN(ts) ? s.lastAt : ts;

  switch (rec.type) {
    case 'custom-title':
      if (rec.customTitle) s.customTitle = rec.customTitle;
      break;
    case 'ai-title':
      if (rec.aiTitle) s.aiTitle = rec.aiTitle;
      break;
    case 'agent-name':
      if (rec.agentName) s.agentName = rec.agentName;
      break;
    case 'cost-state':
      s.cost = toNum(rec.totalCostUSD);
      s.linesAdded = toNum(rec.totalLinesAdded);
      s.linesRemoved = toNum(rec.totalLinesRemoved);
      break;
    case 'system':
      onSystem(s, rec, at);
      break;
    case 'user':
      onUser(s, rec, at);
      break;
    case 'assistant':
      onAssistant(s, rec, at);
      break;
  }
}

function onSystem(s, rec, at) {
  const sub = rec.subtype;
  if (sub === 'turn_duration' || sub === 'stop_hook_summary') {
    endTurn(s);
  } else if (sub === 'away_summary' && rec.content) {
    s.recap = { text: clip(String(rec.content), 600), at };
  } else if (sub === 'api_error' || rec.level === 'error') {
    const text = clip(cleanText(String(rec.content ?? rec.error ?? 'API error')), 240);
    s.apiError = { text, at };
    pushError(s, { at, tool: 'API', text, kind: 'api' });
  }
}

function onUser(s, rec, at) {
  if (rec.isCompactSummary) return;
  const content = rec.message?.content;
  const blocks = Array.isArray(content) ? content : null;
  const results = blocks ? blocks.filter((b) => b && b.type === 'tool_result') : [];

  for (const r of results) onToolResult(s, r, rec, at);
  if (results.length) return;
  if (rec.isMeta) return;

  const raw = typeof content === 'string'
    ? content
    : (blocks || []).filter((b) => b?.type === 'text').map((b) => b.text).join('\n');
  if (/^\s*<(task-notification|side-sessions-event|ci-monitor-event)[\s>]/.test(raw)) return;
  if (/^\s*\[Request interrupted/.test(raw)) {
    s.interrupted = true;
    endTurn(s);
    return;
  }
  const text = cleanText(raw);
  if (!text) return;

  s.lastPrompt = clip(text, 400);
  s.lastPromptAt = at;
  if (!s.firstPrompt) s.firstPrompt = clip(text, 200);
  s.turnOpen = true;
  s.turns += 1;
  s.pending.clear();
  s.lastAssistantText = null;
  s.askingUser = false;
  s.askText = null;
  s.interrupted = false;
  s.endedAfter = null;
  s.lastResult = null;
  s.consecutiveErrors = 0;
  s.apiError = null;
}

function onToolResult(s, r, rec, at) {
  const p = s.pending.get(r.tool_use_id);
  s.pending.delete(r.tool_use_id);
  const tool = p?.name ?? 'tool';
  const item = s.activity.find((a) => a.id === r.tool_use_id);
  const text = cleanText(resultText(r.content));

  if (p?.name === 'TaskCreate') {
    const id = rec.toolUseResult?.task?.id ?? (text.match(/#(\d+)/) || [])[1];
    const t = s.tasks.find((x) => x.toolUseId === r.tool_use_id);
    if (t && id != null) t.id = String(id);
  }

  if (r.is_error) {
    const denied = DENIAL_RE.test(text);
    if (item) item.ok = false;
    s.consecutiveErrors += 1;
    s.lastResult = denied ? 'denied' : 'error';
    if (denied) s.deniedCount += 1;
    pushError(s, { at, tool: prettyTool(tool), text: clip(text || 'Tool call failed', 240), kind: denied ? 'denied' : 'error' });
  } else {
    if (item) item.ok = true;
    s.consecutiveErrors = 0;
    s.lastResult = 'ok';
  }
}

function onAssistant(s, rec, at) {
  const msg = rec.message || {};
  if (msg.model && msg.model !== '<synthetic>') s.model = msg.model;
  s.turnOpen = true;

  if (rec.isApiErrorMessage || rec.error) {
    const text = clip(cleanText(blockText(msg.content)) || String(rec.error || 'API error'), 240);
    s.apiError = { text, at };
    pushError(s, { at, tool: 'API', text, kind: 'api' });
  } else {
    s.apiError = null;
  }

  for (const b of Array.isArray(msg.content) ? msg.content : []) {
    if (b?.type === 'text' && b.text?.trim()) {
      s.lastAssistantText = clip(b.text.trim(), 600);
    } else if (b?.type === 'tool_use') {
      onToolUse(s, b, at);
    }
  }

  if (msg.stop_reason === 'end_turn') endTurn(s);
}

function onToolUse(s, b, at) {
  const input = b.input || {};
  s.toolCount += 1;
  s.pending.set(b.id, { name: b.name, at });

  switch (b.name) {
    case 'mcp__ccd_turn__update_plan':
      applyPlan(s, input);
      break;
    case 'TodoWrite':
      if (Array.isArray(input.todos)) {
        s.tasks = input.todos.map((t) => ({ content: String(t.content ?? ''), status: normStatus(t.status) }));
      }
      break;
    case 'TaskCreate':
      s.tasks.push({ id: null, toolUseId: b.id, content: String(input.subject ?? input.title ?? input.description ?? 'Task'), status: 'pending' });
      break;
    case 'TaskUpdate': {
      const t = s.tasks.find((x) => x.id != null && x.id === String(input.taskId));
      if (t) {
        if (input.status === 'deleted') s.tasks.splice(s.tasks.indexOf(t), 1);
        else if (input.status) t.status = normStatus(input.status);
        if (input.subject) t.content = String(input.subject);
      }
      break;
    }
    case 'mcp__ccd_turn__wrap_up':
      for (const t of s.tasks) t.status = 'completed';
      if (input.recap) s.recap = { text: clip(String(input.recap), 600), at };
      if (input.ask) {
        s.askingUser = true;
        s.askText = clip(String(input.ask), 200);
      }
      break;
    case 'AskUserQuestion': {
      const q = input.questions?.[0]?.question;
      s.askText = q ? clip(String(q), 200) : 'Asked you a question';
      break;
    }
  }

  const fp = input.file_path || input.notebook_path;
  if (fp && ['Edit', 'MultiEdit', 'Write', 'NotebookEdit'].includes(b.name)) {
    s.filesTouched = [fp, ...s.filesTouched.filter((f) => f !== fp)].slice(0, 200);
  }

  if (!QUIET_TOOLS.has(b.name)) {
    s.activity.push({ id: b.id, at, tool: b.name, label: labelFor(b.name, input), ok: null });
    if (s.activity.length > MAX_ACTIVITY) s.activity.shift();
  }
}

function applyPlan(s, input) {
  if (Array.isArray(input.items)) {
    s.tasks = input.items.map((t) => ({ content: String(t.content ?? ''), status: normStatus(t.status) }));
    return;
  }
  if (input.advance) {
    const cur = s.tasks.findIndex((t) => t.status === 'in_progress');
    if (cur >= 0) s.tasks[cur].status = 'completed';
    const next = s.tasks.findIndex((t, i) => i > cur && t.status === 'pending');
    if (next >= 0) s.tasks[next].status = 'in_progress';
  }
  for (const n of input.done || []) if (s.tasks[n - 1]) s.tasks[n - 1].status = 'completed';
  if (input.start && s.tasks[input.start - 1]) {
    for (const t of s.tasks) if (t.status === 'in_progress') t.status = 'pending';
    s.tasks[input.start - 1].status = 'in_progress';
  }
}

function endTurn(s) {
  if (!s.turnOpen && !s.pending.size) return;
  s.turnOpen = false;
  s.endedAfter = s.lastResult === 'denied' || s.lastResult === 'error' ? s.lastResult : null;
  if (!s.askingUser && s.lastAssistantText && /\?\s*$/.test(s.lastAssistantText)) {
    s.askingUser = true;
    s.askText = clip(lastSentence(s.lastAssistantText), 200);
  }
  s.pending.clear();
}

export function deriveStatus(s, now, extraActivityAt = 0, runningHelpers = 0) {
  const lastAt = Math.max(s.lastAt ?? 0, extraActivityAt);
  const idle = now - lastAt;

  if (s.turnOpen) {
    if (idle > ABANDONED_MS) return { status: 'idle', reason: `Left mid-task ${ago(idle)}` };
    const pend = [...s.pending.values()];
    const ask = pend.find((p) => p.name === 'AskUserQuestion');
    if (ask) return { status: 'waiting', reason: s.askText || 'Asked you a question' };
    if (s.apiError && idle > 30_000) return { status: 'error', reason: `API error: ${s.apiError.text}` };
    if (s.consecutiveErrors >= 3) return { status: 'error', reason: `${s.consecutiveErrors} failed steps in a row` };
    const blocking = pend.find((p) => !HELPER_TOOLS.has(p.name));
    if (blocking && idle > STUCK_TOOL_MS) {
      return { status: 'blocked', reason: `Stuck on ${prettyTool(blocking.name)} for ${dur(idle)}, probably waiting for your approval` };
    }
    if (!pend.length && idle > STALLED_MS) return { status: 'blocked', reason: `No progress for ${dur(idle)}` };
    if (pend.some((p) => HELPER_TOOLS.has(p.name))) return { status: 'working', reason: 'Waiting on helper agents' };
    return { status: 'working', reason: currentStep(s) };
  }

  if (runningHelpers) {
    return { status: 'working', reason: `${runningHelpers} helper agent${runningHelpers > 1 ? 's' : ''} still running` };
  }
  if (s.interrupted) return { status: 'idle', reason: 'Stopped by you' };
  if (s.apiError) return { status: 'error', reason: `API error: ${s.apiError.text}` };
  if (s.endedAfter === 'denied') {
    const e = s.errors[s.errors.length - 1];
    return { status: 'blocked', reason: `Action denied${e ? ` on ${e.tool}` : ''}, needs you to decide` };
  }
  if (s.endedAfter === 'error') return { status: 'error', reason: 'Ended right after a failed step' };
  if (s.askingUser && idle < WAITING_MAX_MS) return { status: 'waiting', reason: s.askText || 'Waiting for your reply' };
  return { status: 'done', reason: `Finished ${ago(idle)}` };
}

export function deriveHelperStatus(s, finished, now) {
  if (finished) {
    return s.apiError ? { status: 'error', reason: `API error: ${s.apiError.text}` } : { status: 'done', reason: 'Handed back its work' };
  }
  if (!s.turns && !s.toolCount) return { status: 'working', reason: 'Starting up' };
  if (!s.turnOpen && !s.pending.size) {
    if (s.endedAfter === 'error') return { status: 'error', reason: 'Stopped right after a failed step' };
    return { status: 'done', reason: 'Finished' };
  }
  const st = deriveStatus(s, now);
  return st.status === 'waiting' && !s.pending.size ? { status: 'done', reason: 'Finished' } : st;
}

function summarizeHelper(h, now) {
  const s = h.state;
  const meta = h.meta || {};
  const type = meta.agentType || 'Helper';
  const finished = Boolean(meta.finished);
  const { status, reason } = deriveHelperStatus(s, finished, now);
  const done = s.tasks.filter((t) => t.status === 'completed').length;
  return {
    id: h.id,
    type,
    description: meta.description || s.firstPrompt || '',
    depth: meta.spawnDepth || 1,
    status,
    reason,
    active: !finished && !RESTING.has(status),
    startedAt: s.startedAt,
    lastAt: Math.max(s.lastAt ?? 0, h.mtime ?? 0),
    taskProgress: { done, total: s.tasks.length },
    toolCount: s.toolCount,
    errorCount: s.errorCount,
    lastStep: s.activity[s.activity.length - 1]?.label || null,
  };
}

function currentStep(s) {
  const t = s.tasks.find((x) => x.status === 'in_progress');
  if (t) return t.content;
  const a = s.activity[s.activity.length - 1];
  return a ? a.label : 'Thinking';
}

export function summarize(s, now, { helpers = [], fileMtime = 0 } = {}) {
  const helperSums = helpers.map((h) => summarizeHelper(h, now)).sort((a, b) => b.lastAt - a.lastAt);
  const active = helperSums.filter((h) => h.active);
  const helperActiveAt = active.reduce((m, h) => Math.max(m, h.lastAt), 0);
  let { status, reason } = deriveStatus(s, now, helperActiveAt, active.length);
  const worst = active.filter((h) => ESCALATE[h.status]).sort((a, b) => ESCALATE[b.status] - ESCALATE[a.status])[0];
  if (worst && ESCALATE[worst.status] > (ESCALATE[status] || 0)) {
    status = worst.status;
    reason = `${worst.type} helper: ${worst.reason}`;
  } else if (status === 'working' && active.length && /helper/.test(reason)) {
    const h = active[0];
    reason = `${h.type} helper: ${h.lastStep || h.description}${active.length > 1 ? ` (+${active.length - 1} more)` : ''}`;
  }

  const tag = (h) => h.meta?.agentType || 'Helper';
  const errors = [
    ...s.errors,
    ...helpers.flatMap((h) => h.state.errors.map((e) => ({ ...e, helper: tag(h) }))),
  ].sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
  const activity = [
    ...s.activity,
    ...helpers.flatMap((h) => h.state.activity.map((a) => ({ ...a, helper: tag(h) }))),
  ].sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
  const files = [...new Set([...s.filesTouched, ...helpers.flatMap((h) => h.state.filesTouched)])];

  const project = projectOf(s.cwd);
  const done = s.tasks.filter((t) => t.status === 'completed').length;
  return {
    id: s.sessionId,
    project: project.name,
    projectPath: project.path,
    title: s.customTitle || s.aiTitle || s.agentName || s.firstPrompt || 'Untitled session',
    branch: s.gitBranch && s.gitBranch !== 'HEAD' ? s.gitBranch : null,
    entrypoint: s.entrypoint,
    model: s.model,
    status,
    reason,
    startedAt: s.startedAt,
    lastAt: Math.max(s.lastAt ?? 0, helperActiveAt) || fileMtime,
    lastPrompt: s.lastPrompt,
    recap: s.recap,
    askText: status === 'waiting' ? s.askText : null,
    tasks: s.tasks.map(({ content, status: st }) => ({ content, status: st })),
    taskProgress: { done, total: s.tasks.length },
    activity: activity.slice(0, 15).map(({ at, label, ok, tool, helper }) => ({ at, label, ok, tool, helper: helper || null })),
    errors: errors.slice(0, 8).map((e) => ({ ...e, helper: e.helper || null })),
    errorCount: s.errorCount + helpers.reduce((n, h) => n + h.state.errorCount, 0),
    deniedCount: s.deniedCount + helpers.reduce((n, h) => n + h.state.deniedCount, 0),
    filesTouched: { count: files.length, recent: files.slice(0, 8).map(shortPath(project.path)) },
    toolCount: s.toolCount,
    turns: s.turns,
    cost: s.cost,
    linesAdded: s.linesAdded,
    linesRemoved: s.linesRemoved,
    helpers: helperSums.slice(0, 15),
  };
}

export function hasContent(s) {
  return Boolean(s.cwd && (s.firstPrompt || s.toolCount));
}

export function projectOf(cwd) {
  if (!cwd) return { name: 'Unknown', path: '' };
  const root = cwd.split(/[\\/]\.claude[\\/]worktrees[\\/]/)[0];
  const name = root.split(/[\\/]/).filter(Boolean).pop() || root;
  return { name, path: root };
}

function pushError(s, e) {
  s.errorCount += 1;
  s.errors.push(e);
  if (s.errors.length > MAX_ERRORS) s.errors.shift();
}

function labelFor(name, input) {
  const base = (p) => (p ? String(p).split(/[\\/]/).pop() : 'file');
  switch (name) {
    case 'Edit':
    case 'MultiEdit':
      return `Edited ${base(input.file_path)}`;
    case 'Write':
      return `Wrote ${base(input.file_path)}`;
    case 'NotebookEdit':
      return `Edited notebook ${base(input.notebook_path)}`;
    case 'Read':
      return `Read ${base(input.file_path)}`;
    case 'Bash':
      return clip(input.description || input.command || 'Ran a command', 80);
    case 'Grep':
      return `Searched for "${clip(input.pattern || '', 40)}"`;
    case 'Glob':
      return `Listed ${clip(input.pattern || 'files', 50)}`;
    case 'Agent':
    case 'Task':
      return `Started helper: ${clip(input.description || input.subagent_type || 'agent', 60)}`;
    case 'WebSearch':
      return `Searched the web: ${clip(input.query || '', 50)}`;
    case 'WebFetch':
      return `Read ${hostOf(input.url)}`;
    case 'AskUserQuestion':
      return 'Asked you a question';
    case 'Skill':
      return `Loaded skill ${input.skill || ''}`.trim();
    case 'TaskCreate':
      return `Added task: ${clip(input.subject || '', 50)}`;
    default:
      return prettyTool(name);
  }
}

export function prettyTool(name) {
  if (!name) return 'tool';
  if (!name.startsWith('mcp__')) return name;
  const parts = name.split('__');
  return parts[parts.length - 1].replace(/_/g, ' ');
}

function hostOf(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return 'a web page';
  }
}

function shortPath(root) {
  return (p) =>
    root && (p.startsWith(root + '/') || p.startsWith(root + '\\'))
      ? p.slice(root.length + 1)
      : p.split(/[\\/]/).slice(-2).join('/');
}

function resultText(c) {
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) return c.filter((x) => x?.type === 'text').map((x) => x.text).join('\n');
  return '';
}

function blockText(c) {
  return resultText(c);
}

export function cleanText(t) {
  return String(t || '')
    .replace(/<(system-reminder|local-command-caveat|local-command-stdout|command-message|command-args|user-prompt-submit-hook)>[\s\S]*?<\/\1>/g, '')
    .replace(/<command-name>([\s\S]*?)<\/command-name>/g, '$1')
    .replace(/<\/?tool_use_error>/g, '')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function lastSentence(t) {
  const parts = t.replace(/\s+/g, ' ').split(/(?<=[.!?])\s+/);
  return parts[parts.length - 1] || t;
}

function normStatus(st) {
  return st === 'completed' || st === 'in_progress' ? st : 'pending';
}

function toNum(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function clip(t, n) {
  t = String(t);
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
}

function dur(ms) {
  const m = Math.round(ms / 60000);
  if (m < 60) return `${Math.max(1, m)}m`;
  const h = Math.floor(m / 60);
  return h < 48 ? `${h}h ${m % 60}m` : `${Math.floor(h / 24)}d`;
}

function ago(ms) {
  return ms < 60000 ? 'just now' : `${dur(ms)} ago`;
}
