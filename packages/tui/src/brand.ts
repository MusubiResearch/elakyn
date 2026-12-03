// Elakyn's marks, drawn in the terminal itself (no images, no fonts: plain half-blocks, so any terminal shows them).
//  wordmark  — ELAKYN in an 8-pixel block face, two pixels per cell (▀ ▄ █), 4 rows tall.
//  spindle   — Kin's mark: a spindle wound with thread. The red stripes travel when she works, rest when she's idle.
// Original artwork for Elakyn (Apache-2.0 with the rest of the repo).

// 7×8 pixel glyphs, squared (no diagonals) with 2-pixel strokes: two pixels per cell vertically, so each letter is 4 rows tall and reads as solid type.
const FONT: Record<string, string[]> = {
  E: ["#######", "#######", "##.....", "######.", "######.", "##.....", "#######", "#######"],
  L: ["##.....", "##.....", "##.....", "##.....", "##.....", "##.....", "#######", "#######"],
  A: ["#######", "#######", "##...##", "##...##", "#######", "#######", "##...##", "##...##"],
  K: ["##...##", "##...##", "##..##.", "######.", "######.", "##..##.", "##...##", "##...##"],
  Y: ["##...##", "##...##", "#######", "#######", "..###..", "..###..", "..###..", "..###.."],
  N: ["#######", "#######", "##...##", "##...##", "##...##", "##...##", "##...##", "##...##"],
  " ": [".......", ".......", ".......", ".......", ".......", ".......", ".......", "......."],
};
const HALF = (top: boolean, bot: boolean) => top && bot ? "█" : top ? "▀" : bot ? "▄" : " ";

/** Rows of text (4) for a word in the block face, with `gap` empty columns between letters. */
export function wordmark(word = "ELAKYN", gap = 2): string[] {
  const H = 8, px: string[] = Array.from({ length: H }, () => "");
  [...word.toUpperCase()].forEach((ch, i) => { const g = FONT[ch] ?? FONT[" "]; for (let r = 0; r < H; r++) px[r] += (i ? ".".repeat(gap) : "") + g[r]; });
  const out: string[] = [];
  for (let r = 0; r < H; r += 2) out.push([...px[r]].map((c, x) => HALF(c === "#", px[r + 1][x] === "#")).join(""));
  return out;
}

/** Kin's spindle, compact: 3 rows × 3 cols (shaft, wound cop, whorl). It sits beside her name and state in the
 *  sidebar; the thread's diagonal bands travel around the cop while she works. */
export type Cell = [string, "shaft" | "whorl" | "thread" | "blank"];
const SPINDLE = [" ╻ ", "▐█▌", "━┷━"];
export function spindle(): Cell[][] {
  return SPINDLE.map((row, r) => [...row].map((c): Cell => c === " " ? [c, "blank"] : r === 0 ? [c, "shaft"] : r === 2 ? [c, "whorl"] : [c, "thread"]));
}
/** Which wound band is lit at a given phase: the red thread travels down the spindle as it turns. */
export const band = (row: number, col: number, phase: number) => ((row * 3 + col + phase) % 6) < 2;

/** Kin's emblem for the launch box: the same spindle, drawn large (7 rows × 9 cols): shaft, a cop wound with
 *  thread, the whorl, the tip. Plain box-drawing and half-blocks so every terminal shows it. */
const EMBLEM = ["    ╻    ", "  ▄███▄  ", " ███████ ", " ███████ ", "  ▀███▀  ", "▀▀▀▀█▀▀▀▀", "    ╹    "];
export function emblem(): Cell[][] {
  return EMBLEM.map((row, r) => [...row].map((c): Cell => c === " " ? [c, "blank"] : r >= 1 && r <= 4 ? [c, "thread"] : r === 5 ? [c, "whorl"] : [c, "shaft"]));
}
/** Grok-style sheen: a soft band sweeps bottom-left → top-right, then parks; a faint breath underneath. 0 = resting, 1 = lit. */
export function sheen(diag: number, secs: number): number {
  const BAND = 0.38, CYCLE = 5, SWEEP = 0.3, PEAK = 0.55, PULSE = 0.06, PULSE_S = 6;
  const q = Math.min(1, ((secs % CYCLE) / CYCLE) / SWEEP), pos = -BAND + q * (1 + 2 * BAND);
  const pulse = PULSE * (0.5 - 0.5 * Math.cos(2 * Math.PI * secs / PULSE_S)), d = Math.abs(diag - pos);
  return Math.min(1, pulse + (d < BAND ? PEAK * 0.5 * (1 + Math.cos(Math.PI * d / BAND)) : 0));
}

export const TAGLINE = "by Musubi Research";
export const TIPS = [
  "tip  ctrl+p finds everything: commands, threads, models, themes",
  "tip  / for commands, @ to attach a file, esc stops her mid-reply",
  "tip  press enter while she's busy and your message waits its turn",
  "tip  ctrl+\\ shows every thread at once; they all run side by side",
  "tip  elakyn -c picks up right where you left off",
  "tip  /fork branches a thread; her memory stays one",
];
