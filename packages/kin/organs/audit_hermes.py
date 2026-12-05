#!/usr/bin/env python3
"""Audit probe for docs/research/organ-audit-hermes.md (not used by Kin at runtime).

Imports every Hermes Agent tool module, then calls each of the ~60 registered tools once through
registry.dispatch() with Hermes's agent loop off and harmless arguments (a list, a read, a no-op).
Run it only inside a fence with no network and a scratch HOME, e.g.:

  bwrap --ro-bind / / --dev /dev --proc /proc --tmpfs /tmp --tmpfs "$HOME" --unshare-net --unshare-pid \
        --bind "$SCRATCH" "$SCRATCH" --chdir "$SCRATCH" -- "$HERMES_PY" -B audit_hermes.py [tool ...]

Prints one JSON line per tool: name, toolset, whether its check_fn passes, outcome and a short result.
"""
import json
import os
import re
import sys
import threading
import time

SECRETISH = re.compile(r"(sk-[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9]{20,}|Bearer\s+\S{16,})")
W = os.getcwd()
SAMPLE = {
    "read_file": {"path": f"{W}/probe.txt"}, "write_file": {"path": f"{W}/probe.txt", "content": "probe\n"},
    "patch": {"path": f"{W}/probe.txt", "old_string": "probe", "new_string": "probed"},
    "search_files": {"pattern": "probe", "path": W}, "terminal": {"command": "echo probe"},
    "process_manage": {"action": "list"}, "close_terminal": {"process_id": "none"}, "read_terminal": {},
    "todo_list": {"todos": [{"id": "1", "content": "probe", "status": "pending"}]},
    "clarify": {"questions": [{"question": "probe?"}]}, "memory": {"target": "memory", "operations": []},
    "session_search": {"query": "probe", "limit": 1}, "skills_list": {}, "skill_view": {"name": "probe"},
    "skill_manage": {"operations": []}, "cronjob_manage": {"action": "list"}, "delegate_task": {"action": "list"},
    "execute_code": {"code": "print(1)"}, "web_search": {"query": "probe", "limit": 1},
    "web_extract": {"urls": ["https://example.com"]}, "vision_analyze": {"image_url": f"{W}/none.png", "question": "?"},
    "video_analyze": {"video_url": f"{W}/none.mp4", "question": "?"}, "image_generate": {"prompt": "probe"},
    "video_generate": {"prompt": "probe"}, "text_to_speech": {"text": "probe", "output_path": f"{W}/probe.mp3"},
    "browser_exec": {"code": "print(1)", "timeout_s": 5}, "browser_cdp": {"method": "Browser.getVersion"},
    "browser_dialog": {"action": "dismiss"}, "browser_vault": {"action": "list"}, "computer_use": {"action": "list_apps"},
    "discord": {"action": "search_members", "guild_id": "0", "query": "x"}, "discord_admin": {"action": "list_guilds"},
    "manage_catalog": {"action": "search", "kind": "skill", "query": "probe"}, "manage_connections": {"action": "status"},
    "desktop_preview": {"action": "read"}, "drive_preview": {"action": "elements"}, "annotate_preview": {"action": "clear"},
    "focus_pane": {"pane": "chat"}, "gui_tour": {"action": "targets"}, "show_tip": {"text": "x", "selector": "body"},
    "set_theme": {"mode": "dark"}, "setup_beat": {"beat": "done", "skip": True}, "desktop_project": {"action": "list"},
    "react_to_message": {"emoji": "👍"}, "read_window_below": {},
    "kanban_list": {"limit": 1}, "kanban_show": {}, "kanban_attachments": {}, "kanban_heartbeat": {},
    "kanban_create": {"title": "probe", "assignee": "probe"}, "kanban_comment": {"task_id": "none", "body": "x"},
    "kanban_block": {"reason": "probe"}, "kanban_unblock": {"task_id": "none"}, "kanban_complete": {"summary": "x"},
    "kanban_schedule": {"reason": "x"}, "kanban_link": {"parent_id": "a", "child_id": "b"},
    "kanban_request_review": {"summary": "x"}, "kanban_request_changes": {"reason": "x"},
    "kanban_attach": {"filename": "a.txt", "content_base64": "eA=="}, "kanban_attach_url": {"url": "https://example.com/a"},
}
ORDER = ["write_file", "read_file", "patch", "search_files"]  # a read before the patch, as Hermes's stale-write guard wants


def run(fn, timeout):
    box = {}

    def go():
        try:
            box["r"] = fn()
        except BaseException as e:  # noqa: BLE001 - the probe reports everything
            box["e"] = f"{type(e).__name__}: {e}"
    t = threading.Thread(target=go, daemon=True)
    t.start()
    t.join(timeout)
    return ("hung", None) if t.is_alive() else (("raised", box["e"]) if "e" in box else ("returned", box["r"]))


def main():
    sys.stdout.reconfigure(line_buffering=True)
    from tools.registry import registry, discover_builtin_tools
    discover_builtin_tools()
    entries = {e.name: e for e in registry.get_all_entries()}
    want = sys.argv[1:] or sorted(entries, key=lambda n: (n not in ORDER, ORDER.index(n) if n in ORDER else 0, n))
    print(json.dumps({"total_registered": len(entries)}))
    for name in want:
        e = entries.get(name)
        if not e:
            print(json.dumps({"name": name, "outcome": "not registered"}))
            continue
        ok_check = None
        if e.check_fn:
            how, val = run(e.check_fn, 15)
            ok_check = bool(val) if how == "returned" else how
        t0 = time.time()
        how, val = run(lambda: registry.dispatch(name, SAMPLE.get(name, {}), task_id="elakyn-audit"), 25)
        text = val if isinstance(val, str) else json.dumps(val)[:2000] if val is not None else ""
        try:
            j = json.loads(text)
            err = isinstance(j, dict) and bool(j.get("error")) and not j.get("success")
        except (ValueError, TypeError):
            err = False
        print(json.dumps({"name": name, "toolset": e.toolset, "check_fn": ok_check, "requires_env": bool(e.requires_env),
                          "outcome": how if how != "returned" else ("error" if err else "ok"),
                          "secs": round(time.time() - t0, 2), "result": SECRETISH.sub("[secret]", str(text))[:240]}))
    sys.stdout.flush()
    os._exit(0)  # don't wait on threads a hung tool left behind


if __name__ == "__main__":
    main()
