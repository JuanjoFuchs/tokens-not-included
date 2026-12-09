// EVERY CATEGORY THROUGH A HOOK (spec 006 NFR2a, AC12): each one planted once in a file is refused by pre-commit, and
// once in a commit message by commit-msg, in a throwaway repo holding the public hooks; an image with EXIF or a text
// chunk, and a recorded session, likewise. One commit a case, so this is the slow tier's; tests/public-scan.test.ts reads
// every category in one Python start and drives each hook once.
import { beforeAll, describe, expect, it } from "vitest";
import { PLANT, PROSE, check, png, publicRepo, type Repo } from "../public-scan-repo";

let r: Repo;
beforeAll(() => { r = publicRepo(); }, 60_000);

describe("every category through the public hooks", () => {
  it.each(Object.entries(PLANT))("%s in a file is refused by pre-commit", (kind, value) => {
    const c = r.commit(`f-${kind}.md`, `one line\n${value}\n`);
    expect([c.status, c.err.includes(`f-${kind}.md:2: ${check(kind)}`), c.err.includes(value)]).toEqual([1, true, false]);
  }, 60_000);

  it.each(Object.entries({ ...PLANT, ...PROSE }))("%s in a commit message is refused by commit-msg", (kind, value) => {
    const c = r.commit(`m-${kind}.md`, "clean\n", `A change\n\n${value}\n`);
    expect([c.status, c.err.includes(`commit message line 3: ${check(kind)}`)]).toEqual([1, true]);
  }, 60_000);

  it.each([["EXIF", "eXIf"], ["a PNG text chunk", "tEXt"]])("an image with %s is refused; a clean one passes", (_, kind) => {
    expect(r.commit(`img-${kind}.png`, png(kind)).status).toBe(1);
    expect(r.commit(`img-clean-${kind}.png`, png("")).status).toBe(0);
  }, 60_000);

  it("a recorded transcript and a turn log are refused as fixtures", () => {
    expect(r.commit("t.jsonl", JSON.stringify({ ["session" + "Id"]: "x", type: "user" }) + "\n").err).toMatch(/t\.jsonl:0: fixture/);
    expect(r.commit("turns.jsonl", JSON.stringify({ lane: "a", text: "hi" }) + "\n").err).toMatch(/turns\.jsonl:0: fixture/);
  }, 60_000);

  it.each(Object.entries(PLANT))("%s in a file and in its message, committed with hooks off, is refused by the CI step", (kind, value) => {
    r.skip(`c-${kind}.md`, `one line\n${value}\n`, `A change\n\n${value}\n`);
    const c = r.ci("A change", "");
    r.drop();
    expect([c.status, c.err.includes(`c-${kind}.md:2: ${check(kind)}`), c.err.includes(`message line 3: ${check(kind)}`)]).toEqual([1, true, true]);
  }, 60_000);

  it.each(Object.entries({ ...PLANT, ...PROSE }))("%s in a pull request's body is refused by the CI step", (kind, value) => {
    const c = r.ci("A change", `What it does.\n${value}`);
    expect([c.status, c.err.includes(`pull request text line 3: ${check(kind)}`)]).toEqual([1, true]);
  }, 60_000);

  it("an image with metadata and a recorded transcript, committed with hooks off, are refused by the CI step", () => {
    r.skip("ci.png", png("eXIf"));
    const img = r.ci("A change", "");
    r.drop();
    r.skip("ci.jsonl", JSON.stringify({ ["session" + "Id"]: "x", type: "user" }) + "\n");
    const rec = r.ci("A change", "");
    r.drop();
    expect([/ci\.png:0: metadata/.test(img.err), /ci\.jsonl:0: fixture/.test(rec.err)]).toEqual([true, true]);
  }, 60_000);

  it("a clean file and message pass", () => {
    expect(r.commit("notes.md", "a plain note\n", "A plain change").status).toBe(0);
  }, 60_000);
});
