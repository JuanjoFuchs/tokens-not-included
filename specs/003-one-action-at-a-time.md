---
id: "003"
title: One action at a time per agent, queued
status: pending
blocked_by: ["002"]
blocks: []
---

# 003: One action at a time per agent, queued

## Overview

The ask: one agent was drawn talking to another agent while also holding the radio, listening to the owner and at times talking to them, all at once. It shouldn't be that way: the animations should queue up, and when many are queued, each should play shorter.

Today the world can give one agent a meeting and a radio state at once, and the page draws both. This spec makes each agent do one visible action at a time: a meeting with another agent, talking to JJ on the radio, listening to JJ on the radio. Actions that arrive together play one after another, in the order they happened, and a long queue plays each one shorter.

> **Completion rule:** This spec is not complete until all acceptance criteria are verified through the fast tests, the fixture renders (`scripts/fixture_render.py`) and parity (`scripts/parity.py`). Build-only verification is insufficient. The agent must iterate until verification passes.

## Goals

- An agent is never drawn doing two of these at once.
- Nothing it caused is lost: every action still plays, in order, soon after it happened.

## Requirements

### Functional Requirements

- **FR1**: The world gives each agent at most one current action of `meeting`, `radio talk`, `radio listen`. The quiet radio hold is a pose, not an action, and gives way to any action.
- **FR2**: Actions that start while another is current wait in a per-agent queue and play in the order they started.
- **FR3**: Each action plays for its natural length (a meeting while the brief lasts, a radio talk while the clip plays), capped while others wait: with N waiting, each plays at most `max(3 s, 12 s / N)`.
- **FR4**: Talking to JJ (radio talk) and the user's speaking to the agent (radio listen) go to the front of the queue: the user is never kept waiting behind a meeting between agents. An interrupted meeting resumes after if it is still current.
- **FR5**: The other agent in a meeting is held for that meeting only while the meeting is its current action too; a meeting both sides can't hold at once waits.

### Non-Functional Requirements

- **NFR1**: A radio change still reaches the page within 1 s (spec 002's voice timing).

### Technical Constraints

- **TC1**: The queue lives in the transform (spec 002 stage 2), driven by the agent-state documents' own times, so it stays pure and repeatable; the page only draws the current action.

## Implementation Tasks

- [x] The transform keeps a per-agent action queue and emits only the current action.
- [x] Fixtures: "brief then radio" (an agent briefed by another, then JJ speaks to it), "three briefs at once", "radio talk during a meeting".
- [x] Page draws the current action only.

## Acceptance Criteria

- [x] **AC1** `unit`, seam: the transform: in every fixture no agent ever has more than one current action at any step (a test that fails when two are emitted, seen red).
- [x] **AC2** `unit`: "brief then radio": the radio listen plays first if JJ speaks during the brief, then the brief resumes; order and durations match FR2-FR4.
- [x] **AC3** `unit`: "three briefs at once": they play one after another, each at most `max(3 s, 12 s / N)`.
- [x] **AC4** `kittest-snapshot`: the three fixtures render with each agent drawn in one action at every sampled frame.
- [x] **AC5** `integration`: parity passes.

## Testing Approach

1. `npm run check`.
2. `python scripts/fixture_render.py <url>` and `python scripts/parity.py` on a spare port, one at a time.

## Out of Scope

- New animation rows or art.
- Any change to who briefs whom or when Command Bridge plays a clip.

## References

- `specs/002-world-json.md` (the world, the transform, the voice timing).
