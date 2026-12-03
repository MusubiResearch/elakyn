// Elakyn's look. v0.4: two palettes, one motion system.
//  ink  (default) — the clean one: near-black neutrals like OpenCode and Grok, hierarchy by brightness alone,
//                   Kin's madder red is the only colour that ever glows.
//  loom           — the original indigo night (v0.1 to v0.3), for people who want the woven feel.
// Pick with ELAKYN_THEME=ink|loom or /theme. Palettes are applied before the app is built, so every surface agrees.
export interface Palette {
  bg: string; panel: string; raised: string; bubble: string; line: string; lineHi: string;
  text: string; soft: string; dim: string; faint: string; kin: string; kinSoft: string; ok: string; warn: string;
  addBg: string; delBg: string; addSign: string; delSign: string; hunk: string;
}
export const palettes: Record<"ink" | "loom", Palette> = {
  ink: {
    bg: "#0B0B0D", panel: "#111114", raised: "#17171B", bubble: "#1F1F24", line: "#26262C", lineHi: "#3A3A42",
    text: "#ECE9E3", soft: "#B4B1AA", dim: "#77757D", faint: "#47464D", kin: "#D8432F", kinSoft: "#EC8A76", ok: "#86B892", warn: "#D9A25B",
    addBg: "#132219", delBg: "#2A1517", addSign: "#86B892", delSign: "#E0705E", hunk: "#6E6C76",
  },
  loom: {
    bg: "#10132B", panel: "#13173A", raised: "#1B2047", bubble: "#232A5C", line: "#2C3770", lineHi: "#3A4A8C",
    text: "#EFE6D4", soft: "#C9C1B0", dim: "#7F7C98", faint: "#4A4D72", kin: "#D8432F", kinSoft: "#E8826F", ok: "#7FB08A", warn: "#E0A458",
    addBg: "#1C3238", delBg: "#3A1E2E", addSign: "#7FB08A", delSign: "#E0705E", hunk: "#5A6AAE",
  },
};
export type ThemeName = keyof typeof palettes;
export const theme: Palette & { name: ThemeName } = { ...palettes.ink, name: "ink" };
export function applyTheme(name: string) {
  const n = (name in palettes ? name : "ink") as ThemeName; Object.assign(theme, palettes[n], { name: n }); return n;
}
applyTheme(process.env.ELAKYN_THEME ?? "ink");

// ---------- motion ----------
// One clock drives everything (app.ts). Spinners step every FRAME_MS; tweens are time-based so they stay smooth
// on slow terminals. ELAKYN_MOTION=off turns every tween into an instant change (spinners still tick, slowly).
export const FRAME_MS = 80, TICK_MS = 33;
export const motion = { on: (process.env.ELAKYN_MOTION ?? "on") !== "off" };
export const SPIN = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
export const easeOut = (x: number) => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 3);
const hex = (c: string) => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16));
/** Mix two #rrggbb colours: k=0 gives a, k=1 gives b. */
export function mix(a: string, b: string, k: number) {
  const x = hex(a), y = hex(b), q = Math.min(1, Math.max(0, k));
  return "#" + x.map((v, i) => Math.round(v + (y[i] - v) * q).toString(16).padStart(2, "0")).join("");
}
/** A slow breath between 0 and 1 (period in ms). */
export const breath = (period = 1600, now = Date.now()) => motion.on ? 0.5 - 0.5 * Math.cos((now % period) / period * Math.PI * 2) : 1;
/** Eighth-blocks for bars that fill smoothly instead of jumping a whole cell. */
export const EIGHTHS = ["", "▏", "▎", "▍", "▌", "▋", "▊", "▉"];

export const md = () => ({
  default: { fg: theme.text }, conceal: { fg: theme.faint },
  "markup.heading": { fg: theme.text, bold: true }, "markup.strong": { fg: theme.text, bold: true }, "markup.italic": { fg: theme.soft, italic: true },
  "markup.raw": { fg: theme.warn }, "markup.raw.block": { fg: theme.soft }, "markup.link.label": { fg: theme.kin, underline: true }, "markup.link.url": { fg: theme.dim },
  "markup.list": { fg: theme.kin }, "markup.quote": { fg: theme.dim, italic: true }, "markup.strikethrough": { fg: theme.dim, strikethrough: true },
});
