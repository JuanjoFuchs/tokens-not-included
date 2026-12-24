# Security

## Reporting a vulnerability

Please report it privately, through this repository's **Security** tab ("Report a vulnerability"), not in a public issue. Say what you found, how to reproduce it, and what it exposes. You'll get an answer there.

## What TNI exposes, and how it is guarded

TNI reads your Claude Code and Codex session logs on your own machine and shows what your agents are doing, file names from your repositories included. It sends nothing anywhere.

- **Its server listens on 127.0.0.1 only**, so other machines can't reach it.
- **Unless you ask for one more address, to look at the colony from another device of your own network.** `TNI_LAN=<an IPv4 address of this machine>` adds a second listener on that address and the same port. It answers only a request that carries a token (in the link once, `?t=`, then as a cookie), only `GET` and `HEAD`, and only the page, its art and the documents the page draws from: never `/text`, never the kept pictures, never a write. The token is 192 random bits in `~/.agent-state/tni-lan-token`, made at the first start that needs it; the link is `http://<address>:<port>/?t=<token>`. This is plain http: anyone who can listen on that network can read what the page reads, agent names, session titles and file names included, and the token with it. Use it on a network that is yours, and open the port in your firewall to that network alone. Delete the token's file and restart to end every link given out.
- **It answers only to its own name.** A request whose `Host` isn't `127.0.0.1:<port>` or `localhost:<port>` is refused, so a web page that points its own domain at 127.0.0.1 (DNS rebinding) can't read what TNI shows. A request whose `Origin` is another site is refused too. If you put TNI behind a front of your own that passes its name on, add that name with `TNI_ALLOW_HOSTS` (comma-separated).
- **A network path in a log is refused.** A path that names a network share (`\\host\share`, `//host/share`), a link that leads to one, and on Windows a drive letter mapped to one are not opened, and git is not run on a repository there. The drive letters are read again every five minutes, so one mapped to a share since can be taken as local until then. A share mounted at an ordinary folder is read like any other folder.
- **What the page reports back is capped.** `POST /frames` keeps at most 600 frames and 64 MB of images, for 15 minutes, whoever sends them.
- **Prompts, replies and command text never leave the log reader**: only tool names, file paths and command names reach the page.
  A command is read only as far as its quotes are sure, but one written in a broken or unusual way, such as with a bracket
  that never closes, can still let one word of it out. If you see a word of a text on the page, please report it.
- **File contents reach the page only when you follow an agent, and are stored nowhere.** While you follow one agent to a station, the page asks `/text` for that agent, and the answer carries the last 40 lines of the file it is writing or reading, read from its log for that answer alone. So what that agent reads or writes is on your screen then, a secret in a file it opens included: mind it in a screen share. It is in no document, event or saved file; `/text` is behind the same `Host` and `Origin` checks as everything else; a demo server has no `/text`; and a page showing a fixture or a scene, or driven by a program (a shot, a recording), never asks, nor does any page with `text=0` in its address.
