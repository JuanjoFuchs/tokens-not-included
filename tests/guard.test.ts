// WHO MAY ASK (src/server/guard.ts): a request is answered only when its Host is this server's own name, so a page that
// points its domain at 127.0.0.1 (DNS rebinding) can't read /world; one with another site's Origin is refused; and what
// /frames keeps is capped by count and by bytes, whoever sends it.
import { describe, expect, it } from "vitest";
import { allowedHosts, keptFrames, mayAsk } from "../src/server/guard";

describe("who may ask", () => {
  const hosts = allowedHosts(8790);
  it.each([
    [{ host: "127.0.0.1:8790" }, true],
    [{ host: "localhost:8790" }, true],
    [{ host: "LOCALHOST:8790" }, true],
    [{}, true],                                                    // (no Host: an HTTP/1.0 client, never a browser)
    [{ host: "rebind.example.com:8790" }, false],                  // (a rebinding page names its own domain)
    [{ host: "127.0.0.1:8791" }, false],
    [{ host: "127.0.0.1" }, false],                                // (a port is named unless it's 80)
    [{ host: "127.0.0.1:8790", origin: "http://127.0.0.1:8790" }, true],
    [{ host: "127.0.0.1:8790", origin: "http://localhost:8790" }, true],
    [{ host: "127.0.0.1:8790", origin: "https://some-site.example" }, false],
    [{ host: "127.0.0.1:8790", origin: "http://127.0.0.1:8765" }, false],
    [{ host: "127.0.0.1:8790", origin: "null" }, false],          // (a sandboxed frame or a file: page)
    [{ host: "127.0.0.1:8790", origin: "not a url" }, false],
  ] as const)("%o: %s", (headers, yes) => expect(mayAsk(headers, hosts)).toBe(yes));

  it("port 80 answers without the port too; TNI_ALLOW_HOSTS adds a front's name, any case, blanks ignored", () => {
    expect(mayAsk({ host: "localhost" }, allowedHosts(80))).toBe(true);
    const more = allowedHosts(8790, ["My-Box.tail.example", " ", ""]);
    expect(mayAsk({ host: "my-box.tail.example" }, more)).toBe(true);
    expect(mayAsk({ host: "127.0.0.1:8790", origin: "https://my-box.tail.example" }, more)).toBe(true);
    expect(more.size).toBe(3);
  });
});

describe("what /frames keeps", () => {
  const f = (t: number, bytes = 0) => ({ t, jpeg: bytes ? "x".repeat(bytes) : undefined });
  it("drops the ones older than the window", () => {
    expect(keptFrames([f(100), f(50), f(10)], 120, 60, 10, 1e9).map((x) => x.t)).toEqual([100]);
  });
  it("keeps the newest that fit the count, oldest first", () => {
    expect(keptFrames([f(5), f(1), f(3), f(4), f(2)], 10, 60, 3, 1e9).map((x) => x.t)).toEqual([3, 4, 5]);
  });
  it("keeps the newest that fit the bytes of image; a frame with none costs nothing", () => {
    expect(keptFrames([f(1, 40), f(2, 40), f(3), f(4, 40)], 10, 60, 10, 100).map((x) => x.t)).toEqual([2, 3, 4]);
  });
});
