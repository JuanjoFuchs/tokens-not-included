// The fast tier is pure logic, and this holds it to that: a convention erodes, a refused connection doesn't.
import net from "node:net";

const refuse = (what: string): never => {
  throw new Error(`a fast test opened ${what}; pass the data in, or move it to scripts/e2e.py`);
};

const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (this: net.Socket, ...args: unknown[]) {
  // net.connect() hands this its arguments already normalized, as one array
  const to = (Array.isArray(args[0]) ? args[0][0] : args[0]) as { port?: number; path?: string } | number | string;
  const tcp = typeof to === "number" || (typeof to === "object" && to?.port !== undefined);
  if (tcp) refuse("a network connection");
  return (connect as (...a: unknown[]) => net.Socket).apply(this, args);
} as typeof net.Socket.prototype.connect;

globalThis.fetch = (async (url: unknown) => refuse(`a request to ${String(url)}`)) as typeof fetch;
