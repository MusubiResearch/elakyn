// Hermes 1.0's installer ships `hermes` as a /bin/sh launcher, not a Python script: Kin must still find its Python, the
// checkout and the packages folder (found live on Dec 11, 2026: the organ ran "/bin/sh -I -B host.py" and died).
import assert from "node:assert";
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findHermes } from "../src/organs/hermes.ts";

const root = realpathSync(mkdtempSync(join(tmpdir(), "elakyn-hermes-launcher-")));
try {
  const home = join(root, ".hermes"), src = join(home, "hermes-agent"), py = join(home, "tools", "python-3.14", "bin", "python3");
  const venv = join(home, "installs", createHash("sha256").update(src).digest("hex").slice(0, 16), "environments", "e1", "venv");
  const site = join(venv, "lib", "python3.14", "site-packages"), bin = join(root, "bin"), proj = join(root, "proj");
  for (const d of [join(src, ".hermes", "bin"), join(home, "tools", "python-3.14", "bin"), site, bin, proj]) mkdirSync(d, { recursive: true });
  const exe = (p: string, s: string) => { writeFileSync(p, s); chmodSync(p, 0o755); };
  exe(py, "#!/bin/sh\n");
  // the launcher on PATH, then the one in the checkout (its shell quoting as the installer writes it)
  exe(join(bin, "hermes"), `#!/bin/sh\nexec ${join(src, ".hermes", "bin", "hermes")} "$@"\n`);
  exe(join(src, ".hermes", "bin", "hermes"), `#!/bin/sh\nexec ${py} -I -c 'import os, re, sys\nsys.path.insert(0, '"'"'${src}'"'"')\nfrom hermes_cli.main import main\n' "$@"\n`);
  writeFileSync(join(venv, "..", "..", "..", "facts.json"), JSON.stringify({ packages: { venv: { environment: venv } }, schema: 1 }));
  const env = { PATH: bin };
  let f = findHermes(proj, env);
  assert.deepEqual(f, { python: py, src, site, readable: [venv], state: join(home, "installs", createHash("sha256").update(src).digest("hex").slice(0, 16)) },
    "a 1.0 launcher: its Python, checkout, packages and the install folder its locks live in");

  // no facts.json yet (a half-done install): still the Python and checkout, no packages folder
  rmSync(join(venv, "..", "..", "..", "facts.json"));
  f = findHermes(proj, env); assert.equal(f.python, py); assert.equal(f.src, src); assert.equal(f.site, undefined); assert.deepEqual(f.readable, []); assert.equal(f.state, undefined);

  // a 0.x install: a Python script; ELAKYN_HERMES_SRC still wins for the checkout
  exe(join(bin, "hermes"), `#!${py}\nimport hermes_cli\n`);
  assert.deepEqual(findHermes(proj, env), { python: py, src: undefined, readable: [] });
  assert.equal(findHermes(proj, { ...env, ELAKYN_HERMES_SRC: src }).src, src);
  exe(join(bin, "hermes"), `#!/usr/bin/env ${py}\n`); assert.equal(findHermes(proj, env).python, py, "#!/usr/bin/env python");

  // a launcher that hops into the project is refused (the project could swap it)
  exe(join(proj, "hermes-inner"), "#!/bin/sh\n"); exe(join(bin, "hermes"), `#!/bin/sh\nexec ${join(proj, "hermes-inner")} "$@"\n`);
  assert.throws(() => findHermes(proj, env), /inside this project/);
  // a shell launcher with nothing to follow
  exe(join(bin, "hermes"), "#!/bin/sh\necho hi\n"); assert.throws(() => findHermes(proj, env), /can't tell which Python/);
  console.log("hermes-launcher: 0.x scripts and 1.0's /bin/sh launchers both resolve: all passed");
} finally { rmSync(root, { recursive: true, force: true }); }
