# Install and start Tokens Not Included

You are a coding agent, and the person you work for pasted a line asking you to read this page and
follow it. By the end they should have a page open in their browser showing their agents at work in a
colony. Do every step yourself. Ask them only for the things marked **ask**.

Tokens Not Included is a local viewer for Claude Code and Codex agents. It reads the session logs those
tools already keep on this machine and draws each session as a worker. It sends nothing anywhere, and
prompts, replies and command text never reach the page, with one exception on their own screen: the last
lines of the file an agent they follow is reading or writing. Source:
https://github.com/JuanjoFuchs/tokens-not-included

## 1. Check for Node

It needs **Node 22.12 or newer**, on Windows or Linux. Check with `node --version`. macOS is not supported
yet: if that is what they have, tell them so and stop.

If Node is missing or older, **ask** before you install or upgrade it.

## 2. Start it

Run it as a long-running process in the background:

```bash
npx --yes tokens-not-included
```

The first run downloads the package from npm. If port 8790 is taken, add `--port 8871`, or any free port.

## 3. Open it

Open http://127.0.0.1:8790/ in their browser, or the port you picked. It answers only on this computer.

Each repository is a floor, the files are machines and bookshelves, and each session is a worker. Yours
should be there too: you are writing to a session log as you read this.

If they have no recent sessions, the building is empty. Start the demo, a made-up team, on another port:

```bash
npx --yes tokens-not-included --demo --port 8871
```

## 4. Tell them how to keep it

- **To start it again:** the same command. To keep it installed, `npm install -g tokens-not-included`, then
  `tokens-not-included` or `tni`.
- **To stop it:** stop the process you started. The log reader it runs beside it stops by itself about a
  minute later.
- **To remove it:** stop it, wait a minute, and delete `~/.agent-state/`, the only folder it writes. If it
  was installed, also run `npm uninstall -g tokens-not-included`.

The overlays, the settings and everything else are in the
[README](https://github.com/JuanjoFuchs/tokens-not-included#readme). Where it disagrees with this page, it
is right.
