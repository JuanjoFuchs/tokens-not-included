# Tokens Not Included

A full-screen colony for your fleet of Claude Code and Codex agents. Each repository is a floor, the files your agents touch are the objects on it, the commands they run are machines, and each session is a little worker. You see who is doing what, on which file, without reading a list.

![A busy colony: agents at work on the floors of four repositories and at the machines of the commands they run](docs/colony.gif)

Nothing is simulated when it runs on your logs: every worker moves because of something in a session log. The clips on this page are the demo, a made-up team (`--demo`, below).

## Run it

```
npx tokens-not-included
```

Then open http://127.0.0.1:8790/. It needs Node 22.12+ and reads the Claude Code logs under `~/.claude*` and Codex's under `~/.codex`. To keep it installed, `npm install -g tokens-not-included` and then `tokens-not-included` (or `tni`). `--port 8871` picks another port, and `--demo` plays a made-up team instead of your own agents. The art ships built: nothing is drawn or generated on your machine. To run it from a clone of this repository, see [Develop](#develop).

Tokens Not Included 0.4.0 runs on Windows and Linux. macOS is not supported yet; a contribution that adds it is welcome.

It binds to this machine only and sends nothing anywhere. If you want to look at the colony from another device of your own network, `TNI_LAN=<this machine's address>` adds that one address, to look at only, for a link that carries a token. Only tool names, file paths and command names reach the page; prompts, replies and command text never leave the process that reads the logs, except that a command written in a broken or unusual way, such as with a bracket that never closes, can still let one word of it out. One more exception, on your own screen: follow an agent to a station and the page shows the last lines of the file it is writing or reading, asked for that one agent and stored nowhere; a demo, a shot or a recording never shows it. [SECURITY.md](SECURITY.md) says how it's guarded and how to report a problem.

## What it reads, writes and leaves running

**Reads.** The session logs of Claude Code, under `~/.claude*` (or the folders `TNI_CLAUDE_DIRS` names), and of Codex, under `~/.codex`, `~/.codex-*` and `CODEX_HOME` (or the folders `TNI_CODEX_DIRS` names), and for each repository those logs mention, its git history (`git log`, about once a minute), for the commits it charts, and how it stands (`git status`), for its uncommitted and unpushed work. Its own `git config` is read first: a repository with a setting TNI doesn't know has no git run in it, so its git overlay stays empty. On Windows, new files that git doesn't track yet are not counted or marked. When an agent runs a script of yours with a word after it, the first 64 KB of that script are read, to tell a subcommand the script declares from anything else typed there. If `herdr` or `command-bridge` is on your PATH it asks them who is running; without them it works from the logs alone. If the Claude desktop app is on this machine, its own session records are read for two things only: which log a session writes, and whether it is archived (`TNI_DESKTOP=off` reads none). If `~/.tni-tools.json` exists (or the file `TNI_TOOLS` names), it reads your own tools from it, below.

**Writes.** One folder, `~/.agent-state/`: the current state of your agents (`agents.json`, `entities.json`), a week of events (`events/`), how far each log has been read (`gatherer-cursor.jsonl`), the building's layout so a restart keeps it (`tni-world-<port>.json`, one per server), a log (`tni-agents.log`), and, only if you set `TNI_LAN`, the token its link carries (`tni-lan-token`). Nothing is written anywhere else, and TNI itself sends nothing off your machine. The page can be reached from elsewhere only if you set `TNI_LAN`, for a device that has the link, or put a tunnel or proxy of your own in front of it (`TNI_ALLOW_HOSTS`, below).

**Leaves running.** Starting the server, with `npx tokens-not-included` or any other way, starts a second process, the gatherer, on `127.0.0.1:8792`. It is what reads the logs, and it is shared: a second TNI server uses the same one. It is started in the background, so Ctrl+C on the server doesn't stop it at once: it stops by itself about a minute after the last TNI server has gone, so a quick restart doesn't make it read everything again. If you start the gatherer yourself (`tni-agents`), it runs until you stop it.

**The demo** (`--demo`) does none of this: it reads no log, writes nothing and starts no gatherer. It plays scenes that ship with it.

**To remove everything:** stop the server, wait a minute, and delete `~/.agent-state/`; if you installed it, `npm uninstall -g tokens-not-included`. TNI never changes your agents' logs or your repositories.

## What you should see

![The demo: four agents at work in the colony, at a file's station and at the machines of the commands they run](docs/demo.png)

A building with a floor for each repository your agents worked in lately, the files they touched as stations on it, and a worker for each session: walking to the file it's editing, at the machine for the command it's running, in the cafe when it's idle, in its bunk when it's gone. A worker with a name of its own (`/rename` in Claude Code) is drawn as that character if the cast has one. Any other is named by its project folder and the first four characters of its session id (the last four for Codex), and is given a character of the cast to be drawn as, the same one each time; only when there are more agents than characters are the ones left over drawn as generic workers.

![Up close: one agent hammering at a file's machine while another climbs the ladder to a document's shelf](docs/agents.gif)

With no recent Claude Code or Codex sessions the building is empty, and the page says so with one line: *No Claude Code sessions found yet. To see a demo, run npx tokens-not-included --demo.* The demo plays a made-up team at work, so you can see it alive before your own agents are.

## Overlays

The icons at the top right, or the keys on their badges, lay one reading at a time over the same colony: how long each machine's runs take (6), where the tokens are going (7), what each station is spending an hour (8), each repository's commits over the last hours (9), and where one agent has been over the last 15 minutes (0): the agent you follow (tap or click an agent, or its portrait in the bar below, to follow it), drawn once for each stretch it walked, with the stations it spent time at lit and the rest of the colony dimmed. The same key again takes it off.

![The busy colony with its overlays switched on one after another: token heat, spend, then the git chart](docs/overlays.gif)

Each overlay can be read up close. Token heat: an agent and the stations it works at glow by the tokens going through them, with the rate on a card. Click or tap a glowing agent to hold its card, then a point of its last hour to open those five minutes: where the tokens went, station by station, with how many times each was read or run (a build log read nine times shows as exactly that), and the turns that ran in it with what began each. Names and counts only, never a word of a prompt, a reply or a command. Opening a spike this way is [u/Practical_Tie_334](https://www.reddit.com/user/Practical_Tie_334)'s idea, from r/ClaudeCode.

![Token heat up close: an agent and its station glowing red, a card showing thousands of tokens a minute](docs/overlay-heat.gif)

Spend: each station has a socket on its floor's cable with its cost an hour, and a card says how many calls that was and who made them.

![Spend up close: a station's socket reading dollars an hour, a card with the calls in the last 15 minutes and the agent's share](docs/overlay-power.gif)

## Optional

None of these is required: without them TNI works from the logs alone.

- **[Herdr](https://herdr.dev)**, an app for running coding agents, on your PATH gives exact working, blocked and idle states. **`TNI_HERDR`** sets this: `auto` (the default: asked only when TNI runs on your own home and reads your own logs, never with `TNI_CLAUDE_DIRS` set), `off`, or `on`.
- **[Command Bridge](https://github.com/JuanjoFuchs/command-bridge)**, a local voice tool for talking to your coding agents, running on this machine adds the radio: the live agent raises it while you or it speaks. TNI looks for `command-bridge` on your PATH and runs nothing when it isn't there. **`TNI_BRIDGE`** sets this: `auto` (the default), `off`, or a Command Bridge URL with its token.
- **The cast in HD**: the npm package carries HD sprites, drawn at close zoom, for a starter cast of four characters; every other character is drawn from its base sheets at every zoom. A clone of this repository has the HD sprites of the whole cast. Nothing is fetched either way.
- **`TNI_CODEX_DIRS`** lists Codex homes using the platform path separator; without it, the `codexDirs` list in `~/.tni-tools.json` does, so the gatherer reads the same homes however it is started. Each entry is a full path; one that is a full path only on another system (a `D:/` or `\\server` path on Linux) is skipped with a line saying so, so one file can serve Windows and Linux. The default reads `~/.codex`, `~/.codex-*` and `CODEX_HOME`. A Windows gatherer can include WSL homes by their UNC paths. With explicit Claude directories, supply Codex directories too for a mixed replay. A launcher can write a pane label to `<Codex home>/tni-lanes/<thread UUID>` to associate a rollout with its lane. Standalone sessions use the project folder and a short session ID.
- **`TNI_CLAUDE_DIRS`** lists the Claude config folders to read, if not `~/.claude*` and Claude Code's own `CLAUDE_CONFIG_DIR`.
- **`TNI_COLD_MIN`** sets how many minutes a session that is open in the Claude desktop app may stay silent before its agent goes to bed: 30 if not set, and it must be a number above zero.
- **`~/.tni-tools.json`** (or the file `TNI_TOOLS` names) adds tools of your own: a command with subcommands gets their stations, and a command can be drawn as a family's machine. [src/server/tools.ts](src/server/tools.ts) documents the fields.
- **`TNI_ALLOW_HOSTS`** names a front you put TNI behind (a tunnel, a proxy that passes its own host name on), comma-separated: the server otherwise answers only to `127.0.0.1` and `localhost`. Each entry must match the `Host` header exactly: the name alone when the front serves on the default port (80 or 443), `name:port` on any other (`tni.example.com:8443`).

## Contributing

Bugs and ideas are welcome as issues; pull requests only when the maintainer asks for one, because code from outside is hard to review. [CONTRIBUTING.md](CONTRIBUTING.md) says more, and what makes a report easy to act on.

## Licence

- **Code:** MIT, see [LICENSE](LICENSE).
- **Art:** CC BY-NC 4.0, to the extent it is copyrightable, see [ASSETS-LICENSE](ASSETS-LICENSE). The art is AI-generated with OpenAI image generation.
- **Font:** the text plate is set in [JetBrains Mono](https://github.com/JetBrains/JetBrainsMono), © The JetBrains Mono Project Authors, under the SIL Open Font License 1.1, see [web/fonts/OFL.txt](web/fonts/OFL.txt).

Unofficial. Not affiliated with, endorsed by or sponsored by Klei Entertainment. Inspired by Oxygen Not Included.

## Develop

From a clone of this repository, which also carries the HD sprites of the whole cast:

```
git clone https://github.com/JuanjoFuchs/tokens-not-included
cd tokens-not-included
npm install
npm run build
npm start
```

`npm start -- --demo` plays the demo and `npm start -- --port 8871` picks another port; PowerShell drops that `--`, and both still work there, as `node dist/main.js --demo` does in every shell.

The tests need a git clone (a few read the repository's own history, so a ZIP download fails them) and Python 3.11+, for their second tier and the dev scripts. Put its packages in a venv of the clone's own, and tell the tests to use it with `TNI_PYTHON`. On Linux:

```
python3 -m venv .venv
.venv/bin/pip install -r requirements-dev.txt
export TNI_PYTHON=.venv/bin/python
git config core.hooksPath .githooks   # the pre-commit hook runs npm run check
npm test                              # the fast tier, then the tests that start Python
npm run typecheck
```

On Windows, in PowerShell:

```
python -m venv .venv
.venv\Scripts\pip install -r requirements-dev.txt
$env:TNI_PYTHON = ".venv\Scripts\python.exe"
git config core.hooksPath .githooks
npm test
npm run typecheck
```

The browser checks also need their own packages and a browser for Playwright. On Linux the browser needs system libraries too, which `--with-deps` installs (it asks for sudo):

```
.venv/bin/pip install -r requirements-browser.txt
.venv/bin/python -m playwright install --with-deps chromium   # Windows: playwright install chromium
.venv/bin/python scripts/e2e.py      # throwaway repos and logs, a real browser, ports 8791, 8798 and 8799
TNI_URL=http://127.0.0.1:8789/ .venv/bin/python scripts/parity.py   # a server of this checkout on its own ports, never 8790
```

On Windows, the same with `.venv\Scripts\python` in place of `.venv/bin/python`.

Without `TNI_PYTHON`, the tests start Python as `python` on Windows and `python3` elsewhere. A test run keeps its throwaway files in one folder under your system's temp folder and removes it at the end; a run you kill leaves it until the next. [AGENTS.md](AGENTS.md) has every tier and command.
