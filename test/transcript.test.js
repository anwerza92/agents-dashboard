import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createState, feedRecord, deriveStatus, summarize, cleanText, projectOf } from '../lib/transcript.js';

const T0 = Date.parse('2026-11-10T10:00:00Z');
const iso = (ms) => new Date(T0 + ms).toISOString();
const base = { cwd: '/Users/me/Repos/shop', sessionId: 's1', gitBranch: 'feat/cart', entrypoint: 'cli' };

const prompt = (ms, text) => ({ ...base, type: 'user', timestamp: iso(ms), message: { role: 'user', content: text } });
const toolUse = (ms, id, name, input = {}) => ({
  ...base,
  type: 'assistant',
  timestamp: iso(ms),
  message: { model: 'claude-opus-5-5', content: [{ type: 'tool_use', id, name, input }], stop_reason: 'tool_use' },
});
const result = (ms, id, { error = false, text = 'ok' } = {}) => ({
  ...base,
  type: 'user',
  timestamp: iso(ms),
  message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, is_error: error, content: text }] },
});
const say = (ms, text, stop = 'end_turn') => ({
  ...base,
  type: 'assistant',
  timestamp: iso(ms),
  message: { model: 'claude-opus-5-5', content: [{ type: 'text', text }], stop_reason: stop },
});

function run(records) {
  const s = createState('s1');
  for (const r of records) feedRecord(s, r);
  return s;
}

test('active turn with recent tool activity is working', () => {
  const s = run([prompt(0, 'Add cart'), toolUse(1000, 't1', 'Edit', { file_path: '/Users/me/Repos/shop/cart.js' }), result(2000, 't1')]);
  assert.equal(deriveStatus(s, T0 + 10_000).status, 'working');
  assert.deepEqual(s.filesTouched, ['/Users/me/Repos/shop/cart.js']);
});

test('tool pending for minutes is blocked (likely awaiting approval)', () => {
  const s = run([prompt(0, 'Deploy'), toolUse(1000, 't1', 'Bash', { command: 'npm run deploy', description: 'Deploy app' })]);
  assert.equal(deriveStatus(s, T0 + 30_000).status, 'working');
  const st = deriveStatus(s, T0 + 4 * 60_000);
  assert.equal(st.status, 'blocked');
  assert.match(st.reason, /Bash/);
});

test('pending helper agent does not count as stuck', () => {
  const s = run([prompt(0, 'Plan it'), toolUse(1000, 't1', 'Agent', { description: 'Planner' })]);
  assert.equal(deriveStatus(s, T0 + 4 * 60_000, T0 + 4 * 60_000 - 5000).status, 'working');
});

test('AskUserQuestion pending is waiting on you', () => {
  const s = run([prompt(0, 'Build it'), toolUse(1000, 't1', 'AskUserQuestion', { questions: [{ question: 'Which database?' }] })]);
  const st = deriveStatus(s, T0 + 5000);
  assert.equal(st.status, 'waiting');
  assert.equal(st.reason, 'Which database?');
});

test('turn ending with a question is waiting; plain end is done', () => {
  const q = run([prompt(0, 'Hi'), say(1000, 'I looked around. Should I use Postgres?')]);
  assert.equal(deriveStatus(q, T0 + 60_000).status, 'waiting');
  const d = run([prompt(0, 'Hi'), say(1000, 'Done. Tests pass.')]);
  assert.equal(deriveStatus(d, T0 + 60_000).status, 'done');
});

test('three failures in a row is an error', () => {
  const s = run([
    prompt(0, 'Fix tests'),
    toolUse(1, 'a', 'Bash'),
    result(2, 'a', { error: true, text: 'Exit code 1' }),
    toolUse(3, 'b', 'Bash'),
    result(4, 'b', { error: true, text: 'Exit code 1' }),
    toolUse(5, 'c', 'Bash'),
    result(6, 'c', { error: true, text: 'Exit code 1' }),
  ]);
  assert.equal(deriveStatus(s, T0 + 1000).status, 'error');
  assert.equal(s.errorCount, 3);
});

test('turn ending right after a denial is blocked', () => {
  const s = run([
    prompt(0, 'Push it'),
    toolUse(1, 'a', 'Bash', { command: 'git push' }),
    result(2, 'a', { error: true, text: 'Permission for this action was denied by the Claude Code auto mode classifier.' }),
    say(3, 'I could not push.'),
  ]);
  const st = deriveStatus(s, T0 + 5000);
  assert.equal(st.status, 'blocked');
  assert.equal(s.deniedCount, 1);
});

test('update_plan items, advance, and wrap_up track tasks', () => {
  const s = run([
    prompt(0, 'Go'),
    toolUse(1, 'p1', 'mcp__ccd_turn__update_plan', {
      items: [
        { content: 'A', status: 'in_progress' },
        { content: 'B', status: 'pending' },
        { content: 'C', status: 'pending' },
      ],
    }),
    toolUse(2, 'p2', 'mcp__ccd_turn__update_plan', { advance: true }),
  ]);
  assert.deepEqual(s.tasks.map((t) => t.status), ['completed', 'in_progress', 'pending']);
  assert.equal(deriveStatus(s, T0 + 100).reason, 'B');
  feedRecord(s, toolUse(3, 'w', 'mcp__ccd_turn__wrap_up', { recap: 'All done.' }));
  assert.ok(s.tasks.every((t) => t.status === 'completed'));
  assert.equal(s.recap.text, 'All done.');
  assert.equal(s.activity.length, 0);
});

test('TaskCreate / TaskUpdate track CLI tasks', () => {
  const s = run([
    prompt(0, 'Go'),
    toolUse(1, 'c1', 'TaskCreate', { subject: 'Write tests' }),
    { ...result(2, 'c1', { text: 'Task #4 created' }), toolUseResult: { task: { id: '4' } } },
    toolUse(3, 'u1', 'TaskUpdate', { taskId: '4', status: 'completed' }),
  ]);
  assert.deepEqual(s.tasks.map((t) => [t.content, t.status]), [['Write tests', 'completed']]);
});

test('background task notifications do not reopen a finished turn', () => {
  const s = run([prompt(0, 'Go'), say(1000, 'Started helpers.'), prompt(2000, '<task-notification>\n<task-id>a1</task-id>done</task-notification>')]);
  assert.equal(deriveStatus(s, T0 + 10 * 60_000).status, 'done');
  assert.equal(s.lastPrompt, 'Go');
});

test('running helpers keep a finished turn working', () => {
  const s = run([prompt(0, 'Go'), say(1000, 'Started helpers.')]);
  assert.equal(deriveStatus(s, T0 + 5000, T0 + 4000, 2).status, 'working');
});

test('interrupt marks idle, system tags are stripped from prompts', () => {
  const s = run([prompt(0, '<system-reminder>secret</system-reminder>Make it blue'), prompt(10, '[Request interrupted by user]')]);
  assert.equal(s.lastPrompt, 'Make it blue');
  assert.equal(deriveStatus(s, T0 + 1000).status, 'idle');
  assert.equal(cleanText('<command-name>/model</command-name>'), '/model');
});

function helper(id, type, records, finished = false) {
  const state = createState(id, { sidechain: true });
  for (const r of records) feedRecord(state, { ...r, isSidechain: true });
  return { id, meta: { agentType: type, description: `${type} pass`, finished, spawnDepth: 1 }, state, mtime: state.lastAt };
}

test('helper transcripts are parsed even though they are side conversations', () => {
  const h = helper('a1', 'Tester', [prompt(0, 'Test it'), toolUse(1000, 'x', 'Read', { file_path: '/a.js' })]);
  assert.equal(h.state.toolCount, 1);
  assert.equal(h.state.firstPrompt, 'Test it');
});

test('a stuck helper makes its parent blocked and names the helper', () => {
  const parent = run([prompt(0, 'Ship it'), toolUse(1000, 'ag', 'Agent', { description: 'Run tests' })]);
  const h = helper('a1', 'Tester', [prompt(2000, 'Run tests'), toolUse(3000, 'b', 'Bash', { command: 'npm test' })]);
  const out = summarize(parent, T0 + 5 * 60_000, { helpers: [h] });
  assert.equal(out.status, 'blocked');
  assert.match(out.reason, /^Tester helper: Stuck on Bash/);
  assert.equal(out.helpers[0].status, 'blocked');
});

test('a working helper keeps the parent working with its current step', () => {
  const parent = run([prompt(0, 'Ship it'), toolUse(1000, 'ag', 'Agent', { description: 'Build' })]);
  const h = helper('a1', 'Builder', [prompt(2000, 'Build'), toolUse(50_000, 'e', 'Edit', { file_path: '/Users/me/Repos/shop/x.js' }), result(51_000, 'e')]);
  const out = summarize(parent, T0 + 60_000, { helpers: [h] });
  assert.equal(out.status, 'working');
  assert.equal(out.reason, 'Builder helper: Edited x.js');
  assert.deepEqual(out.filesTouched.recent, ['x.js']);
});

test('finished helpers do not escalate, but their problems are listed', () => {
  const parent = run([prompt(0, 'Go'), say(100_000, 'All done.')]);
  const h = helper(
    'a1',
    'Tester',
    [prompt(1000, 'Test'), toolUse(2000, 'b', 'Bash'), result(3000, 'b', { error: true, text: 'Exit code 1' }), toolUse(4000, 'c', 'Bash'), result(5000, 'c')],
    true,
  );
  const out = summarize(parent, T0 + 200_000, { helpers: [h] });
  assert.equal(out.status, 'done');
  assert.equal(out.errorCount, 1);
  assert.equal(out.errors[0].helper, 'Tester');
  assert.equal(out.helpers[0].status, 'done');
});

const apiError = (ms, text) => ({
  ...base,
  type: 'assistant',
  timestamp: iso(ms),
  isApiErrorMessage: true,
  error: 'rate_limit',
  message: { model: '<synthetic>', content: [{ type: 'text', text }], stop_reason: 'stop_sequence' },
});

test('an API error clears once the agent carries on successfully', () => {
  const s = run([
    prompt(0, 'Build it'),
    apiError(1000, "You've hit your 5-hour limit"),
    toolUse(60_000, 'e', 'Edit', { file_path: '/a.js' }),
    result(61_000, 'e'),
  ]);
  assert.equal(deriveStatus(s, T0 + 150_000).status, 'working');
  assert.equal(s.errorCount, 1);
});

test('a helper that recovered from an API error and finished does not flag its parent', () => {
  const parent = run([prompt(0, 'Go'), toolUse(1000, 'ag', 'Agent', { description: 'Code' })]);
  const h = helper('a1', 'Coder', [prompt(2000, 'Code'), apiError(3000, 'limit'), toolUse(50_000, 'e', 'Edit', { file_path: '/a.js' }), result(51_000, 'e')], true);
  const out = summarize(parent, T0 + 60_000, { helpers: [h] });
  assert.equal(out.helpers[0].status, 'done');
  assert.notEqual(out.status, 'error');
});

test('a finished helper never escalates its parent, even if it ended badly', () => {
  const parent = run([prompt(0, 'Go'), toolUse(1000, 'ag', 'Agent', { description: 'Code' })]);
  const h = helper('a1', 'Coder', [prompt(2000, 'Code'), apiError(3000, 'limit')], true);
  const out = summarize(parent, T0 + 60_000, { helpers: [h] });
  assert.equal(out.helpers[0].status, 'error');
  assert.equal(out.helpers[0].active, false);
  assert.equal(out.status, 'working');
});

test('summarize groups worktrees under the repo', () => {
  assert.deepEqual(projectOf('/Users/me/Repos/shop/.claude/worktrees/brave-fox'), { name: 'shop', path: '/Users/me/Repos/shop' });
  const s = run([prompt(0, 'Add cart'), toolUse(1, 't', 'Write', { file_path: '/Users/me/Repos/shop/src/a.js' })]);
  const out = summarize(s, T0 + 1000);
  assert.equal(out.project, 'shop');
  assert.equal(out.branch, 'feat/cart');
  assert.deepEqual(out.filesTouched.recent, ['src/a.js']);
});

test('projectOf understands Windows paths', () => {
  assert.deepEqual(projectOf('C:\\Users\\me\\Repos\\shop\\.claude\\worktrees\\brave-fox'), { name: 'shop', path: 'C:\\Users\\me\\Repos\\shop' });
  assert.deepEqual(projectOf('C:\\Users\\me\\Repos\\shop'), { name: 'shop', path: 'C:\\Users\\me\\Repos\\shop' });
});
