// The composer: a multiline prompt that grows with you, remembers what you sent, and completes / and @ inline.
// Keys (familiar from Claude Code / Hermes / OpenCode, re-implemented here):
//   enter send · shift/alt+enter, ctrl+j or "\" then enter: new line · ↑/↓ on the first/last row: history
//   / at the start: command menu · @ anywhere: file menu · tab complete · esc esc: clear (draft kept in history)
import { BoxRenderable, TextRenderable, TextareaRenderable, StyledText, fg, bg, bold, type CliRenderer, type TextChunk } from "@opentui/core";
import { redactSecrets } from "../../kin/src/safety.ts";
import { theme, mix } from "./theme.ts";
import { rank, marks } from "./fuzzy.ts";

export interface Slash { name: string; hint: string; args?: string }
/** Enter runs a command whose arguments are all optional ([in brackets]) or that has none; one that needs an argument
 *  (<in angle brackets>) is completed first so you can type it. */
export const runsOnEnter = (s: Slash) => !s.args || s.args.trim().startsWith("[");
export interface ComposerOpts { onSubmit(text: string): void; slash(): Slash[]; files(): string[]; onChange?(): void }
type Item = { label: string; hint: string; insert: string; submit: boolean };
const st = (c: TextChunk[]) => new StyledText(c);
export const MAX_ROWS = 8, POP_ROWS = 6;

export class Composer {
  readonly box: BoxRenderable; readonly ta: TextareaRenderable; readonly pop: BoxRenderable;
  private r: CliRenderer; private o: ComposerOpts; private prompt: TextRenderable;
  private history: string[] = []; private hi = -1; private draft = ""; private lastEsc = 0; private quiet = false;
  private menu?: { kind: "/" | "@"; start: number; items: Item[]; pick: number; q: string };

  constructor(r: CliRenderer, o: ComposerOpts) {
    this.r = r; this.o = o;
    // v0.4: a flat panel with a madder rule on the left (no rounded frame), the way OpenCode and Grok keep the prompt calm
    this.box = new BoxRenderable(r, { flexDirection: "row", border: ["left"], borderColor: theme.kin, marginLeft: 2, marginRight: 2,
      paddingLeft: 1, paddingRight: 1, paddingTop: 1, paddingBottom: 1, backgroundColor: theme.panel, flexShrink: 0 });
    this.prompt = new TextRenderable(r, { content: "› ", fg: theme.kin, flexShrink: 0 });
    this.ta = new TextareaRenderable(r, { flexGrow: 1, height: 1, placeholder: "Message Kin   ·   / commands   @ files", textColor: theme.text, backgroundColor: theme.panel,
      focusedBackgroundColor: theme.panel, focusedTextColor: theme.text, cursorColor: theme.kin, placeholderColor: theme.faint, wrapMode: "word",
      keyBindings: [{ name: "return", action: "submit" }, { name: "kpenter", action: "submit" }, { name: "return", shift: true, action: "newline" },
        { name: "return", meta: true, action: "newline" }, { name: "j", ctrl: true, action: "newline" }],
      onSubmit: () => this.send(), onContentChange: () => this.changed() } as any);
    this.box.add(this.prompt); this.box.add(this.ta);
    this.pop = new BoxRenderable(r, { position: "absolute", left: 4, bottom: 5, zIndex: 90, flexDirection: "column", backgroundColor: theme.raised,
      border: true, borderStyle: "rounded", borderColor: theme.lineHi, paddingLeft: 1, paddingRight: 1, minWidth: 44 });
    this.pop.visible = false;
  }

  get text() { return this.ta.plainText; }
  set text(v: string) { this.quiet = true; this.ta.setText(v); this.ta.cursorOffset = v.length; this.quiet = false; this.fit(); }
  get rows() { return Math.min(MAX_ROWS, Math.max(1, this.ta.virtualLineCount || 1)); }
  get menuOpen() { return !!this.menu; }
  get menuKind() { return this.menu?.kind; }
  /** What enter does to the highlighted menu row: run it, or complete it so you can type its argument. */
  get menuEnter(): "run" | "complete" | undefined { const m = this.menu; return m ? (m.items[m.pick]?.submit ? "run" : "complete") : undefined; }
  get lines() { return this.text.split("\n").length; }
  focus() { this.ta.focus(); } blur() { this.ta.blur(); }
  set locked(v: boolean) { this.box.borderColor = v ? theme.faint : theme.kin; this.prompt.fg = v ? theme.faint : theme.kin; }
  /** A small flash of the rule and prompt when you send: light, then back to madder. */
  pulse(run: (k: number, on: (k: number) => void) => void) { run(0, k => { const c = mix(theme.text, theme.kin, k); this.box.borderColor = c; this.prompt.fg = c; }); }
  set busy(v: boolean) { this.prompt.content = v ? "⋯ " : "› "; }
  /** Put a past message back (used by ctrl+r history search). */
  recall(v: string) { this.text = v; this.hi = -1; }
  get past() { return [...this.history]; }

  private cursorIndex() { const t = this.text, eb: any = this.ta.editBuffer; return Math.min(t.length, eb?.cellOffsetToStringIndex?.(this.ta.cursorOffset) ?? this.ta.cursorOffset); }
  private fit() { this.ta.height = this.rows; this.pop.bottom = this.rows + 4; this.o.onChange?.(); }

  private changed() {
    if (this.quiet) return;
    this.fit();
    const t = this.text, i = this.cursorIndex(), before = t.slice(0, i);
    const m = /(^|\s)([@/])([^\s]*)$/.exec(before);
    if (!m || (m[2] === "/" && m.index + m[1].length !== 0)) return this.close();
    const kind = m[2] as "/" | "@", q = m[3], start = i - q.length - 1;
    const items: Item[] = kind === "/"
      ? rank(q, this.o.slash(), s => s.name).map(s => ({ label: "/" + s.name + (s.args ? " " + s.args : ""), hint: s.hint, insert: "/" + s.name + " ", submit: runsOnEnter(s) }))
      : rank(q, this.o.files(), f => f).slice(0, 50).map(f => ({ label: "@" + f, hint: "", insert: "@" + f + " ", submit: false }));
    if (!items.length) return this.close();
    this.menu = { kind, start, items, q, pick: Math.min(this.menu?.kind === kind ? this.menu.pick : 0, items.length - 1) }; this.paintMenu();
  }
  close() { if (!this.menu) return; this.menu = undefined; this.pop.visible = false; this.o.onChange?.(); }
  private paintMenu() {
    const m = this.menu!; for (const c of this.pop.getChildren()) { this.pop.remove(c); c.destroyRecursively?.(); }
    const top = Math.max(0, Math.min(m.pick - POP_ROWS + 1, m.items.length - POP_ROWS));
    const vis = m.items.slice(top, top + POP_ROWS), w = Math.max(...vis.map(x => x.label.length)) + 3, hw = Math.max(0, ...m.items.map(x => x.hint.length)) + 1;
    vis.forEach((x, n) => {
      const on = top + n === m.pick, c = on ? theme.text : theme.soft, b = on ? theme.bubble : theme.raised, hit = marks(m.q, x.label.slice(1));
      const label = [...x.label.padEnd(w)].map((ch, j) => fg(j > 0 && hit.has(j - 1) ? theme.kinSoft : c)(on ? bold(ch) : ch));
      this.pop.add(new TextRenderable(this.r, { bg: b, content: st([fg(on ? theme.kin : theme.raised)("▍"), ...label, fg(on ? theme.dim : theme.faint)(x.hint.padEnd(hw))]) }));
    });
    const more = m.items.length - POP_ROWS;
    this.pop.add(new TextRenderable(this.r, { content: st([fg(theme.faint)(` ${m.kind === "/" ? "commands" : "files"} · ${m.items.length}${more > 0 ? ` (${more} more)` : ""}   ↑↓ tab ↵`)]) }));
    this.pop.visible = true; this.o.onChange?.();
  }
  private accept(andSend: boolean) {
    const m = this.menu!, it = m.items[m.pick], t = this.text, i = this.cursorIndex();
    const next = t.slice(0, m.start) + it.insert + t.slice(i).replace(/^\S*/, "");
    this.close(); this.quiet = true; this.ta.replaceText(next); this.ta.cursorOffset = m.start + it.insert.length; this.quiet = false; this.fit();
    if (andSend && it.submit) this.send();
  }

  private send() {
    if (this.menu) return; // enter belongs to the menu (handled in key())
    const t = this.text.replace(/\s+$/, ""); if (!t.trim()) return;
    const kept = redactSecrets(t); // up-arrow and ctrl+r never bring a pasted key back
    if (this.history[this.history.length - 1] !== kept) this.history.push(kept);
    this.hi = -1; this.draft = ""; this.text = ""; this.o.onSubmit(t);
  }
  private walk(d: -1 | 1) {
    if (!this.history.length) return false;
    if (this.hi === -1) { if (d === 1) return false; this.draft = this.text; this.hi = this.history.length; }
    const n = this.hi + d;
    if (n < 0) return true;
    if (n >= this.history.length) { this.hi = -1; this.text = this.draft; return true; }
    this.hi = n; this.text = this.history[n]; return true;
  }

  /** Called by the app's global key handler before the textarea sees the key. Returns true if it used the key. */
  key(k: { name: string; ctrl?: boolean; shift?: boolean; meta?: boolean }): boolean {
    if (this.menu) {
      const m = this.menu;
      if (k.name === "up" || (k.ctrl && k.name === "p")) { m.pick = (m.pick + m.items.length - 1) % m.items.length; this.paintMenu(); return true; }
      if (k.name === "down" || (k.ctrl && k.name === "n")) { m.pick = (m.pick + 1) % m.items.length; this.paintMenu(); return true; }
      if (k.name === "tab") { this.accept(false); return true; }
      if ((k.name === "return" || k.name === "kpenter") && !k.shift && !k.meta) { this.accept(true); return true; }
      if (k.name === "escape") { this.close(); return true; }
      return false;
    }
    if ((k.name === "return" || k.name === "kpenter") && !k.shift && !k.meta) {
      const t = this.text, i = this.cursorIndex();
      if (t[i - 1] === "\\") { this.quiet = true; this.ta.replaceText(t.slice(0, i - 1) + "\n" + t.slice(i)); this.ta.cursorOffset = i; this.quiet = false; this.fit(); return true; }
      return false;
    }
    if (k.name === "up" && !k.shift && this.ta.logicalCursor.row === 0) return this.walk(-1);
    if (k.name === "down" && !k.shift && this.ta.logicalCursor.row >= this.lines - 1) return this.walk(1);
    if (k.name === "escape") {
      const now = Date.now();
      if (this.text && now - this.lastEsc < 600) { if (this.history[this.history.length - 1] !== this.text) this.history.push(this.text); this.text = ""; this.lastEsc = 0; return true; }
      this.lastEsc = now; return false;
    }
    return false;
  }
}
