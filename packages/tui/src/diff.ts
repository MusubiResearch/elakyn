// Unified diffs for spool edits: parse a patch, or make one from before/after text. Our own code.
export type Row = { kind: "add" | "del" | "ctx" | "hunk"; text: string; oldNo?: number; newNo?: number };

export function parsePatch(patch: string): Row[] {
  const rows: Row[] = []; let o = 0, n = 0;
  for (const line of patch.replace(/\r/g, "").split("\n")) {
    if (line.startsWith("---") || line.startsWith("+++") || line.startsWith("diff ") || line.startsWith("index ")) continue;
    const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@ ?(.*)$/.exec(line);
    if (h) { o = +h[1]; n = +h[2]; rows.push({ kind: "hunk", text: h[3] ?? "", oldNo: o, newNo: n }); continue; }
    if (line.startsWith("+")) rows.push({ kind: "add", text: line.slice(1), newNo: n++ });
    else if (line.startsWith("-")) rows.push({ kind: "del", text: line.slice(1), oldNo: o++ });
    else if (line.startsWith(" ") || (line === "" && rows.length)) rows.push({ kind: "ctx", text: line.slice(1), oldNo: o++, newNo: n++ });
  }
  while (rows.length && rows[rows.length - 1].kind === "ctx" && rows[rows.length - 1].text === "") rows.pop();
  return rows;
}

/** Line diff (LCS) with `context` lines kept around each change, as a unified patch. */
export function makePatch(before: string, after: string, context = 2): string {
  const a = before.split("\n"), b = after.split("\n"), m = a.length, k = b.length;
  const L: number[][] = Array.from({ length: m + 1 }, () => new Array(k + 1).fill(0));
  for (let i = m - 1; i >= 0; i--) for (let j = k - 1; j >= 0; j--) L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const ops: { t: " " | "-" | "+"; s: string; i: number; j: number }[] = [];
  let i = 0, j = 0;
  while (i < m || j < k) {
    if (i < m && j < k && a[i] === b[j]) { ops.push({ t: " ", s: a[i], i, j }); i++; j++; }
    else if (i < m && (j >= k || L[i + 1][j] >= L[i][j + 1])) { ops.push({ t: "-", s: a[i], i, j }); i++; }
    else { ops.push({ t: "+", s: b[j], i, j }); j++; }
  }
  const keep = ops.map((op, x) => op.t !== " " || ops.slice(Math.max(0, x - context), x + context + 1).some(o => o.t !== " "));
  const out: string[] = [];
  for (let x = 0; x < ops.length; x++) {
    if (!keep[x]) continue;
    if (x === 0 || !keep[x - 1]) {
      let e = x; while (e < ops.length && keep[e]) e++;
      const span = ops.slice(x, e), olds = span.filter(o => o.t !== "+").length, news = span.filter(o => o.t !== "-").length;
      out.push(`@@ -${ops[x].i + 1},${olds} +${ops[x].j + 1},${news} @@`);
    }
    out.push(ops[x].t + ops[x].s);
  }
  return out.join("\n");
}
export const stats = (rows: Row[]) => ({ add: rows.filter(r => r.kind === "add").length, del: rows.filter(r => r.kind === "del").length });
