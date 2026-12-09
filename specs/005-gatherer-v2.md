---
id: "005"
title: The gatherer as the generic layer over agent session logs
status: pending
blocked_by: ["002"]
blocks: []
---

# 005: The gatherer as the generic layer over agent session logs

## Overview

JJ: *"... we need to make the gatherer the generic layer that allows us to output something generic from the Claude Code session logs, and maybe in the future the Codex logs or other harness logs. It worries me that it doesn't do sub-agents yet. This gatherer is not only for TNI; it should also feed Command Bridge. And right now with Command Bridge we have a lot of visibility into what these sub-agents are doing."* And: *"I would like all the functionality that enables Command Bridge around visualizing what each agent and sub-agent is doing, what they're executing, what they're reading, what they're writing. Everything from the session logs without the need for a hook."*

Today two readers parse the same logs. Command Bridge's `fleet.py` builds the repo canvas: per-file reads, edits and writes, and per-command runs, with each lane's sub-agent transcripts folded in. The gatherer `tni-agents` (spec 002) builds the agent state: one record per agent, its newest 12 calls, sub-agents folded into the parent and never listed. Neither keeps a history a third consumer can replay, so a consumer that needs every read, edit, write and command as it happened has nothing to read.

JJ, on who builds it: *"I worry that these things are too different from each other, especially the art generation and the specifics of TNI. That's why I think the contracts are important. The contract about the gatherer output that's generic, and that has nothing to do with TNI."* And: *"Command Bridge knows all the agent states and what they're doing, all the agents and sub-agents, including when they communicate to each other and all of that. So I would like all of that to be the gatherer's output so that we can fully consume it from TNI and Command Bridge, etcetera."* So the gatherer's output is its own versioned contract, with no TNI or Command Bridge concept in it, and TNI, Command Bridge and any other reader of the stream are separate consumers that meet the gatherer only there.

This spec makes the gatherer the one reader of agent session logs. It adds three things beside today's document: sub-agents as entries of their own under their parent, the per-file and per-command totals Command Bridge's canvas draws, and an append-only stream of every read, edit, write and command. All of it comes from the logs alone, behind one adapter per harness. Then Command Bridge's canvas moves onto it and its own log parsing goes.

> **Completion rule:** This spec is not complete until all acceptance criteria are verified through the fast tests, the recorded-log fixtures, Command Bridge's own fleet tests and harness (`scripts/tnitab.py`, the repo canvas harness), and the live truth check against both consumers. Build-only verification is insufficient. The agent must iterate until verification passes.

## Goals

- One reader of session logs; TNI, Command Bridge and any other consumer read what it writes.
- Every sub-agent visible as itself: what it read, wrote and ran, under the agent that started it.
- A complete, replayable record of agent activity, not a recent window: what each agent and sub-agent read, wrote and ran, its state over time, and every message between agents and with a person.
- A second harness (Codex) can be added as one adapter, with no consumer changed.

## Architecture

**Container view** (labels: NEW, CHANGED, REUSED)

```mermaid
flowchart LR
  logs["Session logs<br/>~/.claude*/projects/**/*.jsonl<br/>+ &lt;session&gt;/subagents/agent-*.jsonl<br/>(REUSED)"]
  herdr["Herdr panes<br/>(REUSED)"]
  subgraph G["tni-agents gatherer (CHANGED)"]
    ad["Claude Code adapter<br/>(NEW seam)"]
    fold["Fold: agents, sub-agents,<br/>file and command totals<br/>(CHANGED)"]
  end
  state["agents.json<br/>TNI and CB's derived view<br/>(REUSED, unchanged)"]
  ent["entities.json<br/>agents + sub-agents + totals<br/>(NEW, the contract)"]
  stream["events/*.jsonl<br/>append-only stream<br/>(NEW, the contract)"]
  tni["TNI server<br/>/world transform<br/>(REUSED)"]
  cb["Command Bridge<br/>/fleet/state + repo canvas<br/>(CHANGED: reads totals, drops its own parsing)"]
  brain["Another consumer<br/>(any reader of the stream)"]
  logs --> ad --> fold
  herdr --> fold
  fold --> state
  fold --> ent
  ad --> stream
  state --> tni
  state --> cb
  ent --> cb
  sse["GET /events?since=seq<br/>Server-Sent Events, 127.0.0.1<br/>(NEW)"]
  stream --> sse
  sse --> cb
  sse --> tni
  sse --> brain
```

**Component view of the gatherer**

```mermaid
flowchart TB
  tail["Log tailer: offsets per file,<br/>new parent and sub-agent logs found<br/>(REUSED, extended to list sub-agents)"]
  adapter["Harness adapter: raw line → generic event<br/>(NEW seam; Claude Code only)"]
  ev["Generic event<br/>(NEW contract, below)"]
  writer["Stream writer: append, rotate by day<br/>(NEW)"]
  agg["Aggregates per agent and per sub-agent:<br/>files, commands, tokens, context<br/>(NEW, the fleet.py totals)"]
  rules["State rules: activity, doing, jobs,<br/>delegating (REUSED from spec 002)"]
  doc["agents.json writer, single writer, atomic<br/>(REUSED)"]
  edoc["entities.json writer, single writer, atomic<br/>(NEW)"]
  tail --> adapter --> ev
  ev --> writer
  ev --> agg --> edoc
  ev --> rules --> doc
```

## Requirements

### Functional Requirements

- **FR1 — Sub-agents are entries.** The entities document (FR8) lists every agent and every sub-agent active in the retention window as its own entry: an id stable for its life, its `parent` (null for a main session; else the session or sub-agent that launched it), its type and short description as the launch call states them, `started`, `ended` (null while running), whether it has a call open now, and its newest call.
- **FR2 — Totals Command Bridge's canvas draws.** Each agent and each sub-agent carries, over the retention window: per file path, the counts of reads, edits and writes, characters written, the last time and last operation; per command (its program and first subcommand word), runs, input and output characters, and the last time. A parent's totals include its sub-agents', as `fleet.py` credits them today, and the sub-agent's own totals stay on its entry.
- **FR3 — The event stream.** Every tool call any agent or sub-agent makes is appended, once, to an append-only stream as a generic event (contract below) when the log shows it, and its result's time is appended when the log shows that. Nothing is ever rewritten. Consumers read from a cursor and get every event after it. **Each call has exactly one end** (JJ: "Duration is important"): the result that completes it carries `duration_s` (from the call to its end) and `outcome` (`ok` / `error` / `interrupted` / `abandoned`). A background job's end is its real end, on the call's own id, never its launch receipt. A call its session's exit left open is `abandoned` when that exit is read. The entities document lists each entity's calls running now (`open_calls`).
- **FR4 — The adapter seam.** Turning one harness's log line into generic events is the only harness-specific step. Claude Code is the one adapter. A consumer never reads a harness log.
- **FR5 — Logs only.** Everything above comes from the session logs, the sub-agent transcripts beside them and Herdr, as today. No hook, no registration by the agent.
- **FR6 — Command Bridge moves onto it.** Command Bridge's repo canvas, cards and per-file dots take their per-file and per-command totals, sub-agents included, from the gatherer. Its own session-log parsing is removed.
- **FR8 — A neutral, versioned contract.** The stream and a new entities document (`~/.agent-state/entities.json`: every agent and sub-agent with its totals, FR1-FR2) are the generic output. They carry a `schema` version, are described by a JSON Schema file shipped with the gatherer, and name nothing of any consumer: no lane, lead, liaison, voice, station, floor, world, fleet or bridge. An agent is named by its session id and the name its log gives it; a command by its program and first subcommand word. Today's `agents.json` stays as a derived view for TNI and Command Bridge, unchanged (TC3), and is not part of the contract.
- **FR9 — State over time.** Every agent and sub-agent has one state at any moment, from a closed neutral set: `working` (a call of its own open, or work in the last 20 s), `waiting_person` (asking a person: a permission prompt, a question, or a blocking wait for a person's words), `waiting_agent` (its only open work is sub-agents or other agents it started or asked), `idle`, `ended`. Each change is a `state` event on the stream, and the entities document carries the current state and since when. The rules are the ones the agent-state document uses today, restated in these words.
- **FR10 — Communication as events.** Every message between agents, and between an agent and a person, is a `message` event: `from` and `to` (an agent or sub-agent id, or `person`), `channel` from a closed neutral set, its time and character count, never its text. Channels: `spawn` (a sub-agent launched, with its task) and `return` (its result reaching the parent); `note` (one agent's text delivered to another agent's session); `mail` (a message through an agent mailbox); `speech` (spoken to or heard from a person); `prompt` (typed by a person into a session); `reply` (an agent's turn-ending answer to a person). Which commands and tool results are which channel is a shipped table of patterns (data the adapter loads, e.g. a voice tool's speak and relay commands, a mailbox tool's send command), so recognising a new tool is a table row, and the contract still names no tool.
- **FR11 — Transport: snapshot, log, live push.** A consumer reads the entities document (the snapshot, kept current, carrying the `seq` it reflects) on start, then follows the event log from that `seq`, never rebuilding from scratch. The gatherer's local server pushes new events live as Server-Sent Events at `GET /events?since=<seq>` (on 127.0.0.1 only): it first replays every kept event after `since`, then streams each new one as it is appended, each SSE message's `id` its `seq`, so a reconnecting client resumes with `Last-Event-ID`. A `since` older than the oldest kept event is answered with an error event naming the oldest `seq`. Between messages it sends an SSE comment, `: read <t>`, after each stream step and once on connect: when the stream last began reading the logs (added later: never an event, never kept). No broker (no Kafka, no Redis): files on disk and one HTTP server.
- **FR7 — Privacy as today.** An event carries the tool, a file path, a command's family and subcommand, counts and times. It never carries prompt or reply text, file contents, command arguments beyond the subcommand, or command output.

### Generic event (the stream's contract)

One JSON object per line:

| Field | Meaning |
|---|---|
| `seq` | Strictly increasing across the stream; the cursor |
| `t` | The log's own timestamp, epoch seconds |
| `harness` | `claude-code` |
| `schema` | The contract's version, e.g. `1` |
| `agent` | The session id, for a main session; the sub-agent's id for a sub-agent |
| `name` | The name the log gives the agent, if any |
| `parent` | Null for a main session; the launching agent's id for a sub-agent |
| `kind` | `call`, `result`, `agent_start`, `agent_end`, `compact`, `state`, `message` |
| `state` | For a `state` event: the new state (FR9) |
| `from`, `to`, `channel` | For a `message` event (FR10); `to` may name several |
| `tool` | The tool's name (`Read`, `Edit`, `Write`, `Bash`, `Grep`, `Agent`, …) |
| `op` | `read`, `edit`, `write`, `run`, `search`, `fetch`, `launch`, or null |
| `path` | The file path, for a file operation |
| `cmd`, `sub` | A command's program and first subcommand word, for a run |
| `chars` | Characters written or sent, when the log states them |
| `call` | The call's id, pairing a `result` with its `call` |

### Non-Functional Requirements

- **NFR1**: An event reaches the stream within 2 s of its log line, and the agent-state document within 2 s too (spec 004 measured 2.43 s once; this spec meets 2 s).
- **NFR2**: The gatherer reads each log once, from its last offset. Its CPU over a 10-minute live sample stays at or under today's gatherer plus Command Bridge's board reader, measured before and after.
- **NFR3**: The stream keeps at least 7 x 24 h: a day file goes once all of it is older than that (`WEEK_S`). A consumer whose cursor fell off the start is told so, with the oldest `seq` still kept. *(Changed, on station counting: "7 days" was seven calendar days, as little as six days and some hours, and TNI now counts each station's touches for 7 x 24 h from this stream, so a station last touched in that gap dropped a day early at the switch.)*

### Technical Constraints

- **TC1**: The gatherer stays the single writer of `~/.agent-state/agents.json` (spec 002 TC4) and of `entities.json` beside it; the stream lives in `~/.agent-state/events/`, one file per day.
- **TC4**: Separate workstreams meet only at the contract (JJ): the gatherer, TNI, Command Bridge and the art are built by separate sub-agents, each given the contract's schema and not the others' code.
- **TC2**: Command Bridge moves in three stages (expand, migrate, contract; Spec Writing Rules 11). It stays working at every stage.
- **TC3**: The agent-state document only grows fields in this spec; no existing field changes meaning, so TNI's transform and Command Bridge's `/fleet/state` keep working untouched until they choose to read the new ones.

## Implementation Tasks

- [ ] **Stage 1, expand: the gatherer.** The adapter seam, sub-agent entries, the totals, the stream, beside every existing field.
- [ ] **Stage 2, migrate: Command Bridge reads the totals.** Its repo canvas, cards and dots read the gatherer's totals for one release, with its own parser still present and compared against.
- [ ] **Stage 3, contract: Command Bridge's parser goes.** `fleet.py`'s session-log reading removed once Stage 2's comparison is clean.
- [ ] **Stage 4, TNI reads the contract.** TNI's server builds its world from `/entities` and the event stream instead of `agents.json`, in three sub-stages of its own (expand, migrate, contract). See "Stage 4 — TNI reads the contract" below.
- [ ] Recorded-log fixtures: a lead with two foreground sub-agents and one async sub-agent, a sub-agent that launches its own sub-agent, a compaction mid-way, a sub-agent killed by `TaskStop`.

## Acceptance Criteria

### Stage 1 — the gatherer
- [x] **AC1** `unit`, seam: the Claude Code adapter. Recorded parent and sub-agent log lines give exactly the expected generic events (every field above), and no prompt, reply, file content or command argument appears in any of them; seen red with an argument leaked into `sub`. Every result that completes its call carries its `duration_s` and `outcome`, and each call read has at most one: a long foreground command, a background job and a watch (each to its real end), a refused call, and a call abandoned at its session's exit.
- [x] **AC2** `unit`, seam: the fold. From the fixture's events, each sub-agent's entry has its parent, type, description, `started`, `ended`, open-call flag and newest call, and a sub-agent's own sub-agent names it as parent; seen red with sub-agents folded into the parent as today.
- [x] **AC3** `unit`, seam: the totals. For the fixture, the per-file and per-command totals for the parent and each sub-agent equal `fleet.py`'s `_read_claude_session` on the same logs, field for field, with the parent's including its sub-agents'; seen red with sub-agents' totals dropped. Two differences are intended, and only these two are allowed: a call is counted once though the log also holds its `api-request-blob` copy (`fleet.py` counts it twice), and a quoted word is never a program or subcommand (`fleet.py` splits inside quotes, an FR7 leak). The test and AC6's truth script compare against `fleet.py` with exactly these two applied (`scripts/fleet_patches.py`), each seen red on the behaviour it replaces. Over a window (FR2): the totals equal `fleet.py` read with `since` at the window's start (`fleet-totals-window.json`).
- [x] **AC1b** `unit`, seam: the contract. Every event and the entities document validate against the shipped JSON Schema, carry `schema`, and contain none of the consumer words in FR8 as a key or a fixed value, and `GET /entities` returns the same document as the file; seen red with a `lane` key added. The schema states `duration_s`, `outcome` and `open_calls`; a receipt carries neither of the first two.
- [x] **AC2b** `unit`, seam: state over time. For the fixture, each entity's sequence of `state` events equals a hand-worked timeline (a lead working, then waiting on a person in a blocking wait, then waiting on its async sub-agent, then idle; the sub-agent working then ended), and the current state in the entities document matches its last event; seen red with a sub-agent's open call not counted as the parent's `waiting_agent`.
- [x] **AC2c** `unit`, seam: messages. For the fixture, every spawn and return, every note from one agent to another, every mailbox send, every spoken line to and from a person, every typed prompt and every turn-ending reply produces exactly one `message` event with the right `from`, `to` and `channel`, and none carries text; adding a new tool's row to the pattern table makes its sends appear with no code change; seen red with the table row removed.
- [x] **AC4** `integration`: the stream. Gatherer run over the fixture logs written into a temp dir line by line: every call and result appears once, in order, `seq` strictly increasing, nothing rewritten across a gatherer restart, and a cursor older than the oldest kept file gets the stated answer.
- [x] **AC4b** `integration`: the transport. A client reads the snapshot, opens `GET /events?since=<its seq>`, and while fixture lines are written gets every later event exactly once and in order, with nothing missed between snapshot and stream; dropping and reconnecting with `Last-Event-ID` resumes with no gap or repeat; a `since` older than the oldest kept event gets the error event naming it; the server binds 127.0.0.1 only. Seen red with the replay-before-live step removed (the events between snapshot and connect go missing).
- [x] **AC5** `integration`: timing. In the same temp-dir run, each event's appearance on the stream and in the document is within 2 s of its line being written, over 50 lines.
- [ ] **AC6** `integration`: the live check gains a third layer. Against the live logs for 10 minutes, every live agent's and sub-agent's totals equal what `fleet.py` reports for the same window, 11 samples, all equal.

### Stage 2 — Command Bridge reads the totals
- [ ] **AC7** `integration`: Command Bridge's fleet tests, run against the gatherer's totals instead of its own parser, all pass; its repo canvas harness and `scripts/tnitab.py` all pass.
- [ ] **AC8** `integration`: for 10 minutes live, Command Bridge's board built from the gatherer equals the board built by its own parser for every lane, sub-agent files included; the comparison is logged.

### Stage 3 — contract
- [ ] **AC9** `integration`: a search of Command Bridge for session-log parsing (`_read_claude_log`, `_read_claude_session`, `subagents/agent-`) returns nothing; its full suite passes; its canvas still shows a sub-agent's files under its lane, checked on a fixture lane with a sub-agent.

### Cost and load
- [ ] **AC10** `integration`: NFR2's CPU measurement, before and after, on the live machine while JJ is away, recorded.
- [ ] **AC11** `integration`: a real busy day under load (JJ: *"We would need to test how it does with all the information that we're currently tracking in Command Bridge and that we need for TNI ..."*). Replay a real busy day's full session logs, every agent and sub-agent, through the gatherer into a temp dir, at real speed for a busy hour and as fast as it will go for the whole day, while JJ is away. Measure and record: events per second (mean and peak minute), event log size per day, entities snapshot size, end-to-end latency from log line to an SSE consumer (median, p95, max), and gatherer CPU and memory. Then prove each consumer gets what it needs from the output alone: (a) Command Bridge's board built from it equals `fleet.py`'s for every lane over the day; (b) TNI's agent-state view and world built from it equal today's at sampled moments; (c) a third consumer that marks each file on its read finds every file of one folder read by every agent and sub-agent that day, checked against a direct grep of the logs for Read calls on that folder's paths.

## Testing Approach

1. `npm run check` (TNI) for AC1-AC5.
2. The live check with the new layer for AC6.
3. Command Bridge: the fleet tests, its repo-canvas harness and `scripts/tnitab.py`, on isolated ports, for AC7-AC9.
4. CPU sampling per AC10, one heavy job at a time.

### Test Cases

| Input | Expected |
|---|---|
| A lead launches two foreground sub-agents that each Read and Edit files | Two entries under the lead; each sub-agent's files on its own entry and in the lead's totals |
| An async sub-agent keeps running after the lead's turn ends | Its entry stays working, the lead reads delegating, as today |
| A sub-agent launches its own sub-agent | The inner one's parent is the outer one |
| A sub-agent stopped by `TaskStop` | Its entry gets `ended` and an `agent_end` event |
| A compaction in the parent | A `compact` event; sub-agent entries unaffected |
| The gatherer restarts mid-session | No event written twice, none missed |
| Agent A sends a note to agent B through a voice tool's relay command | One `message` event, from A to B, channel `note` |
| A person speaks; the agent's blocking wait returns the words | `message` from `person` to the agent, channel `speech`; the agent's state leaves `waiting_person` |
| A lead's only open work is its async sub-agent | Lead `waiting_agent`, sub-agent `working` |

## Usage Examples

```
tni-agents                            # as today; now also writes ~/.agent-state/events/YYYY-MM-DD.jsonl
curl 127.0.0.1:8792/agents            # today's derived view, unchanged
curl 127.0.0.1:8792/entities          # the contract's entities document: agents, sub-agents, totals
```

```
curl -N "127.0.0.1:8792/events?since=1042"   # replay every event after seq 1042, then stay open for new ones (SSE)
```

A consumer reads the entities document on start, takes its `seq`, then follows `/events?since=<seq>`; reconnecting sends `Last-Event-ID`. A consumer with file access may read the day files in `~/.agent-state/events/` instead.

## Out of Scope

- Any consumer of the stream beyond TNI and Command Bridge (this spec only gives one the stream it needs).
- A Codex or other-harness adapter (the seam exists; the adapter is its own spec).
- Changing TNI's world, transform or page to draw sub-agents.
- Hooks of any kind.
- Any change to what the agent-state document's existing fields mean.

## Stage 4 — TNI reads the contract

JJ: *"Is TNI using the new gatherer? I think that should be already switched."* It is not. TNI's server builds `/world` from `~/.agent-state/agents.json` (`readAgentState` in `main.ts`, then `step` and `withVoice` in `world.ts`). That file is the gatherer's old derived view, made by `gather` (`agents.ts`) from the reader's sessions, herdr's word and Command Bridge's `/status`. It is not part of the contract (FR8). This stage moves TNI onto the contract: the `/entities` snapshot, then the event stream from its `seq` (FR11), with the facts the contract can't hold taken from their owners.

> **Completion rule:** This stage is not complete until AC12-AC20 are verified through the fast tests, the recorded-log and contract fixtures, the slow tier, `npm run e2e`, `scripts/parity.py`, `scripts/fixture_render.py` and the live both-ways check. Build-only verification is insufficient. The agent must iterate until verification passes.

**What stays as it is.** The transform (`step`, `withVoice`, `transform`) and the world contract are unchanged: they still take agent-state documents (`AgentState`, `AgentRecord`). What changes is who makes those documents for TNI: a builder inside TNI's server, from the contract. So the world rules, the agent-state fixtures (`web/fixtures/agents/`) and every world fixture keep working, and "built both ways" compares two inputs to one transform. The gatherer keeps writing `agents.json` for Command Bridge (spec 002 FR11, stage 5); retiring it is not this stage.

### TNI's new data path

**Container view** (labels: NEW, CHANGED, REUSED, REMOVED)

```mermaid
flowchart LR
  logs["Session logs + sub-agent transcripts<br/>(REUSED)"]
  herdr["Herdr panes<br/>(REUSED)"]
  subgraph G["tni-agents gatherer (CHANGED: neutral additions G1-G3)"]
    fold["Adapter + fold<br/>(REUSED)"]
    old["gather → agents.json<br/>(REUSED, kept for Command Bridge)"]
  end
  ent["GET /entities<br/>snapshot + seq<br/>(REUSED; + terminals, context: NEW)"]
  sse["GET /events?since=seq<br/>SSE (REUSED; + terminals, usage events: NEW)"]
  cbs["Command Bridge GET /status<br/>lanes, liaisons, lane_states,<br/>lane_waiting, live lane (REUSED)"]
  disk["Repos on disk<br/>fileFacts: repo, note (REUSED)"]
  subgraph T["TNI server (CHANGED)"]
    follow["Contract follower:<br/>snapshot, cursor, SSE, Last-Event-ID<br/>(NEW)"]
    build["Agent-state builder:<br/>contract + CB facts + disk →<br/>agent-state document (NEW)"]
    xf["transform: step + withVoice<br/>(REUSED, unchanged)"]
    read["readAgentState(agents.json)<br/>(4b: comparison only; 4c: REMOVED)"]
  end
  page["GET /world → the page<br/>(REUSED)"]
  logs --> fold
  herdr --> fold
  fold --> ent
  fold --> sse
  fold --> old
  ent --> follow
  sse --> follow
  follow --> build
  cbs --> build
  disk --> build
  build --> xf
  cbs --> xf
  old -.-> read
  read -.-> xf
  xf --> page
```

**Component view of the builder** (all NEW; pure, given the folded contract, Command Bridge's facts, file facts and `now`)

```mermaid
flowchart TB
  snap["Snapshot: entities, seq"]
  ev["Events after seq:<br/>call, result, state, message,<br/>agent_start/end, terminals, usage"]
  mem["Per-entity memory:<br/>own calls (open/closed), jobs,<br/>last event t, notes sent, prompts"]
  map["Field rules (the table below):<br/>lane, up, activity, since, doing,<br/>recent, briefing, jobs, context"]
  cb["Command Bridge facts:<br/>lead, leads, voice, laneless lanes"]
  doc["Agent-state document<br/>(AgentState, as gather writes it)"]
  snap --> mem
  ev --> mem
  mem --> map
  cb --> map
  map --> doc
```

### Where each field TNI's world uses comes from

Every field of `AgentRecord` (`agents.ts`), and which of them the transform reads (`world.ts`). Constants are today's: `AT_MAX_S` 60 s, `CALL_MAX_S` 600 s, `BG_MAX_S` 6 h, `DELEGATE_S` 60 s, `ACTIVE_S` 3 h, `MEET_S` 30 s. "Own" means the main session's entity (`parent` null), not its sub-agents.

| Field | Read by the transform for | Today, from | In the v2 contract | Gap and where it comes from |
|---|---|---|---|---|
| document `t` | every time rule | the gatherer's tick | entities `t`; events' `t` | None: the builder stamps each document with its own build time, one a second, as `gather` does. |
| `lane` | identity, beds, colours | the log's `agent-name`, else the session id; newest log per name | entity `name` ?? `id`, main sessions only; newest by its newest event | **Partly.** A lane that only Command Bridge lists, with no log in the stream, has no entity → **C1** below. A herdr pane with no log → **G1**. |
| `up` | asleep or not; who can meet; who holds a radio | herdr: pane present and not `off`; a `cost-state` exit is down; no herdr: a log written in the last 3 h | `state: ended` covers the exit (a main session ends on `cost-state`). Nothing says a pane is open. | **Gap G1.** No pane fact. Fallback without herdr: the entity's newest event within `ACTIVE_S`, from the stream. |
| `lead` | (not read by the transform; kept for the record and the live check) | Command Bridge `liaisons` | none | **Gap C1**: Command Bridge's fact. |
| `leads` | radios held, the watch-loop rule (`listening`) | Command Bridge `liaisons` keys | none | **Gap C1**. |
| `activity` | idle grace, cafe, hand up, thinking, delegating station | `gather`: herdr's word refined by the log (`laneState`), mapped to four words | entity `state` and `state` events (FR9: log-only, plus herdr's `blocked`) | **No source gap; a mapping in the builder:** `working` → `working`; `waiting_person` → `waiting`; `waiting_agent` → `delegating` when a descendant entity is `working` or its open own call is an `Agent`/`Task` launch, else `idle` (an `agent-mail watch` is a listener, idle today); `idle` → `idle`; `ended` → `idle`, with `up` false. Today's `delegating` (a working lane whose sub-agents moved in the last `DELEGATE_S`, with nothing current of its own but the launch) is held to the same by AC12. **Expected differences:** herdr's `idle`/`done`/`working` no longer shape it (FR9 is log-only by design); each that AC12 or AC16 finds is listed below before it counts. |
| `since` | the 30 s idle grace, first place's `since` | held while the activity holds; idle since its last call or result; on first sight, its last prompt | entity `since`; `state` events' `t` | **A mapping, not a gap, and the one most likely to move the world:** FR9's idle begins when its 20 s window expires, today's idle `since` is the last work itself. The builder takes idle `since` from the entity's own newest `call` or `result` event, not from the `state` event, else every agent reaches the cafe 20 s late. On first sight, working since its last `message` with channel `prompt` to it. A `delegating`/`idle` split inside one contract state is timed by the builder from the event that made it. |
| `doing.tool`, `.op`, `.t` | the agent's place and pose | its newest own call, at most 60 s old or still open, only when not idle | `call` events (`tool`, `op`, `t`, `call`); `result` events close them; entity `last`, `open` | None. `op`: `read` → `read`; `edit`, `write` → `write`; anything else → null. Open = a `call` with no `result` of that `call` id, within `CALL_MAX_S`, whose `waits` is absent. |
| `doing.target` | the file's station | the file path, forward slashes | `call.path`, fleet.py's spelling (backslashes, drive upper-cased) | None; the builder respells it as today's reader does (`canon`, then `\` → `/`), only when `op` is a file op. AC12 holds the spelling on the fixture logs. |
| `doing.repo`, `doing.note` | which floor (`repo`); `note` is kept, unread | `Reader.fileFacts` on disk | none, by design: facts on disk, not in logs | **Not a contract gap:** TNI's server reads the disk, as it does today (`fileFacts`). |
| `doing.command`, `.sub` | a command's floor and station; Command Bridge's watch loop (`command === "command-bridge"`) | the reader's `parseCommand` (first program and subcommand) | `call.cmd`, `call.sub` (first of `runs`) | None in kind. **Risk named:** a variable-invoked program (`$cb='…/command-bridge.cmd'; & $cb brief`, PROJECT_UNDERSTANDING's PowerShell rule) reads as its program today; the contract's FR7 quoting rule must give the same, or the watch loop and its meetings break. `tests/fixtures/min-play-logs` has that shape; AC12 runs it. |
| `recent[]` | every call since the last document furnishes its floor | its own calls of the last 60 s or still open, newest first | own `call` events | None. Sub-agents' calls stay out, as today (a sub-agent's work is never its parent's action). |
| `voice` | `talk`, `listen` radios; `held` | Command Bridge `lane_states` (`speaking`), the live lane while the user speaks (`user_speaking`/`speech_active`), `lane_waiting` (`held`) | `message` channel `speech` marks a `say` at its call and the user's words at a `watch` result, not when a clip plays or waits | **Gap C1.** Playback is Command Bridge's queue, not the log's: a clip can wait minutes after its `say` (spec 002 FR2a). |
| `briefing` (`with`, `dir`, `t`) | meetings (spec 003's queue) | the reader's `noteBrief`: an own `command-bridge brief --lane X` or `SendMessage` to X, held `MEET_S` after its last line, `t` its first | `message` channel `note`, `from` and `to` resolved to entity ids | None: `note` is exactly today's two sources. The builder applies today's pairing (`gather`'s two loops): a note from a main session to a main session, both resolved; a `{kind: "address"}` recipient is no meeting, as a brief to an unknown lane is none today. |
| `jobs[]` | `thinking` (no job running); a lead's work | its and its sub-agents' background calls that count as work, under 6 h, ended by notice, `TaskStop`, `finished` meta or a restart; empty when down | `call` with `bg: true`; `result` with `job: started` / `ended`; `waits` marks a call that only waits | None. A job is a `bg` call of the entity or any descendant with `job: started` and no `job: ended`, no `waits`, within `BG_MAX_S`, started after the entity's newest `agent_end`; empty when not `up`. |
| `context` (`used`, `window`) | the life bar's fill (spec 004) | the reader: newest own assistant message's input + cache tokens, or a compaction's `postTokens`; `windowOf` over `MODEL_WINDOWS` with its two corrections | `compact` events carry no tokens; no usage anywhere | **Gap G2.** |
| (not a record field) the roster | sleepers' beds | TNI's private `roster.json` | n/a | None: TNI's, unchanged. |
| (not a record field) voice of the moment | `withVoice`'s sub-second radios | Command Bridge `/status` via `voiceNow` | n/a | None: already Command Bridge's own endpoint. |

### The gaps, and where each comes from

The contract names no consumer (FR8), so a consumer's fact goes either to its owner or into the contract as a neutral fact about agents.

- **C1: Command Bridge's facts (`lead`, `leads`, `voice`, the lanes it lists without a log).** **TNI reads them from Command Bridge's own `/status`**, as its server already does for `withVoice` (`voice.ts`), with `gather`'s parse (`parseBridge`: `liaisons`, `lane_states`, `lane_waiting`, `lane`, `user_speaking`/`speech_active`, `lanes`) and the gatherer's hold rules (a failed read keeps the last answer `BRIDGE_HOLD_S`). Why not the contract: none of them is in a session log, and every one is a Command Bridge word (liaison, lane, voice), which FR8 keeps out. Why not a neutral fact: "who leads whom" and "which clip is queued" exist only inside Command Bridge, so a gatherer copy would be a second writer of Command Bridge's state. With no Command Bridge running, these are null and false, as `gather` gives them today.
- **G1: whether a terminal holds a session (`up`).** **A neutral fact added to the contract by the gatherer workstream:** the entities document gains `terminals` (the names on the terminal panes open now, or null when none could be read), and the stream gains a `terminals` event when that set changes. Herdr is already a source the gatherer reads (FR5) and its labels are the agents' names, so this is a fact about agents, not about TNI. Why not TNI reading herdr itself: a second herdr reader beside the gatherer's, and `up` is an agent-state rule (AGENTS.md: the gatherer owns agent state). The pane's own words other than presence stay out: `blocked` already reaches the stream through FR9's permission rule.
- **G2: context fill.** **A neutral fact added to the contract:** a `usage` event when a main session's newest assistant message reports usage (`used`: input + cache-read + cache-creation tokens; `model`: the bare id the log gives), the `compact` event gaining `trigger` (`auto` or `manual`) and `pre`/`post` tokens, and each entity's newest `context: { used, model, t } | null`. Counts and a model id only (FR7 holds). **The window table moves to TNI** (`MODEL_WINDOWS`, `windowOf` and its two corrections, spec 004 TC2): a window is a reading of how full, which is the consumer's judgement over a model id.
- **G3: a cold start during the gatherer's rebuild.** On `spec-005-rebuild`, `/entities` answers the `rebuilding` marker (503) from the gatherer's start until its totals are rebuilt, about 200 s live. TNI starts the gatherer when none runs (spec 002 FR12), so TNI's own start would show no agents for that long, where `agents.json` is written within seconds. TNI needs no totals. **A neutral addition:** `GET /entities?totals=0`, the same document without `files`, `commands`, `commits` and `last_commit`, served from the first step, since entities, states and messages come from the kept stream at once. Command Bridge's `/entities` and its marker are unchanged, so its stage 2 never takes empty totals for current. A TNI that follows the stream through a gatherer restart needs neither: the stream is not rewritten (`Last-Event-ID` resumes).

G1-G3 are additive to schema 1, as `commit` was. **Consumers ignore event kinds and fields they don't know**, which this stage states as a contract rule in the schema's description.

### Functional Requirements

- **FR12 — TNI follows the contract.** TNI's server reads `/entities` (with `?totals=0`, G3) on start, then follows `GET /events?since=<its seq>` (FR11), reconnecting with `Last-Event-ID` and re-reading the snapshot when told its cursor is older than the oldest kept event. It folds what it needs (the table above) into a per-entity memory.
- **FR13 — TNI builds the agent-state document from it.** Once a second, the builder turns that memory, Command Bridge's facts (C1) and file facts from disk into an agent-state document of today's shape (`AgentState`), by the table's rules, and the unchanged transform makes the world from it. The builder is pure: the same events, facts and `now` give the same document.
- **FR14 — Command Bridge's facts from Command Bridge.** `lead`, `leads`, `voice` and lanes without a log come only from Command Bridge's `/status` (C1), never from the gatherer.
- **FR15 — The neutral additions (G1-G3), by the gatherer workstream.** `terminals` (snapshot field and event), `usage` events with `context` on each entity and tokens on `compact`, and `/entities?totals=0`, each in `schema/gatherer.schema.json` with FR8's check holding.
- **FR16 — Both ways, side by side (4b).** While migrating, TNI's server builds the world both from the contract and from `agents.json`, each through its own transform memory, at the same document times. `GET /agents` and `GET /world` answer the contract-built one and name it in an `X-TNI-Source: contract` header; `?source=file` answers the other, for the comparison.
- **FR17 — No `agents.json` in TNI (4c).** TNI's server, its scripts and its tests read agent state only through the contract; the gatherer still writes `agents.json` for Command Bridge.

### Non-Functional Requirements

- **NFR4**: A log line reaches TNI's `/world` within 2 s at p95, measured end to end over 50 lines (today's path measured up to 2.43 s, spec 004).
- **NFR5**: The builder's step stays under 50 ms for a nineteen-agent fleet (spec 002 NFR1's budget).

### Sub-stages (Spec Writing Rules 11)

1. **4a, expand.** The gatherer adds G1-G3 (FR15). TNI adds the follower and the builder (FR12-FR14) beside `readAgentState`; nothing live reads the builder yet, only tests and a comparison route. *blocked_by: the schema additions (G1-G3) landed in `schema/gatherer.schema.json`, after `spec-005-rebuild` merges.*
2. **4b, migrate, one batch at a time, each verified before the next:**
   - **B1:** the live `/world` from the builder, with `?source=file` beside it (FR16); AC16 and AC17 pass.
   - **B2:** TNI's `/agents` route from the builder; the live check's agents layer (its layer 1) judges it against the logs, as it judged the file.
   - **B3:** e2e's and the slow tier's TNI read only the contract; they still start a gatherer.
3. **4c, contract.** `readAgentState` and `agentStatePath` leave TNI's server and the `?source=file` route goes (FR17), proven by AC19's search.

### Acceptance Criteria

**4a, expand**
- [ ] **AC12** `unit`, seam: the builder. The recorded-log fixtures (`tests/fixtures/agent-logs`, `tests/fixtures/min-play-logs`) run through the adapter and the fold into events, then the builder, at a document a second; at every document the record equals `gather`'s on the same logs with the same herdr and Command Bridge stand-ins, field for field, but for the differences listed under "Intended differences" below. Seen red with idle `since` taken from the `state` event, with `waiting_agent` mapped to `delegating` without a working descendant, and with a sub-agent's call made its parent's `doing`.
- [ ] **AC13** `unit`, fixtures at both layers. For `briefing-at-one-station`, `lead-delegating`, `idle-past-grace`, `all-panes-down`, `leads-one-talking`, `life-bars` and `lead-edits-between-two-watches`, a contract fixture (`web/fixtures/contract/<name>/`: a snapshot, an events file and a Command Bridge `/status` stand-in per document time) builds exactly that agent-state fixture's documents, and through the transform exactly its world fixture; `/world?contract=<name>` answers it. Seen red with the note-to-meeting rule broken and with `terminals` ignored.
- [ ] **AC14** `unit`, seam: the contract additions (gatherer side). Every new event and field validates against the schema, AC1b's consumer-word check still holds over it, `usage` on spec 004's recorded lines equals spec 004 AC1's reading, `terminals` follows a herdr stand-in, and `?totals=0` answers during a rebuild with the marker still on `/entities`. Seen red with a consumer word added and with `?totals=0` waiting for the rebuild.
- [ ] **AC15** `integration`: the transport. TNI's server against a real gatherer process on a temp home, fixture lines written line by line: the snapshot, then every event once; the gatherer killed and restarted, TNI resumes by `Last-Event-ID` with no gap or repeat and its next document equals a cold build's; a cursor older than the oldest kept event makes it re-read the snapshot; a log line reaches `/world` within NFR4. Seen red with `Last-Event-ID` dropped on reconnect. Own test file in `tests/slow/` (not `agents.test.ts`, which `spec-005-rebuild` edits); ports from the system (`TNI_AGENTS_PORT=0`).

**4b, migrate**
- [ ] **AC16** `integration`: built both ways, live. The live check gains a both-ways layer: against the live logs for 10 minutes, 11 samples, each sample reads `/agents` and `/world` from the contract and with `?source=file` at the same document time; every agent's record equals field for field, and every world equals, but for the intended differences. A planted difference (a proxy moving one agent's `since` by 5 s) exits 1. (It was 1 s at first: that sits inside the gatherer's own 1 s tick, so it could never be told from the same change dated a tick apart; see "Intended differences".) Also closes AC11(b): TNI's view built from the stream equals today's at sampled moments of the replayed day.
- [ ] **AC17** `integration`: parity. With `/world` from the contract: `npm run e2e`, `python scripts/parity.py`, `python scripts/fixture_render.py` and `python scripts/agents_check.py` pass, one at a time, on a server from the branch.
- [ ] **AC18** `integration`: the live check's agents layers 1 and 2, unchanged, pass against the contract-built `/agents` and `/world` (each up agent at least 10 of 11 against its own log, as spec 002 AC3).

**4c, contract**
- [ ] **AC19** `unit`: a search of `src/server/main.ts`, `src/web/`, `scripts/` and `tests/` (but the gatherer's own tests) for `readAgentState`, `agentStatePath`, `agents.json` and `source=file` returns nothing; the fast tier, the slow tier and e2e pass.
- [ ] **AC20** `integration`: the both-ways check of AC16, rerun once 4c lands, with `?source=file` gone: the live check layers 1 and 2 against the contract-built answers, 11 samples, each up agent at least 10 of 11.

### Intended differences

Only differences listed here may pass AC12 and AC16, each with the evidence that it is the contract right and `gather` wrong (as AC3 named fleet.py's two). None is listed yet. Candidates, to be confirmed or fixed when AC12 first runs:

- herdr's `idle`, `done` and `working` words, which `gather` uses to refine activity and FR9 doesn't (FR9 is log-only by design, so the stream can be replayed);
- a herdr pane or Command Bridge lane with no log in the 7-day stream. `gather` lists it, and with G1 and C1 the builder should too, so the two should agree. It is listed so that a miss gets looked at, not passed.

A difference that is neither goes back to the workstream that owns it: the builder (TNI), or FR9's rules (the gatherer).

### Parallelism

| Branch | Repo | Files it touches | Overlap with stage 4 |
|---|---|---|---|
| Command Bridge stage 2 (`spec-005-stage-2`) | Command Bridge | `command_bridge/board_compare.py`, `cli.py`, `config.py`, `fleet.py`, `gatherer_board.py`, `server.py`, `scripts/fleet_compare.py`, `tests/…`, `.env.example`, `ai-docs/reference/security.md` | **None.** It reads `/entities` for totals; stage 4 reads the same contract and Command Bridge's `/status`, whose shape stage 2 doesn't change (its `server.py` change is to the fleet push, not `/status`). They run in parallel. The one shared thing is the contract: G1-G3 are additive, and stage 2 must ignore fields and event kinds it doesn't know (the rule above). |
| The gatherer's `spec-005-rebuild` | TNI | `package.json`, `schema/gatherer.schema.json`, `scripts/build.mjs`, `specs/005-gatherer-v2.md`, `src/server/agents-main.ts`, `contract.ts`, `fold.ts`, `gatherer.ts`, `rules.ts`, `stream.ts`, `tests/gatherer.test.ts`, `tests/schema-check.ts`, `tests/slow/agents.test.ts`, `tests/slow/gatherer.test.ts` | **TNI's side (4a-4c consumer work): none but this spec.** TNI's side touches `src/server/main.ts`, a new follower and builder module under `src/server/`, `src/server/voice.ts` (Command Bridge's facts), `src/server/agents.ts` (only to move the window table out), the live check, `web/fixtures/contract/`, new test files in `tests/` and `tests/slow/`, `AGENTS.md` and `PROJECT_UNDERSTANDING.md`. It reads `world.ts`, `queue.ts` and `model.ts` and doesn't change them. It runs in parallel with the rebuild. **The gatherer's side (G1-G3, FR15): overlaps** on `schema/gatherer.schema.json`, `contract.ts`, `fold.ts`, `gatherer.ts` and `agents-main.ts` (and adds `claude-code.ts`), so it is built after `spec-005-rebuild` merges, by the gatherer workstream (TC4). TNI's builder is written against the schema additions once they land, and also reads the `rebuilding` marker the rebuild adds. |

### Out of scope for stage 4

- Retiring `agents.json` or `gather`: Command Bridge still reads it (spec 002 FR11).
- Drawing sub-agents, or any change to the world's rules or the world contract.
- Any Command Bridge change; any change to its `/status`.

## References

- `specs/002-world-json.md` (the gatherer, the agent-state document, FR10, TC4), `specs/004-life-bars.md` (context, NFR1's 2.43 s).
- Command Bridge `command_bridge/fleet.py` (`_read_claude_log`, `_read_claude_session`, `_merge_activity`: the totals this spec moves), `command_bridge/agent_state.py` (stage 5 of spec 002).
- The live check: a tool that reads the author's own agents' logs and running servers, so it is kept outside this repository.
- Check: spec 002's stage 5 did not drop Command Bridge's sub-agent visibility; `fleet.py` still folds `subagents/agent-*.jsonl` into each lane (`command-bridge fleet --hours 3` credited a lane with three scripts only its sub-agent touched). Only the state word moved to the gatherer.
