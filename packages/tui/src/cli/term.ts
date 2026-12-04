// Plain terminal output and input for the shell commands (doctor, setup, spool, update, uninstall).
// No OpenTUI here: these must work on a box where the TUI's native library can't load, over ssh, and in CI.
// Madder ◆ for Kin's voice, ✓ ⚠ ✗ for checks. NO_COLOR and non-terminals get plain text.

const colour = () => !process.env.NO_COLOR && !!process.stdout.isTTY && process.env.TERM !== "dumb";
const paint = (code: string) => (s: string) => colour() ? `\x1b[${code}m${s}\x1b[0m` : s;
export const c = { madder: paint("38;2;216;67;47"), dim: paint("2"), bold: paint("1"), green: paint("32"), yellow: paint("33"), red: paint("31") };
export const say = (s: string) => console.log(`${c.madder("◆")} ${s}`);
export const mark = { ok: () => c.green("✓"), warn: () => c.yellow("⚠"), fail: () => c.red("✗"), none: () => c.dim("○") };

/** What a command needs from the person at the keyboard. A null answer means Esc: skip. */
export interface IO {
  interactive: boolean;
  ask(q: string, def?: string): Promise<string | null>;
  confirm(q: string): Promise<boolean | null>;
  secret(q: string): Promise<string | null>;
}

/** Read one line in raw mode: Esc returns null, ctrl+c leaves, hidden input shows nothing. */
function readLine(prompt: string, hidden = false): Promise<string | null> {
  const input = process.stdin;
  process.stdout.write(prompt);
  input.setRawMode?.(true); input.resume(); let buf = "";
  return new Promise(res => {
    const done = (v: string | null) => { input.off("data", on); input.setRawMode?.(false); input.pause(); process.stdout.write("\n"); res(v); };
    const on = (b: Buffer) => {
      const s = b.toString("utf8");
      if (s === "\x1b") return done(null);                 // a lone Esc; arrow keys arrive as longer sequences and are ignored
      if (s.startsWith("\x1b")) return;
      for (const ch of s) {
        if (ch === "\r" || ch === "\n") return done(buf);
        if (ch === "\u0003") { input.setRawMode?.(false); process.stdout.write("\n"); process.exit(130); }
        if (ch === "\u0015") { if (!hidden) process.stdout.write("\b \b".repeat([...buf].length)); buf = ""; continue; }
        if (ch === "\u007f" || ch === "\b") { if (buf) { buf = [...buf].slice(0, -1).join(""); if (!hidden) process.stdout.write("\b \b"); } continue; }
        if (ch >= " ") { buf += ch; if (!hidden) process.stdout.write(ch); }
      }
    };
    input.on("data", on);
  });
}

export function ttyIO(interactive = !!process.stdin.isTTY): IO {
  return {
    interactive,
    async ask(q, def) { if (!interactive) return def ?? null; const a = await readLine(`  ${q}${def ? c.dim(` [${def}]`) : ""} ${c.madder("›")} `); return a === null ? null : a.trim() || def || ""; },
    async confirm(q) { if (!interactive) return false; const a = await readLine(`  ${q} ${c.dim("[y/N]")} `); return a === null ? null : /^y(es)?$/i.test(a.trim()); },
    async secret(q) { if (!interactive) return null; return readLine(`  ${q} ${c.dim("(hidden)")} ${c.madder("›")} `, true); },
  };
}

/** Flags shared by the shell commands. */
export const hasFlag = (argv: string[], ...names: string[]) => argv.some(a => names.includes(a));
export function flagValue(argv: string[], name: string): string | undefined {
  const i = argv.findIndex(a => a === name || a.startsWith(name + "="));
  if (i < 0) return undefined; return argv[i].includes("=") ? argv[i].split("=").slice(1).join("=") : argv[i + 1];
}
