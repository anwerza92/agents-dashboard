# Agent Office

A live 3D dashboard of your Claude Code agents. Every project gets a desk zone on a space-station deck, and every Claude Code session is a small robot working there. Helper agents (subagents) appear as mini robots beside their parent. Click a robot to see what it is working on, its task list, files touched, and any errors or blockers.

It is read-only: it only reads the transcripts Claude Code already writes on your machine. Nothing is sent anywhere, and the server only listens on `127.0.0.1`.

## Requirements

- Node.js 20 or newer (`node --version`)
- Claude Code installed and used at least once (it writes transcripts to `~/.claude/projects`)
- An internet connection in the browser: three.js and the fonts load from a CDN

No `npm install` is needed. There are no dependencies.

## Run it

```bash
git clone https://github.com/anwerza92/agents-dashboard.git
cd agents-dashboard
npm start
```

Then open http://localhost:4317.

Or, without cloning, straight from the git repository:

```bash
npx github:anwerza92/agents-dashboard
```

### Options

| Environment variable  | Default              | Use                                       |
| --------------------- | -------------------- | ----------------------------------------- |
| `PORT`                | `4317`               | Port to serve on                          |
| `CLAUDE_PROJECTS_DIR` | `~/.claude/projects` | Where Claude Code transcripts are stored  |

Example: `PORT=5000 npm start`. On Windows PowerShell: `$env:PORT=5000; npm start`.

If you set a custom Claude config folder (`CLAUDE_CONFIG_DIR`), point `CLAUDE_PROJECTS_DIR` at its `projects` subfolder.

## Reading the office

| Robot color | Status   | Meaning                                                        |
| ----------- | -------- | -------------------------------------------------------------- |
| Blue        | Working  | Running tools or thinking                                      |
| Amber       | Waiting  | Finished its turn, or asked you something, and waits for you   |
| Purple      | Blocked  | A permission was denied, a tool is stuck, or it stalled        |
| Red         | Error    | API errors or repeated tool failures                           |
| Green       | Done     | Finished and quiet                                             |
| Grey        | Idle     | Untouched for hours                                            |

- The top bar counts agents by status. Click a count to filter.
- The **Needs attention** list collects every error, blocker, and question.
- The time selector picks how far back finished sessions are shown (24 h, 3 days, 7 days). Live sessions always show.
- Keys: `Esc` closes the panel, `R` resets the camera, `F` focuses the selected robot.

## Tests

```bash
npm test
```

## Privacy

The dashboard shows prompts, file names, and error text from your own transcripts. Don't expose the port to other machines, and don't share screenshots you wouldn't share the transcripts for.
