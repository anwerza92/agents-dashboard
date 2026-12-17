# Agent Office: notes for Claude

Read-only 3D dashboard of local Claude Code sessions. Plain Node (ESM, no dependencies) and a three.js frontend loaded from a CDN via an importmap. No build step.

## Layout

- `server.js`: HTTP server on `127.0.0.1` (`PORT`, default 4317). Routes: `/events?hours=` (Server-Sent Events, pushes only when the snapshot changes), `/api/snapshot?hours=`, static files from `public/`. Rescans on `fs.watch` events (debounced) and every 4 s.
- `lib/store.js`: `TranscriptStore` reads `<CLAUDE_PROJECTS_DIR>/<dashed-cwd>/<sessionId>.jsonl` and `<sessionId>/subagents/agent-*.jsonl` (+ `.meta.json`) incrementally by byte offset, then builds the snapshot grouped by project.
- `lib/transcript.js`: the parser. `createState`, `feedRecord`, `deriveStatus`, `summarize`. Holds the status rules.
- `public/`: `main.js` (SSE, top bar, attention list, detail panel), `office.js` (scene, layout, camera), `robot.js` (robot models and animation), `space.js` (sky, deck), `style.css`.
- `test/transcript.test.js`: `node --test`, covers the parser.

## Status rules (lib/transcript.js)

working, waiting, blocked, error, done, idle. A tool running over 2 min or a turn silent for 5 min is blocked; after 3 h with no activity a session is idle. Three failed tools in a row, or an unrecovered API error, is error. A permission denial at turn end is blocked. Helpers roll up to the parent only while running, ranked error > blocked > waiting. An API error clears once the next assistant message succeeds.

## Rules

- Keep it read-only. Never write to `~/.claude`.
- Keep the server bound to `127.0.0.1`: transcripts contain private prompts and code.
- Paths can be POSIX or Windows. Split on `/[\\/]/`, never on `'/'` alone.
- No dependencies unless there is a strong reason; `npm start` must work right after cloning.
- Run `npm test` after parser changes, and add a test for each new status rule.
