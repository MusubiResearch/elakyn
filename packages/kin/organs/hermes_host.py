#!/usr/bin/env python3
"""Elakyn organ host for Hermes Agent's tools.

Hermes Agent (MIT, Nous Research) keeps every tool in one registry. This host imports only the tool
modules Kin keeps, never Hermes's agent loop, memory, skills, cron, delegation, browser, messaging or
MCP, and serves those tools as plain functions over newline-delimited JSON-RPC 2.0 on stdio.

It does no thinking and makes no decisions. Kin runs it inside her fence (bubblewrap or Seatbelt) and
passes every call through her Gate *before* it gets here, so this file never asks anyone anything.

Methods: initialize, tools/list, tools/call {name, arguments, relay?}, health, shutdown.
It may ask Kin one thing back: relay/fetch, for a web tool's request to its provider (see Relay).

Written fresh for Elakyn; it calls Hermes's public registry API and copies no Hermes code.
"""
from __future__ import annotations

import json
import os
import queue
import sys
import threading
import time
import traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PROTOCOL = 1

# The only tools this host will ever serve, and the Hermes module each one lives in. Everything else in
# Hermes's registry (about 50 tools) is never imported here. See docs/research/organ-audit-hermes.md.
KEEP: dict[str, str] = {
    "read_file": "tools.file_tools",
    "write_file": "tools.file_tools",
    "patch": "tools.file_tools",
    "search_files": "tools.file_tools",
    "terminal": "tools.terminal_tool",
    "web_search": "tools.web_tools",
    "web_extract": "tools.web_tools",
    "vision_analyze": "tools.vision_tools",
}
# Arguments Kin never lets through, per tool: they would start work that outlives the call or that Kin
# can't see (background processes, a pty Kin doesn't drive, Hermes's own notification plumbing).
STRIP: dict[str, tuple[str, ...]] = {
    "terminal": ("background", "pty", "notify", "heartbeat", "persist_on_release"),
}
TASK_ID = "elakyn-organ"

# Web tools reach their provider only through Kin. The host never has a key and the fence has no network: Kin picks the
# provider (ELAKYN_WEB_PROVIDER), the host points Hermes at a relay on its own loopback, and each request the relay
# gets goes to Kin over this same stdio wire ("relay/fetch"). Kin checks it, adds the key on her side, makes the real
# request and hands back the answer. The relay only answers during a web call Kin opened (its one-time path prefix).
# The key variable Hermes sees is a placeholder so it takes its keyed path; it is not a secret and the relay drops it.
WEB_ENV = {
    "tavily": {"url": "TAVILY_BASE_URL", "key": "TAVILY_API_KEY"},
    "searxng": {"url": "SEARXNG_URL"},
}
KEY_PLACEHOLDER = "held-by-kin"
MAX_RELAY_BODY = 1_000_000


def _rpc_stream():
    """Keep the real stdout for JSON-RPC and send every other write to fd 1 (Hermes logging, a stray print,
    a child process) to stderr, so nothing can corrupt the wire."""
    out = os.fdopen(os.dup(1), "w", buffering=1, encoding="utf-8")
    os.dup2(2, 1)
    sys.stdout = sys.stderr
    return out


class Wire:
    """JSON-RPC both ways on one pipe: Kin's requests in, our answers out, and our own requests to Kin (relay)."""

    def __init__(self, out):
        self.out = out
        self.lock = threading.Lock()
        self.inbox: "queue.Queue[dict | None]" = queue.Queue()
        self.waiting: dict[str, tuple[threading.Event, list]] = {}
        self.seq = 0

    def send(self, obj) -> None:
        with self.lock:
            self.out.write(json.dumps(obj, ensure_ascii=False) + "\n")
            self.out.flush()

    def reader(self) -> None:
        for line in sys.stdin:
            line = line.strip()
            if not line:
                continue
            try:
                m = json.loads(line)
            except ValueError:
                self.send({"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": "parse error"}})
                continue
            if "method" not in m and str(m.get("id", "")).startswith("h"):  # Kin answering one of our requests
                slot = self.waiting.pop(str(m["id"]), None)
                if slot:
                    slot[1].append(m)
                    slot[0].set()
                continue
            self.inbox.put(m)
        self.inbox.put(None)
        for ev, _ in list(self.waiting.values()):
            ev.set()

    def ask_kin(self, method: str, params: dict, timeout: float = 120.0) -> dict:
        with self.lock:
            self.seq += 1
            mid = f"h{self.seq}"
        ev, box = threading.Event(), []
        self.waiting[mid] = (ev, box)
        self.send({"jsonrpc": "2.0", "id": mid, "method": method, "params": params})
        if not ev.wait(timeout) or not box:
            self.waiting.pop(mid, None)
            raise TimeoutError("Kin didn't answer the relay")
        m = box[0]
        if "error" in m:
            raise RuntimeError(str(m["error"].get("message", "relay refused")))
        return m.get("result") or {}


class Relay:
    """A loopback HTTP endpoint inside the fence. It forwards to Kin and holds no key."""

    def __init__(self, wire: Wire, provider: str):
        self.wire, self.provider, self.nonce = wire, provider, None
        relay = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *a):  # never on stdout, and nothing worth logging
                pass

            def _go(self):
                # proxy-form requests (http://host/..., CONNECT) are refused: this is not a way out of the fence
                if self.command == "CONNECT" or not self.path.startswith("/"):
                    return self._reply(403, "text/plain", b"not a proxy")
                nonce = relay.nonce
                parts = self.path.split("/", 2)
                if not nonce or len(parts) < 2 or parts[1] != nonce:
                    return self._reply(403, "text/plain", b"no web call in flight")
                rest = "/" + (parts[2] if len(parts) > 2 else "")
                path, _, query = rest.partition("?")
                n = int(self.headers.get("Content-Length") or 0)
                if n > MAX_RELAY_BODY:
                    return self._reply(413, "text/plain", b"too large")
                body = self.rfile.read(n).decode("utf-8", "replace") if n else ""
                try:
                    r = relay.wire.ask_kin("relay/fetch", {"nonce": nonce, "provider": relay.provider, "method": self.command,
                                                           "path": path, "query": query, "body": body,
                                                           "content_type": self.headers.get("Content-Type", "")})
                except Exception as e:
                    return self._reply(502, "text/plain", str(e).encode()[:300])
                self._reply(int(r.get("status", 502)), str(r.get("content_type") or "application/json"), str(r.get("body", "")).encode())

            def _reply(self, status: int, ctype: str, data: bytes):
                self.send_response(status)
                self.send_header("Content-Type", ctype)
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            do_GET = do_POST = do_CONNECT = _go

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.port = self.server.server_address[1]
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        env = WEB_ENV[provider]
        self._url_var = env["url"]
        self.point(None)
        if env.get("key"):
            os.environ[env["key"]] = KEY_PLACEHOLDER
        # Hermes's own URL guard resolves names before a fetch; in a fence with no network every name fails, so it is
        # told a proxy is set (this relay, which refuses proxy requests). Kin checks every URL on her side instead.
        os.environ["HTTPS_PROXY"] = f"http://127.0.0.1:{self.port}"
        os.environ["NO_PROXY"] = "127.0.0.1,localhost"

    def point(self, nonce):
        self.nonce = nonce
        os.environ[self._url_var] = f"http://127.0.0.1:{self.port}/{nonce or 'closed'}"


class Host:
    def __init__(self, wanted: list[str]):
        self.wanted = [t for t in wanted if t in KEEP]
        self.registry = None
        self.version = "?"
        self.import_errors: dict[str, str] = {}
        self.started = time.time()
        self.relay = None

    def load(self) -> None:
        import importlib

        for mod in sorted({KEEP[t] for t in self.wanted}):
            try:
                importlib.import_module(mod)
            except Exception as e:  # one broken module must not take the others down
                self.import_errors[mod] = f"{type(e).__name__}: {e}"[:300]
        try:
            from tools.registry import registry

            self.registry = registry
        except Exception as e:
            self.import_errors["tools.registry"] = f"{type(e).__name__}: {e}"[:300]
        try:
            from importlib.metadata import version

            self.version = version("hermes-agent")
        except Exception:
            pass

    def definitions(self) -> list[dict]:
        if not self.registry:
            return []
        names = {t for t in self.wanted if self.registry.get_entry(t)}
        out = []
        for d in self.registry.get_definitions(names, quiet=True):  # check_fn filters what can't run here
            fn = d.get("function", d)
            params = json.loads(json.dumps(fn.get("parameters", {})))
            for k in STRIP.get(fn["name"], ()):
                params.get("properties", {}).pop(k, None)
                if k in params.get("required", []):
                    params["required"].remove(k)
            out.append({"name": fn["name"], "description": fn.get("description", ""), "parameters": params})
        return out

    def missing(self) -> dict[str, str]:
        have = {d["name"] for d in self.definitions()}
        why = {}
        for t in self.wanted:
            if t in have:
                continue
            mod = KEEP[t]
            why[t] = self.import_errors.get(mod) or ("not in this Hermes" if not (self.registry and self.registry.get_entry(t)) else "its requirements aren't met here (a key or a program)")
        return why

    def call(self, name: str, args: dict, relay_nonce=None) -> dict:
        if relay_nonce is not None and self.relay is None:
            return {"isError": True, "content": "web tools aren't set up"}
        if self.relay is not None:
            self.relay.point(relay_nonce if name in ("web_search", "web_extract") else None)
        try:
            return self._call(name, args)
        finally:
            if self.relay is not None:
                self.relay.point(None)

    def _call(self, name: str, args: dict) -> dict:
        if name not in {d["name"] for d in self.definitions()}:
            return {"isError": True, "content": f"no tool named {name} here"}
        if not isinstance(args, dict):
            return {"isError": True, "content": "arguments must be an object"}
        args = {k: v for k, v in args.items() if k not in STRIP.get(name, ())}
        result = self.registry.dispatch(name, args, task_id=TASK_ID)
        if isinstance(result, dict):  # multimodal envelope: pass the text parts, name the rest
            parts = []
            for p in result.get("content", []):
                parts.append(p.get("text", "") if p.get("type") == "text" else f"[{p.get('type', 'part')}]")
            text = "\n".join(parts)
        else:
            text = str(result)
        is_error = False
        try:
            j = json.loads(text)
            is_error = isinstance(j, dict) and bool(j.get("error")) and not j.get("success")
        except ValueError:
            pass
        return {"isError": is_error, "content": text}

    def handle(self, m: dict):
        method, params = m.get("method"), m.get("params") or {}
        if method == "initialize":
            return {"protocol": PROTOCOL, "organ": "hermes", "version": self.version, "tools": self.definitions(), "missing": self.missing()}
        if method == "tools/list":
            return {"tools": self.definitions()}
        if method == "tools/call":
            return self.call(str(params.get("name", "")), params.get("arguments") or {}, params.get("relay"))
        if method == "health":
            defs = self.definitions()
            return {"ok": bool(defs), "version": self.version, "tools": [d["name"] for d in defs], "missing": self.missing(), "uptime": round(time.time() - self.started, 1),
                    "web": self.relay.provider if self.relay else None}
        if method == "shutdown":
            return {"ok": True}
        raise LookupError(f"unknown method {method}")


def main() -> int:
    out = _rpc_stream()
    wanted = [t for t in os.environ.get("ELAKYN_ORGAN_TOOLS", ",".join(KEEP)).split(",") if t]
    src = os.environ.get("ELAKYN_HERMES_SRC")
    if src and src not in sys.path:
        sys.path.insert(0, src)
    deps = os.environ.get("ELAKYN_HERMES_SITE")
    if deps and os.path.isdir(deps):
        # Hermes 1.0 keeps its packages outside the checkout, in the environment its installer recorded (Kin finds it
        # in <Hermes home>/installs/<key>/facts.json). Added directly: Hermes's own bootstrap would take a lock there,
        # and the fence keeps that folder read-only.
        import site
        site.addsitedir(deps)
    wire = Wire(out)
    host = Host(wanted)
    web = os.environ.get("ELAKYN_WEB_PROVIDER", "")
    if web in WEB_ENV and any(t in wanted for t in ("web_search", "web_extract")):
        host.relay = Relay(wire, web)  # before the tools load, so Hermes sees the relay as its provider
    host.load()
    threading.Thread(target=wire.reader, daemon=True).start()

    while True:
        m = wire.inbox.get()
        if m is None:
            break
        mid = m.get("id")
        try:
            result = host.handle(m)
            if mid is not None:
                wire.send({"jsonrpc": "2.0", "id": mid, "result": result})
        except LookupError as e:
            wire.send({"jsonrpc": "2.0", "id": mid, "error": {"code": -32601, "message": str(e)}})
        except Exception as e:
            traceback.print_exc(file=sys.stderr)
            wire.send({"jsonrpc": "2.0", "id": mid, "error": {"code": -32000, "message": f"{type(e).__name__}: {e}"[:500]}})
        if m.get("method") == "shutdown":
            break
    return 0


if __name__ == "__main__":
    sys.exit(main())
