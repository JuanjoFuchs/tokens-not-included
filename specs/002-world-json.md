---
id: "002"
title: Agent state, then the world, then the page
status: in_progress
blocked_by: []
blocks: []
---

# 002: Agent state, then the world, then the page

## Overview

JJ: *"I think the state should be a JSON somehow, and that JSON drives the state of the agents. It's the representation of what every agent is doing. And TNI reads that, and that's what it displays. And then we have the engine that produces that JSON. That's fine for it to be part of TNI. But what that will enable us is to test multiple state combinations on how everything plays based on the different state combinations, right?"*

Then: *"I was imagining that the JSON wouldn't be like the world JSON. It should be like the agent state JSON, without any of the TNI abstractions to it. Maybe now you have this world JSON. Maybe that's a second stage. And it is a transformation of the pure agent state from Command Bridge and herdr into the TNI abstractions. And that's what's fed to the engine to be rendered."*

Today the page decides half of what it shows (who is idle, the grace before the cafe, meetings, which floors stay) and keeps that memory per open page, so two pages can disagree, and a combination of states can only be seen when live agents produce it. This spec splits TNI into three layers joined by two JSON documents:

```
┌───────────────────────┐  agent state   ┌──────────────────────┐   world    ┌──────────────────────┐
│ 1. gather             │ ─────────────▶ │ 2. transform         │ ─────────▶ │ 3. page               │
│ CB, herdr, session    │  pure facts,   │ facts over time  ──▶ │  floors,   │ rooms, walking,       │
│ logs ──▶ facts per    │  no floors,    │ floors, stations,    │  stations, │ routes, animation,    │
│ agent                 │  no stations   │ places, meetings     │  places    │ labels, camera        │
└───────────────────────┘        ▲       └──────────────────────┘     ▲      └──────────────────────┘
                                 │ agent-state fixtures               │ world fixtures (?state=)
```

> **Completion rule:** This spec is not complete until all acceptance criteria are verified through the fast tests, the end-to-end run (`npm run e2e`), parity (`python scripts/parity.py`), the fixture renders and the truth check on the live page. Build-only verification is insufficient. The agent must iterate until verification passes.

## Goals

- One document says what every agent is really doing, in plain facts, with nothing of TNI in it.
- Every decision about how that looks in the colony is made once, on the server, and every page draws the same world.
- Any combination of agent states can be fed in and seen, at either layer, with no live agents.

## Requirements

### Functional Requirements

- **FR1**: The server answers `GET /agents` with the agent-state document: one record per agent with only facts from Command Bridge, herdr and the session logs, and nothing of floors, stations, art or poses. Its shape is under Usage Examples.
- **FR2**: Each agent record carries: lane; whether its pane is up; whether it is a lead (a liaison) and its lead, if any; working, idle, waiting or delegating, and since when; its current tool call (tool, target file or command and subcommand, read or write) and when; whether it is speaking to JJ, JJ is speaking to it, or a clip of it is held waiting for the user (`voice: "held"`); whom it is briefing or being briefed by, and since when; its running background jobs that count as work; and, apart from them, its open background calls that only wait (`waits`: a watch, a follower, a server, a Monitor), shaped as jobs and never work, so a reader can tell an agent listening from one gone quiet.
- **FR2a** (on JJ's "pure agent state"): activity comes only from the agent's own work: its turn, its tool calls, its background jobs, herdr's word. A clip waiting to play is not work; it is the separate fact `voice: "held"`, which Command Bridge shows as a raised hand. (Found in stage 1: an agent's reply waited 3 minutes to play while its log was silent and herdr said done; Command Bridge called it working.)
- **FR3**: The transform turns a sequence of agent-state documents into a world document, deterministically: the same sequence always gives the same world. Time-based rules use the documents' own times, never the clock.
- **FR4**: The transform keeps today's rules: the 30 s idle grace, work calling an agent back within 2 s, no station an agent didn't touch, one meeting per pair held still, every lead holding a radio, floors lingering 120 s, a floor per repository or command as today.
- **FR4a** (the owner's rule 4, every call shows somewhere): a file call shows at its file's station on its repository's floor, and a command call at its command's machine: on the command's own floor, on the shared `$ commands` floor, or, for a Python or Node tool, at the tool's machine on its ecosystem's floor; a chain shows at any of its stages. Two exceptions show nowhere of their own, and what the colony draws for them doesn't change: Command Bridge's own `watch`, `say` and `brief`, which put nobody at a station, and the glue that only shapes another command's output. The glue, exactly (kept equal to the engine's list and the rules watch's by a fast test): `select-object` `where-object` `foreach-object` `sort-object` `measure-object` `group-object` `convertfrom-json` `convertto-json` `format-table` `format-list` `out-string` `out-null` `out-host` `write-output` `write-host` `tee-object` `get-content` `head` `tail` `sort` `uniq` `wc` `jq` `cut` `tr` `xargs` `echo` `printf`.
- **FR5**: The server answers `GET /world` with the transform's output for the live agent state, in the shape under Usage Examples. Every page reads the same world.
- **FR6**: The page draws only from a world document: it walks an agent to the place the world gives it, along floors and the ladder, and keeps the route line, labels and camera behaviour it has today.
- **FR7**: Fixtures at both layers: an agent-state fixture is a timed sequence of agent-state documents; a world fixture is one world document or a timed sequence. The page opened with `?agents=<name>` runs an agent-state fixture through the transform and draws the result; `?state=<name>` draws a world fixture directly.
- **FR8**: The repo ships these agent-state fixtures: (1) two agents briefing each other at one station with a third already there; (2) two leads, one talking to JJ, one quiet; (3) idle then working again inside the grace; (4) idle past the grace; (5) eleven agents working in one repository; (6) every pane down; (7) a lead delegating to sub-agents; (8) an agent's only file going out of view while it walks; (9) agents across nineteen repositories and commands. Each has a world fixture of its expected result.
- **FR10** (addendum): The agent-state document is produced by a **standalone gatherer**, its own small process, which owns every rule of an agent's state: the working/idle/waiting rule now in Command Bridge's lane states (listeners, background jobs, herdr's word), and TNI's reading of the session logs. It writes the document to the agent-state file and serves it.
- **FR11**: Command Bridge's own views read the agent-state file instead of deriving state themselves: its fleet state (`/fleet/state`), its idle and teardown alerts, and its agents view. TNI's server reads the same file.
- **FR12**: Either Command Bridge or TNI starts the gatherer if it isn't running, so neither depends on the other; a second start while one runs does nothing. If the file is older than 10 s, a reader treats agent state as unavailable and says so, rather than deriving its own.
- **FR9**: the live check checks each agent's `/agents` record against its own session log and Command Bridge, and each agent's `/world` place against its `/agents` record.

### Non-Functional Requirements

- **NFR1**: `/agents` and `/world` each answer within 50 ms warm, and the page shows a change within 1 s of it reaching `/agents`.
- **NFR2**: The fast tier stays under 10 s.
- **NFR3**: Only tool names, file paths and command names reach either document, as with `/state` today.

### Technical Constraints

- **TC1**: The server binds 127.0.0.1; its existing routes keep working until stage 4 retires the page's use of `/state`.
- **TC2**: No dependency on Command Bridge for watching, and none of Command Bridge on TNI: both read the gatherer's file (FR10-FR12). This replaces the rule that Command Bridge's word on working and idle wins; the repo AGENTS.md changes with stage 1.
- **TC3**: Fixtures use generic worker names; the private roster stays outside the repo.
- **TC4**: The gatherer lives in this repo as its own command, `tni-agents`, so it ships with TNI's npm package and Command Bridge runs it like any other CLI. It binds 127.0.0.1:8792 and writes `~/.agent-state/agents.json` atomically (write then rename), about once a second. Why here: TNI's reader already parses the session logs in TypeScript, and Command Bridge's lane-state rules are the smaller half to port.
- **TC5**: One writer: only the gatherer writes the agent-state file; Command Bridge and TNI only read it.

## Implementation Tasks

Stages run in order, each shippable on its own (expand, migrate, contract).

- [ ] **Stage 1, agent state:** the standalone gatherer writes the agent-state file and serves `/agents`, with Command Bridge's lane-state rules moved into it; TNI's server serves the same document at `/agents`; nothing else changes. (AC1-AC3, AC16-AC17)
- [ ] **Stage 2, the transform:** the server serves `/world` from `/agents` through the transform; the page is unchanged. (AC4-AC7)
- [ ] **Stage 3, the page draws the world:** the page reads `/world`; fixtures, `?agents=` and `?state=` land. (AC8-AC12)
- [ ] **Stage 4, contract:** the page keeps no rule of place or activity, and the truth check covers both layers. (AC13-AC15)
- [ ] **Stage 5, Command Bridge reads the agent state:** its fleet state, alerts and agents view read the file; its own lane-state derivation is removed. Built in the Command Bridge repo on a branch, under its AGENTS.md. (AC18-AC20)

## Acceptance Criteria

### Stage 1: agent state
- [x] **AC1** `unit`, seam: the gather function: recorded session logs and herdr and Command Bridge stand-ins in, an agent-state document out, matching the shape under Usage Examples; a test fails on a missing field or on any floor, station, art or pose field.
- [x] **AC2** `integration`: `GET /agents` on a test server (ports 8796/8797, apart from e2e's 8791/8799 so the two can't collide) with throwaway logs returns what AC1 expects; a planted prompt string never appears in it (NFR3).
- [x] **AC3** `integration`: on the live server, the live check agrees with each agent's own log and Command Bridge in at least 10 of 11 samples per working agent.

### Stage 2: the transform
- [ ] **AC4** `unit`, seam: the transform: each agent-state fixture in, its expected world fixture out, exactly.
- [ ] **AC5** `unit`: the idle grace, return-to-work, meeting hold and floor linger each behave as FR4, each test seen red with its rule broken.
- [ ] **AC6** `unit`: the same sequence run twice gives the same world (FR3); a test using the wall clock fails.
- [ ] **AC7** `integration`: `GET /world` returns the transform of the live `/agents`; two clients in the same second get the same world; both routes under 50 ms warm over 100 calls.

### Stage 3: the page draws the world
- [ ] **AC8** `kittest-input`, seam: the page's world loader: in e2e, the page shows each agent at the station `/world` names within 1 s of a change.
- [ ] **AC9** `kittest-snapshot`: every world fixture renders with no page error, every up agent drawn at the place it names, no two agents overlapping; a planted bad fixture (a station that doesn't exist) fails the check.
- [ ] **AC10** `kittest-input`: `?agents=` fixture 3 shows the agent going straight to its new station, never through the cafe.
- [ ] **AC11** `kittest-input`: `?agents=` fixture 8 shows no jump between frames larger than one walking step.
- [ ] **AC12** `integration`: parity passes with its checks on fixtures where they used a fake `/state`.

### Stage 4: one place decides
- [ ] **AC13** `unit`: a search of the page code finds no rule deciding activity or place (no idle grace, cafe choice or meeting hold); the fast tier passes.
- [ ] **AC14** `integration`: the live check checks both layers (FR9); a planted mismatch at either layer makes it exit 1.
- [x] **AC15** `manual`: JJ watches the live page and the colony tab side by side and sees the same world. Manual because only the user can judge that it reads the same to them. (Met on the user's word: "For the most part it does [match].")

### The standalone gatherer (stages 1 and 5)
- [x] **AC16** `unit`: Command Bridge's lane-state tests (listeners, background jobs, closed lanes, herdr's word, thinking past 20 s) ported and passing against the gatherer, each seen red with its rule broken.
- [x] **AC17** `integration`: started twice, the second start exits without a second writer; the file is replaced atomically (a reader never sees a half-written file over 1,000 reads); a reader given a file older than 10 s reports agent state unavailable.
- [ ] **AC18** `integration`: Command Bridge's `/fleet/state` on an isolated server (port 8799) matches the gatherer's document for every lane; with the gatherer stopped it reports unavailable, and starting either Command Bridge or TNI brings the gatherer back.
- [ ] **AC19** `unit`: a search of Command Bridge's code finds no lane-state derivation left; its alert and fleet tests pass reading a fixture file.
- [ ] **AC20** `integration`: on the live machine, the live check agrees for every agent across Command Bridge's `/fleet/state`, the gatherer and TNI's `/world`, 11 samples each.

## Testing Approach

### Validation Steps
1. `npm run check` (fast tier and typecheck).
2. `npm run e2e`, then `python scripts/parity.py`, one at a time.
3. Every fixture through the transform check (AC4) and the render check (AC9).
4. On the live page: the live check over 11 samples per agent.

### Test Cases
| Input | Expected Output |
|-------|-----------------|
| Agent state: an Edit on a repo file 5 s ago, working | World: that agent at that file's station, write pose |
| Agent state: idle for 10 s after work | World: agent stays where it was, idle |
| Agent state: idle for 35 s | World: agent in the cafe |
| Agent state: two agents brief each other | World: one meeting, first briefer walks, both held still |
| Agent state with a floor or pose field | AC1 test fails |
| World fixture naming a station that doesn't exist | AC9 check fails |

## Usage Examples

```
GET http://127.0.0.1:8790/agents
{
  "t": 1793740000.0,
  "agents": [
    { "lane": "worker-a", "up": true, "lead": null, "leads": false,
      "activity": "working", "since": 1793739990.0,
      "doing": { "tool": "Edit", "target": "D:/repo/src/app.ts", "repo": "repo", "note": null, "command": null, "sub": null, "op": "write", "t": 1793739995.0 },
      "voice": null, "briefing": { "with": "worker-b", "dir": "to", "t": 1793739980.0 }, "jobs": [] },
    { "lane": "worker-b", "up": true, "lead": null, "leads": true,
      "activity": "idle", "since": 1793739900.0, "doing": null,
      "voice": "listening", "briefing": { "with": "worker-a", "dir": "from", "t": 1793739980.0 }, "jobs": [] },
    { "lane": "worker-c", "up": false, "lead": "worker-b", "leads": false,
      "activity": "idle", "since": 1793730000.0, "doing": null, "voice": null, "briefing": null, "jobs": [] }
  ]
}
```

```
GET http://127.0.0.1:8790/world
{
  "t": 1793740000.0,
  "floors": [
    { "key": "repo", "label": "repo",
      "stations": [ { "key": "repo|o|src/app.ts", "art": "machine:script", "label": "app.ts", "lit": true, "touching": "worker-a" } ] }
  ],
  "agents": [
    { "lane": "worker-a", "color": "#4f8fe0", "at": { "floor": "repo", "station": "repo|o|src/app.ts", "pose": "vwrite" },
      "since": 1793739990.0, "radio": null, "meeting": { "with": "worker-b", "side": 1 } },
    { "lane": "worker-b", "color": "#e0a13c", "at": "cafe", "since": 1793739935.0, "radio": "listen",
      "meeting": { "with": "worker-a", "side": 0 } },
    { "lane": "worker-c", "color": "#888888", "at": { "bed": 2 }, "since": 1793730000.0, "radio": null, "meeting": null }
  ],
  "beds": 3
}
```

```
http://127.0.0.1:8790/?agents=leads-one-talking
http://127.0.0.1:8790/?state=nineteen-floors
```

## Out of Scope

- Changing any rule of place or activity beyond moving it (FR4 keeps today's behaviour).
- New art, the art pipeline, floor widths and the speaking-lag fix (each its own work).
- Talking inside the page, the Switchboard, capsules.
- Recording live sessions into fixtures automatically.
- Command Bridge's voice, turns and lanes: only its reading of agent state changes.

## References

- Canvas frame `tni-split-spec` (the picture of this spec), kept outside this repo.
- The author's design and testing guides, outside this repo (seams, one writer; tiers, tests seen red).
- The truth audit behind today's rules, kept outside this repo.
- `specs/001-first-page.md`.
- The live check: a tool that reads the author's own agents' logs and running servers, so it is kept outside this repository.
