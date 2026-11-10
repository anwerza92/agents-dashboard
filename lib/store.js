import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { createState, feedRecord, hasContent, summarize } from './transcript.js';

const SUBAGENT_RUNNING_MS = 3 * 60 * 1000;
const STATUS_ORDER = { error: 0, blocked: 1, waiting: 2, working: 3, done: 4, idle: 5 };

export class TranscriptStore {
  constructor(root, { maxHours = 168 } = {}) {
    this.root = root;
    this.windowMs = maxHours * 60 * 60 * 1000;
    this.files = new Map();
  }

  async scan(now = Date.now()) {
    const seen = new Set();
    for (const dir of await safeReaddir(this.root)) {
      const dirPath = path.join(this.root, dir);
      for (const name of await safeReaddir(dirPath)) {
        if (!name.endsWith('.jsonl')) continue;
        const file = path.join(dirPath, name);
        const st = await safeStat(file);
        if (!st || now - st.mtimeMs > this.windowMs) continue;
        seen.add(file);
        let entry = this.files.get(file);
        if (!entry || st.size < entry.offset) {
          entry = { offset: 0, rest: Buffer.alloc(0), state: createState(name.slice(0, -6)), mtime: 0 };
          this.files.set(file, entry);
        }
        entry.mtime = st.mtimeMs;
        if (st.size > entry.offset) await this.#readMore(file, entry, st.size);
        entry.subagents = await readSubagents(path.join(dirPath, name.slice(0, -6), 'subagents'), now);
      }
    }
    for (const f of this.files.keys()) if (!seen.has(f)) this.files.delete(f);
  }

  async #readMore(file, entry, size) {
    const fh = await fsp.open(file, 'r');
    try {
      const len = size - entry.offset;
      const buf = Buffer.alloc(len);
      await fh.read(buf, 0, len, entry.offset);
      entry.offset = size;
      const data = entry.rest.length ? Buffer.concat([entry.rest, buf]) : buf;
      const cut = data.lastIndexOf(0x0a);
      if (cut < 0) {
        entry.rest = data;
        return;
      }
      entry.rest = data.subarray(cut + 1);
      for (const line of data.subarray(0, cut).toString('utf8').split('\n')) {
        if (!line) continue;
        try {
          feedRecord(entry.state, JSON.parse(line));
        } catch {
          // partial or corrupt line
        }
      }
    } finally {
      await fh.close();
    }
  }

  snapshot(now = Date.now(), hours = 24) {
    const windowMs = Math.min(hours * 3600000, this.windowMs);
    const projects = new Map();
    for (const entry of this.files.values()) {
      if (!hasContent(entry.state)) continue;
      const s = summarize(entry.state, now, { subagents: entry.subagents || [], fileMtime: entry.mtime });
      const live = !['done', 'idle'].includes(s.status);
      if (!live && now - (s.lastAt || 0) > windowMs) continue;
      const key = s.projectPath || s.project;
      if (!projects.has(key)) projects.set(key, { key, name: s.project, path: s.projectPath, sessions: [] });
      projects.get(key).sessions.push(s);
    }
    const list = [...projects.values()];
    for (const p of list) {
      p.sessions.sort((a, b) => (a.startedAt ?? 0) - (b.startedAt ?? 0));
      p.lastAt = Math.max(...p.sessions.map((s) => s.lastAt || 0));
      p.counts = countBy(p.sessions);
    }
    list.sort((a, b) => a.name.localeCompare(b.name));
    const all = list.flatMap((p) => p.sessions);
    const attention = all
      .filter((s) => ['error', 'blocked', 'waiting'].includes(s.status))
      .sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || (b.lastAt ?? 0) - (a.lastAt ?? 0))
      .map((s) => s.id);
    return { generatedAt: now, windowHours: windowMs / 3600000, counts: countBy(all), attention, projects: list };
  }
}

async function readSubagents(dir, now) {
  const names = await safeReaddir(dir);
  const out = [];
  for (const n of names) {
    if (!n.endsWith('.meta.json')) continue;
    const id = n.slice(0, -'.meta.json'.length);
    let meta = {};
    try {
      meta = JSON.parse(await fsp.readFile(path.join(dir, n), 'utf8'));
    } catch {
      continue;
    }
    const st = await safeStat(path.join(dir, `${id}.jsonl`));
    const lastAt = st?.mtimeMs ?? 0;
    out.push({
      id,
      type: meta.agentType || 'agent',
      description: meta.description || '',
      running: !meta.finished && now - lastAt < SUBAGENT_RUNNING_MS,
      lastAt,
    });
  }
  return out.sort((a, b) => b.lastAt - a.lastAt).slice(0, 12);
}

function countBy(sessions) {
  const c = { working: 0, waiting: 0, blocked: 0, error: 0, done: 0, idle: 0 };
  for (const s of sessions) c[s.status] = (c[s.status] || 0) + 1;
  return c;
}

async function safeReaddir(p) {
  try {
    return await fsp.readdir(p);
  } catch {
    return [];
  }
}

async function safeStat(p) {
  try {
    return await fsp.stat(p);
  } catch {
    return null;
  }
}

export function watchTree(root, onChange) {
  try {
    return fs.watch(root, { recursive: true }, () => onChange());
  } catch {
    return null;
  }
}
