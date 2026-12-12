// A LOG MADE UP FOR A TEST, in the shapes the harness writes: made-logs.ts says which are made, and why.

export type Rec = Record<string, unknown>;
export type Block = Rec;

/** A session's log, or with `agent` one of its sub-agents': records added in the order the harness wrote them, which is not
 *  always the order of their moments. Moments are clock times on `day`. */
export class Log {
  private lines: string[] = [];
  private n = 0;
  private cached = 100000;
  constructor(private day: string, private session: string, private agent?: string) {}
  private add(o: Rec): this { this.lines.push(JSON.stringify(o)); return this; }
  private at(clock: string): string { return new Date(`${this.day}T${clock}Z`).toISOString(); }
  // what every record of a turn carries: the one before it, its own id, where it ran
  private turn(clock: string, type: string, rest: Rec): this {
    const uuid = (k: number) => `00000000-0000-4000-9000-${String(k).padStart(12, "0")}`;
    const k = ++this.n;
    return this.add({ parentUuid: k > 1 ? uuid(k - 1) : null, isSidechain: !!this.agent, ...(this.agent ? { agentId: this.agent } : {}), type, ...rest,
      uuid: uuid(k), timestamp: this.at(clock), cwd: "D:\\work\\dev\\shop", sessionId: this.session });
  }
  /** The session's name. `title`: the record a rename writes, beside the plain one. */
  name(name: string, title = false): this {
    return this.add(title ? { type: "custom-title", customTitle: name, sessionId: this.session } : { type: "agent-name", agentName: name, sessionId: this.session });
  }
  assistant(clock: string, stop: string, ...content: Block[]): this {
    return this.turn(clock, "assistant", { message: { model: "claude-opus-5-5", id: `msg_made${this.n}`, type: "message", role: "assistant", content,
      stop_reason: stop, usage: { input_tokens: 2, cache_creation_input_tokens: 500, cache_read_input_tokens: this.cached, output_tokens: 200 } } });
  }
  /** A tool call, alone in its message, as the harness writes each. */
  call(clock: string, id: string, name: string, input: Rec): this { return this.assistant(clock, "tool_use", use(id, name, input)); }
  /** Text to the user, the turn going on after it, or over. */
  say(clock: string, stop = "end_turn"): this { return this.assistant(clock, stop, { type: "text", text: "x".repeat(80) }); }
  think(clock: string): this { return this.assistant(clock, "tool_use", { type: "thinking", thinking: "" }); }
  result(clock: string, id: string, content: unknown = "x".repeat(60), error = false): this {
    return this.turn(clock, "user", { message: { role: "user", content: [res(id, content, error)] }, ...(error ? {} : { toolUseResult: { interrupted: false }, permissionDecision: { source: "x" } }) });
  }
  /** A prompt, or the harness's own words in a prompt's place. */
  user(clock: string, content: unknown, rest: Rec = {}): this { return this.turn(clock, "user", { message: { role: "user", content }, ...rest }); }
  system(clock: string, subtype: string, rest: Rec = {}): this {
    if (subtype === "compact_boundary") this.cached = 20000;     // (a compacted conversation sends less from then on)
    return this.turn(clock, "system", { subtype, ...rest, isMeta: false });
  }
  queue(clock: string, operation: "enqueue" | "remove" | "dequeue", content?: string): this {
    return this.add({ type: "queue-operation", operation, timestamp: this.at(clock), sessionId: this.session, ...(content ? { content } : {}) });
  }
  /** A notice handed over mid-turn: stamped with the moment it was queued, written later. */
  attached(clock: string, prompt: string): this { return this.turn(clock, "attachment", { attachment: { type: "queued_command", prompt } }); }
  /** The harness's record of a request, and of what it sent: messages already in the log, said again with no moment. */
  request(clock: string): this { return this.add({ type: "api-request", sessionId: this.session, id: `made-${this.lines.length}`, timestamp: this.at(clock) }); }
  shape(clock: string): this { return this.add({ type: "api-request-shape", sessionId: this.session, timestamp: this.at(clock) }); }
  blob(role: "user" | "assistant", ...content: Block[]): this { return this.add({ type: "api-request-blob", sessionId: this.session, message: { role, content } }); }
  costs(): this { return this.add({ type: "cost-state", sessionId: this.session }); }
  toString(): string { return this.lines.join("\n") + "\n"; }
}
export const use = (id: string, name: string, input: Rec): Block => ({ type: "tool_use", id, name, input });
export const res = (id: string, content: unknown = "x".repeat(60), error = false): Block => ({ type: "tool_result", tool_use_id: id, content, is_error: error });
export const text = (t: string): Block => ({ type: "text", text: t });
/** The harness's receipt for a call sent to the background, and its notice that one ended. */
export const receipt = (job: string) => `Command running in background with ID: ${job}\n${"x".repeat(120)}`;
export const notice = (job: string, call: string | null, status = "completed") =>
  `<task-notification>\n<task-id>${job}</task-id>\n${call ? `<tool-use-id>${call}</tool-use-id>\n` : ""}<output-file>C:\\work\\tasks\\out.output</output-file>\n<status>${status}</status>\n<summary>xxxx</summary>\n</task-notification>`;
export const PREFACE = "[SYSTEM NOTIFICATION - NOT USER INPUT]\n";
export const CB = "D:/work/dev/command-bridge/bin/command-bridge";
export const bash = (command: string, background = false): Rec => ({ command, ...(background ? { run_in_background: true } : {}) });
