#!/usr/bin/env python3
"""Elakyn organ host for Hermes Agent's tools.

Hermes Agent (MIT, Nous Research) keeps every tool in one registry. This host imports only the tool
modules Kin keeps, never Hermes's agent loop, memory, skills, cron, delegation, browser, messaging or
MCP, and serves those tools as plain functions over newline-delimited JSON-RPC 2.0 on stdio.

It does no thinking and makes no decisions. Kin runs it inside her fence (bubblewrap or Seatbelt) and
passes every call through her Gate *before* it gets here, so this file never asks anyone anything.

Methods: initialize, tools/list, tools/call {name, arguments}, health, shutdown.

Written fresh for Elakyn; it calls Hermes's public registry API and copies no Hermes code.
"""
from __future__ import annotations

import json
import os
import sys
import time
import traceback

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


def _rpc_stream():
    """Keep the real stdout for JSON-RPC and send every other write to fd 1 (Hermes logging, a stray print,
    a child process) to stderr, so nothing can corrupt the wire."""
    out = os.fdopen(os.dup(1), "w", buffering=1, encoding="utf-8")
    os.dup2(2, 1)
    sys.stdout = sys.stderr
    return out


class Host:
    def __init__(self, wanted: list[str]):
        self.wanted = [t for t in wanted if t in KEEP]
        self.registry = None
        self.version = "?"
        self.import_errors: dict[str, str] = {}
        self.started = time.time()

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

    def call(self, name: str, args: dict) -> dict:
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
            return self.call(str(params.get("name", "")), params.get("arguments") or {})
        if method == "health":
            defs = self.definitions()
            return {"ok": bool(defs), "version": self.version, "tools": [d["name"] for d in defs], "missing": self.missing(), "uptime": round(time.time() - self.started, 1)}
        if method == "shutdown":
            return {"ok": True}
        raise LookupError(f"unknown method {method}")


def main() -> int:
    out = _rpc_stream()
    wanted = [t for t in os.environ.get("ELAKYN_ORGAN_TOOLS", ",".join(KEEP)).split(",") if t]
    src = os.environ.get("ELAKYN_HERMES_SRC")
    if src and src not in sys.path:
        sys.path.insert(0, src)
    host = Host(wanted)
    host.load()

    def send(obj):
        out.write(json.dumps(obj, ensure_ascii=False) + "\n")
        out.flush()

    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            m = json.loads(line)
        except ValueError:
            send({"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": "parse error"}})
            continue
        mid = m.get("id")
        try:
            result = host.handle(m)
            if mid is not None:
                send({"jsonrpc": "2.0", "id": mid, "result": result})
        except LookupError as e:
            send({"jsonrpc": "2.0", "id": mid, "error": {"code": -32601, "message": str(e)}})
        except Exception as e:
            traceback.print_exc(file=sys.stderr)
            send({"jsonrpc": "2.0", "id": mid, "error": {"code": -32000, "message": f"{type(e).__name__}: {e}"[:500]}})
        if m.get("method") == "shutdown":
            break
    return 0


if __name__ == "__main__":
    sys.exit(main())
