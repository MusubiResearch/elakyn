#!/usr/bin/env python3
"""Record the real Elakyn TUI: the folder-trust card, one tool-using turn, an expanded tool row with its provenance, and
then /status with its "Built on" section. Recorded with asciinema, driven by keystrokes through a pty.

What is real: the Elakyn terminal app (bun src/main.ts), Kin's loop, her Gate and its approval cards, her tools (the
Hermes organ's real file and terminal tools) inside bubblewrap, the provenance line on the expanded row (read from the
journal), and /status, whose rows and "Built on" values come from live checks. What is
not: the model. It is a scripted MOCK server (packages/kin/demo/mock-model-server.ts) and says so on screen
("[mock model]", model "MOCK-scripted-model").

The recording ends on the /status card: the app is left open and the recording stops there, and everything after the
last frame (the terminal being handed back) is cut, so the GIF and MP4 end on that card instead of a blank screen
(render the GIF with agg --no-loop so it doesn't jump back to the title card).

Usage: python3 packages/tui/demo/record-tui.py <out.cast>
Then: agg --no-loop --last-frame-duration 8 --idle-time-limit 2.5 out.cast out.gif
      ffmpeg -i out.gif -movflags +faststart -pix_fmt yuv420p -vf "scale=trunc(iw/2)*2:trunc(ih/2)*2,tpad=stop_mode=clone:stop_duration=6" out.mp4
Needs: bun, node 22, python3 -m asciinema, pyte (pip install pyte; it reads the screen to know when to press keys),
bwrap, and Hermes (ELAKYN_HERMES_PYTHON).
"""
import pyte
import fcntl, os, pty, select, shutil, struct, subprocess, sys, tempfile, termios, time

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
OUT = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else "elakyn-tui.cast")
COLS, ROWS = 120, 46  # tall enough for the whole /status card, "Built on" included

home = tempfile.mkdtemp(prefix=".elakyn-demo-", dir=os.path.expanduser("~"))  # a fresh Kin home, under $HOME (the fence has its own /tmp)
proj = os.path.join(home, "weave-demo"); os.makedirs(os.path.join(proj, "notes"))
open(os.path.join(proj, "README.md"), "w").write("# weave-demo\nA scratch project for the Elakyn demo.\n")
port_file = os.path.join(home, "port")
mock = subprocess.Popen(["node", "--experimental-strip-types", os.path.join(REPO, "packages/kin/demo/mock-model-server.ts"), port_file],
                        cwd=os.path.join(REPO, "packages/kin"), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
for _ in range(100):
    if os.path.exists(port_file) and open(port_file).read().strip(): break
    time.sleep(0.1)
port = open(port_file).read().strip()

env = {k: v for k, v in os.environ.items() if not k.lower().endswith("_proxy")}
env.setdefault("PYTHONUSERBASE", os.path.expanduser("~/.local"))  # asciinema may be a user install; HOME changes below
env.update({"HOME": home, "ELAKYN_HOME": os.path.join(home, ".elakyn"), "ELAKYN_KEYRING": "file", "TERM": "xterm-256color", "COLORTERM": "truecolor",
            "ELAKYN_BASE_URL": f"http://127.0.0.1:{port}/v1", "ELAKYN_MODEL": "MOCK-scripted-model", "ELAKYN_SANDBOX": "workspace",
            "ELAKYN_MOTION": "on", "NO_PROXY": "127.0.0.1,localhost"})
banner = ("printf '\\n  \\033[1mElakyn TUI demo\\033[0m\\n\\n  The model in this recording is a scripted MOCK server, not an AI.\\n"
          "  Everything else is real: the Elakyn app, Kin, her Gate, and her tools inside a bubblewrap fence.\\n\\n'; sleep 4; ")
cmd = f"{banner}cd {proj} && exec bun {os.path.join(REPO, 'packages/tui/src/main.ts')}"

pid, fd = pty.fork()
if pid == 0:
    os.chdir(proj)
    os.execvpe(sys.executable, [sys.executable, "-m", "asciinema", "rec", "--overwrite", "-q", "--cols", str(COLS), "--rows", str(ROWS),
                                "-i", "2.5", "-t", "Elakyn: folder trust, Kin's tools through one Gate, provenance, then /status (mock model)", "-c", f"bash -c \"{cmd}\"", OUT], env)
fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", ROWS, COLS, 0, 0))

vt = pyte.Screen(COLS, ROWS); vstream = pyte.ByteStream(vt)
def pump(t):
    end = time.time() + t
    while time.time() < end:
        r, _, _ = select.select([fd], [], [], 0.05)
        if r:
            try: data = os.read(fd, 65536)
            except OSError: return
            vstream.feed(data)
def text(): return "\n".join(vt.display)
def wait_for(what, t=60):
    end = time.time() + t
    while time.time() < end:
        pump(0.2)
        if what in text(): return True
    print(f"timed out waiting for {what!r}. Screen:\n{text()}", file=sys.stderr); return False
def typ(s, gap=0.06):
    for ch in s: os.write(fd, ch.encode()); pump(gap)

ok = True
pump(9)                                   # banner, then the launch screen
typ("Write a short sprint plan into notes/plan.md, then show it to me.")
pump(1.2); os.write(fd, b"\r")
ok &= wait_for("Trust this folder?", 40)  # the Gate asks once before her tools start in this folder
pump(4.5); os.write(fd, b"o")             # allow once: this launch only
ok &= wait_for("reach http", 60)          # the model's own host (the mock on 127.0.0.1)
pump(2.5); os.write(fd, b"a")             # always: it's this machine
ok &= wait_for("cat notes/plan.md", 60)   # Hermes wrote the file without asking (inside the project); now the command asks
pump(3.5); os.write(fd, b"o")             # allow once
ok &= wait_for("Done.", 60)
pump(3)
os.write(fd, b"\x0f")                     # ctrl+o: expand the tool rows; each shows which part ran it
ok &= wait_for("via Hermes Agent", 15)
pump(5)
os.write(fd, b"\x0f"); pump(1)            # fold them again
typ("/status"); pump(0.8); os.write(fd, b"\r")   # what's working, and what Kin is built on, from live checks
ok &= wait_for("Built on", 30)
ok &= wait_for("ELAKYN", 10)
pump(8)                                   # hold on the card: this is the last frame
# stop the recording with the app still on screen: kill everything under asciinema (the app, its tools), so the app never
# gets to clear the screen, and asciinema closes the file on its own
def descendants(root):
    kids = {}
    for d in os.listdir("/proc"):
        if not d.isdigit(): continue
        try: ppid = int(open(f"/proc/{d}/stat").read().rsplit(")", 1)[1].split()[1])
        except Exception: continue
        kids.setdefault(ppid, []).append(int(d))
    out, todo = [], [root]
    while todo:
        for c in kids.get(todo.pop(), []): out.append(c); todo.append(c)
    return out
for p in reversed(descendants(pid)):
    try: os.kill(p, 9)
    except Exception: pass
for _ in range(100):
    pump(0.05)
    if os.waitpid(pid, os.WNOHANG)[0]: break
else:
    os.kill(pid, 9); os.waitpid(pid, 0)
mock.terminate()
# cut whatever came after the card (the app leaving the alternate screen as the pty closed), so playback ends on it
import json
lines = open(OUT).read().splitlines(); head, events = lines[0], [json.loads(l) for l in lines[1:] if l.strip()]
cut = next((i for i, e in enumerate(events) if e[1] == "o" and ("\x1b[?1049l" in e[2] or "Journal" in e[2])), len(events))
events = events[:cut]
if events: events.append([events[-1][0] + 4.0, "o", ""])  # an empty event that holds the last frame for 4 s
open(OUT, "w").write("\n".join([head] + [json.dumps(e) for e in events]) + "\n")
print("events kept:", len(events), "| cut at", cut)
plan = os.path.join(proj, "notes", "plan.md")
print("plan written:", os.path.exists(plan), "|", open(plan).read().splitlines()[0] if os.path.exists(plan) else "")
shutil.rmtree(home, ignore_errors=True)
sys.exit(0 if ok else 1)
