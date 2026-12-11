// Release signatures: SHASUMS256.txt signed with minisign, checked with node:crypto alone.
import assert from "node:assert";
import { verifyMinisign, pubkeyLine } from "../src/signature.ts";
import { fakeKey, fakeSign } from "./minisign-fixture.ts";

const k = fakeKey(), other = fakeKey(), data = Buffer.from("aa  elakyn-linux-x64.tar.gz\n");
const sig = fakeSign(data, k);

assert.deepEqual(verifyMinisign(data, sig, k.pub), { ok: true, trusted: "timestamp:1765400000\tfile:SHASUMS256.txt\thashed" });
assert.equal(verifyMinisign(data, sig, `untrusted comment: minisign public key\n${k.pub}\n`).ok, true, "a whole .pub file works too");
assert.equal(pubkeyLine(`untrusted comment: x\n${k.pub}\n`), k.pub);

const no = (d: Uint8Array, s: string, p: string, why: RegExp) => { const r = verifyMinisign(d, s, p); assert.equal(r.ok, false); assert.match((r as { why: string }).why, why); };
no(Buffer.from("bb  elakyn-linux-x64.tar.gz\n"), sig, k.pub, /doesn't match/);
no(data, sig, other.pub, /different key/);
no(data, sig.replace("hashed", "hashed!"), k.pub, /trusted comment/);
no(data, "nonsense", k.pub, /format/);
no(data, sig, "AAAA", /public key/);
// a legacy (not prehashed) signature is refused, even when its key id matches
const lines = sig.split("\n"), raw = Buffer.from(lines[1], "base64"); raw.write("Ed", 0, "latin1"); lines[1] = raw.toString("base64");
no(data, lines.join("\n"), k.pub, /prehashed/);
console.log("signature ok");
