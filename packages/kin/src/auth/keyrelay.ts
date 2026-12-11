// Kin's key relay: how an agent that isn't Kin reaches its model provider without ever holding the key.
//
// Some agents only take a provider as "a base URL and a key", in their config or environment (Hermes Agent's custom
// provider, OpenCode's provider options). Kin never puts a real key there. She gives the agent a lease instead:
//
//   base URL  http://127.0.0.1:<port>/<lease token>/<the provider's own path>   (this relay, on Kin's loopback)
//   key       "held-by-kin"                                                       (a placeholder, worthless anywhere)
//
// Each request that reaches the relay is checked and sent on by Kin: the lease must exist (a random 128-bit token in the
// path, one per agent run, dropped when the run ends), the method is GET or POST, the body is capped, every auth header
// the agent sent is dropped and the real key is added (in the same header it used, or the provider's usual one), and the
// request goes only to the host the key was saved for, over https (plain http only on this machine or a private
// network), with redirects refused. Cookies, proxy headers and anything else are not passed on. The key is read from
// the keyring on every request, so switching accounts takes effect on the agent's next call.
//
// What the agent can do with the lease: talk to that one provider, as that account, while its run lasts. That is what
// it needs to do its job; it can't read the key, take it elsewhere, or use it after the run. The journal records the
// agent, provider, host and status of each request, never the key or the token.
//
// A fenced agent reaches 127.0.0.1 directly when its fence leaves the network on; with Kin's checkpoint (no network in
// the fence), the checkpoint lets exactly this relay's host:port through as the agent's "model".
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { randomBytes } from "node:crypto";
import { Readable } from "node:stream";
import { checkEndpoint } from "./accounts.ts";

export const KEY_PLACEHOLDER = "held-by-kin";
export const MAX_RELAY_BODY = 32_000_000;
const AUTH_HEADERS = ["authorization", "x-api-key", "x-goog-api-key", "api-key"];
// Request headers the relay passes on (everything else, auth, cookies and proxy headers included, is dropped).
const PASS = ["content-type", "accept", "anthropic-version", "anthropic-beta", "openai-beta", "user-agent", "x-stainless-lang", "x-stainless-package-version",
  "x-stainless-os", "x-stainless-arch", "x-stainless-runtime", "x-stainless-runtime-version", "x-stainless-retry-count", "x-stainless-timeout", "http-referer", "x-title"];
// Answer headers passed back to the agent.
const BACK = ["content-type", "cache-control", "retry-after", "x-request-id", "request-id", "anthropic-ratelimit-requests-remaining", "x-ratelimit-remaining-requests", "x-ratelimit-reset-requests"];
/** The header a provider usually takes its key in, when the agent sent none. */
const defaultAuth = (provider: string) => provider === "anthropic" ? "x-api-key" : provider === "google" ? "x-goog-api-key" : "authorization";

/** Where the key comes from, asked on every request (so an account switch is a hot swap). host: the host it is bound to. */
export type KeySource = () => { key: string; host: string; account: string } | undefined;
export interface LeaseOptions { agent: string; provider: string; /** the provider's base URL as the agent should see it (its path is kept) */ base: string; key: KeySource }
export interface Lease { readonly base: string; readonly key: string; readonly hostPort: string; close(): void }
interface Held { agent: string; provider: string; origin: string; host: string; key: KeySource; calls: number }

export class KeyRelay {
  private server?: Server; private starting?: Promise<string>; private leases = new Map<string, Held>(); private f: typeof fetch;
  private journal: (kind: string, body: unknown) => void; address = "";
  constructor(o: { journal?: (kind: string, body: unknown) => void; fetch?: typeof fetch } = {}) { this.journal = o.journal ?? (() => {}); this.f = o.fetch ?? fetch; }
  /** Listen on 127.0.0.1 (a free port). Resolves to "127.0.0.1:<port>". Safe to call more than once. */
  start(): Promise<string> {
    return this.starting ??= new Promise((res, rej) => {
      const s = this.server = createServer((q, r) => { void this.handle(q, r); });
      s.on("connect", (_q, sock) => { this.journal("keys.refused", { why: "not a proxy" }); sock.end("HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n"); }); // CONNECT: not a way out
      s.once("error", rej); s.listen(0, "127.0.0.1", () => { const a = s.address() as any; this.address = `127.0.0.1:${a.port}`; res(this.address); });
    });
  }
  async stop() { this.leases.clear(); const s = this.server; this.server = undefined; this.starting = undefined; if (s) await new Promise<void>(r => s.close(() => r())); }
  get leaseCount() { return this.leases.size; }

  /** A lease for one agent run on one provider. The relay must be started. The returned base and placeholder key are
   *  all the agent is given. close() ends it. */
  lease(o: LeaseOptions): Lease {
    if (!this.address) throw new Error("start the key relay first");
    checkEndpoint(o.base); const u = new URL(o.base);
    const token = randomBytes(16).toString("hex");
    this.leases.set(token, { agent: o.agent, provider: o.provider, origin: u.origin, host: u.host.toLowerCase(), key: o.key, calls: 0 });
    this.journal("keys.lease", { agent: o.agent, provider: o.provider, host: u.host });
    const path = u.pathname.replace(/\/+$/, "");
    return { base: `http://${this.address}/${token}${path}`, key: KEY_PLACEHOLDER, hostPort: this.address,
      close: () => { if (this.leases.delete(token)) this.journal("keys.lease-end", { agent: o.agent, provider: o.provider }); } };
  }

  private async handle(q: IncomingMessage, r: ServerResponse) {
    const no = (status: number, why: string, held?: Held) => { this.journal("keys.refused", { agent: held?.agent, provider: held?.provider, why });
      if (!r.headersSent) r.writeHead(status, { "content-type": "application/json" }); r.end(JSON.stringify({ error: { message: `Kin's key relay: ${why}`, type: "elakyn_relay" } })); q.resume(); };
    const target = q.url ?? "";
    // proxy-form requests (http://host/..., CONNECT) are refused: this is a relay to one provider, not a way out
    if (q.method === "CONNECT" || !target.startsWith("/")) return no(403, "not a proxy");
    const m = /^\/([0-9a-f]{32})(\/[^?#]*)?(\?[^#]*)?$/.exec(target); const held = m ? this.leases.get(m[1]) : undefined;
    if (!m || !held) return no(403, "no such lease (the agent's run may have ended)");
    if (q.method !== "GET" && q.method !== "POST") return no(405, "only GET and POST", held);
    const path = m[2] ?? "/"; if (path.split("/").some(s => s === ".." || s === ".")) return no(400, "a path that climbs", held);
    const k = held.key(); if (!k) return no(401, "no key for this account", held);
    if (k.host.toLowerCase() !== held.host) return no(409, `the active account's key belongs to ${k.host}, not ${held.host}; restart the agent`, held);
    // the body, capped, read before anything leaves this machine
    let body: Buffer | undefined;
    if (q.method === "POST") { const parts: Buffer[] = []; let n = 0;
      for await (const c of q) { n += (c as Buffer).length; if (n > MAX_RELAY_BODY) return no(413, "request too large", held); parts.push(c as Buffer); } body = Buffer.concat(parts); }
    const headers: Record<string, string> = {};
    for (const h of PASS) { const v = q.headers[h]; if (typeof v === "string") headers[h] = v; }
    // the real key goes in the auth header the agent used (its placeholder, or its own key, is dropped), else the usual one
    const used = AUTH_HEADERS.filter(h => q.headers[h] !== undefined); for (const h of used.length ? used : [defaultAuth(held.provider)]) headers[h] = h === "authorization" ? `Bearer ${k.key}` : k.key;
    held.calls++;
    const ctl = new AbortController(); r.on("close", () => { if (!r.writableFinished) ctl.abort(); });
    let res: Response;
    try { res = await this.f(`${held.origin}${path}${m[3] ?? ""}`, { method: q.method, headers, body, redirect: "error", signal: ctl.signal }); }
    catch (e: any) { this.journal("keys.relay", { agent: held.agent, provider: held.provider, host: held.host, account: k.account, status: 0 }); return no(502, e?.name === "AbortError" ? "the agent hung up" : "couldn't reach the provider", held); }
    this.journal("keys.relay", { agent: held.agent, provider: held.provider, host: held.host, account: k.account, status: res.status, path: path.split("/").slice(0, 4).join("/") });
    const back: Record<string, string> = {}; for (const h of BACK) { const v = res.headers.get(h); if (v) back[h] = v; }
    r.writeHead(res.status, back);
    if (!res.body) return void r.end();
    // streamed straight through, so a model's answer arrives token by token
    Readable.fromWeb(res.body as any).on("error", () => r.destroy()).pipe(r);
  }
}

let shared: KeyRelay | undefined;
/** The one relay a Kin process runs (started on first use). */
export function keyRelay(journal?: (kind: string, body: unknown) => void): KeyRelay { return shared ??= new KeyRelay({ journal }); }
