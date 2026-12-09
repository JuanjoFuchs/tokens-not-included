---
id: "004"
title: Life bars beside names, for agents and stations
status: pending
blocked_by: ["002"]
blocks: []
---

# 004: Life bars beside names, for agents and stations

## Overview

JJ: *"The stacked bars that we added below each station to show how much each agent has interacted with each station. It looks kind of weird. I like the stack bar, but maybe the positioning or the fact that it doesn't have a border. It looks ugly. I wonder if there's a better way to show it. Maybe write along its name. And I was thinking we could do the same for the agents. Instead of showing a blue square next to your name, I was thinking you could show a live bar representing your context window. And same for every agent. And it's visible when its name is visible, for example on hover or when I select that agent. And the same happens with the stations: their life bar is the stacked bar of the interactions from every agent."* On colouring the context bar by fullness: *"No, it has to be with the agent's colour. And since it's going to have a border, that bar is going to be encased in something, that's how I'll determine how full it is."* *"Yes, spec it and build it."*

Every name tag gets a bordered life bar beside it. An agent's bar is how full its context window is, in its own colour. A station's bar is the stacked share of each agent's interactions with it, which today sits unbordered under the station.

> **Completion rule:** This spec is not complete until all acceptance criteria are verified through the fast tests, the fixture renders (`scripts/fixture_render.py`), parity (`scripts/parity.py`) and the live truth check. Build-only verification is insufficient. The agent must iterate until verification passes.

## Goals

- The user reads each agent's context fill and each station's sharing at a glance, wherever its name shows.
- The bars read as one design: same frame, same place, beside the name.

## Requirements

### Functional Requirements

- **FR1**: The agent-state document gains a fact per agent: `context: { used, window }` in tokens, from its own session log: `used` is the context the model last saw (its newest assistant message's input, cache-read and cache-creation tokens), `window` the model's context size. Absent when unknown. A compaction lowers it as the log shows.
- **FR2**: The world carries each agent's context fill as a fraction (0 to 1) or null, and each station's shares as today.
- **FR3**: An agent's name tag shows a bordered bar under the name (revised), in place of the coloured square: its inner fill is the agent's own roster colour, its length the context fraction, the border the full window. Null shows an empty frame.
- **FR4**: A station's name tag shows a bordered bar under the name: the stacked shares, each segment in that agent's colour. The unbordered bar under the station goes.
- **FR5**: A bar shows whenever its name shows (hover, selection, follow, a lit station's label) and never otherwise.

### Non-Functional Requirements

- **NFR1**: A new context reading reaches the page within 2 s of the log line.
- **NFR2**: The bar stays legible at the zoom where its name is legible: at least 3 px tall on screen.

### Technical Constraints

- **TC1**: Context is a fact gathered by `tni-agents` (spec 002 FR10); the page never computes it.
- **TC2**: A model's window comes from a named table in the gatherer, keyed by the model id in the log, with a stated default; no guesses in the page.

## Implementation Tasks

- [x] Gatherer: `context` per agent, with the model window table.
- [x] Transform: the context fraction per agent in the world.
- [x] Page: the agent bar in place of the square; the station bar beside its name; the old under-station bar removed.
- [x] Fixtures at both layers: agents at 0%, 50%, 95% and unknown; a station shared by three agents.

## Acceptance Criteria

- [x] **AC1** `unit`, seam: the gatherer: recorded log lines give `context.used` equal to the newest assistant message's input plus cache tokens, and the window from the table; a compaction record lowers it; seen red when the sum is broken.
- [x] **AC2** `unit`: the transform maps `context` to a fraction and null when absent; seen red.
- [x] **AC3** `kittest-snapshot`: in the fixtures, each agent's bar inner width over frame width equals its fraction within 2 px, filled in its roster colour; an unknown context draws an empty frame; a station's segments match its shares; no bar under a station.
- [x] **AC4** `kittest-input`: a bar appears exactly when its name appears (hover, select, lit station), checked on the fixture page.
- [x] **AC5** `integration`: the live check compares each live agent's `context.used` with the latest usage in its own log, 11 samples, all equal.
- [x] **AC6** `integration`: parity passes.

## Testing Approach

1. `npm run check`.
2. `scripts/fixture_render.py` and `scripts/parity.py` on a spare port, one at a time.
3. The live check against the live gatherer.

## Out of Scope

- Warning colours or alerts for a full context.
- Context for agents that aren't Claude Code sessions.
- Changing what the shares count.

## References

- `specs/002-world-json.md` (gatherer, transform, world), `specs/003-one-action-at-a-time.md`.
- The live check: a tool that reads the author's own agents' logs and running servers, so it is kept outside this repository.
