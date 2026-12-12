# Contributing

Thanks for looking. This project takes contributions in a way that may not be what you expect, so here is how it works.

## Issues and ideas: yes, please

A bug you hit or an idea you have is the most useful thing you can send. Open an issue: there is a form for each, and they ask for what makes one easy to act on (below).

## Pull requests: only when asked

Ideas come first because code from outside is hard to review: checking a change someone else wrote takes longer, and risks more, than hearing what you need and building it here, where it is tested with everything around it.

So please don't open a pull request unless the maintainer asks for one on an issue. When code from outside is the best way to fix something, the issue will say so.

## How a change lands

Every change, the maintainer's included, lands as a pull request on this repository, merged once CI is green. Set a clone up once:

```
npm ci
python -m pip install -r requirements-dev.txt
git config core.hooksPath .githooks
```

The hooks run what CI runs, before anything leaves your machine: **pre-commit** runs `npm run check` (the fast tier, the Python tier and the typecheck) and the public scan of every staged file; **commit-msg** scans the message; **pre-push** scans every commit the push sends again, its message and the files it changed. CI runs the same scan on every push and pull request, over each commit, the pull request's title and body, and the whole tree, then the fast tier and the typecheck on Windows and Linux.

## What the public scan refuses, and why

The project reads people's coding-agent logs on their own machines, and it is built the same way, so its history, tests and docs stay free of anyone's private details. `scripts/public_scan.py` refuses, in files and in every commit message:

| Check | What | Why |
|---|---|---|
| email | an address outside the example domains | use `you@example.com` |
| path | an absolute home or drive path | it names a machine and a person; a test's made-up one is cleared in the allow list by its exact text (`path=<text>`), so a real one beside it is still refused |
| host, ip | a machine's network name, an IP other than loopback | the server binds 127.0.0.1; nothing else belongs in the code |
| key | a private key or a token by its known prefix | never clearable |
| session | a link to an agent session, or a session trailer in a message | a session is someone's private conversation; never clearable |
| vault | a notes-vault link (`[[...]]`), or a note named with a vault's emoji prefix | the project's docs stand alone |
| profile | a Claude Code profile folder by its own name | the plain config folder is everyone's; a named one is someone's setup |
| metadata | EXIF, XMP or text chunks in an image; any video | images carry where and how they were made |
| fixture | a recorded transcript or turn log, or a file named by a session id | test data is made up or generated, never a real session's record |

And in messages and a pull request's text:

| Check | What | Why |
|---|---|---|
| prompt | a recorded prompt field | a prompt is a private conversation |
| dated | the maintainer quoted with a date or a time | a quote may stand; when it was said stays private |
| who | an agent named as the one who ruled, found or verified something | a message says what changed and why, not who did it |

The same rules hold for comments: `tests/comment-who-when.test.ts` (in `npm run check`) reads every comment, test title and document. A comment states the rule and its reason, never who or when. A made-up placeholder a test needs is cleared in `scripts/public-scan-allow.txt`, one line per file or glob, with the reason; a message is never cleared, only reworded.

## A check of your own

If `git config tni.extraCheck` (or the `TNI_EXTRA_CHECK` environment variable) names a program, each hook runs it after the public checks, with the hook's name and arguments (and pre-push's ref lines on stdin); a non-zero exit refuses the commit or the push. The repository ships none: it is a slot for what a public repository can't hold, such as a list of words you keep private.

## A good bug report

- **What you ran:** the command (`npx tokens-not-included`, or `npm start` in a clone), and which version: the server's first line names it (`tni: start ..., version 0.2.0`), and in a clone add its commit (`git rev-parse --short HEAD`).
- **Where:** your system (Windows or Linux, and its version) and `node --version`.
- **What you saw, and what you expected.** For something the page draws wrong, a screenshot helps most; for something that doesn't start, the server's output and the end of `~/.agent-state/tni-agents.log`.
- **Whether it happens again** the same way, and since when (a version that worked, if you know one).

**Keep your own things out of it.** TNI shows the names of your repositories and files and the commands your agents run. Before you post a screenshot or a log, take out anything you wouldn't publish. Never attach your Claude Code or Codex session logs (`~/.claude*`, `~/.codex*`): they hold your prompts and your agents' replies. If a bug only shows on one of your sessions, describe its shape (what the agent was doing, which tools it used) instead.

## A good idea

- What you'd like to see, or see differently, and why: what it would let you notice or do.
- How you run your agents (how many at once, which tools), since that shapes what helps.
- One idea per issue, so each can be discussed and closed on its own.

## Security

A security problem goes through [SECURITY.md](SECURITY.md), privately, never in a public issue.
