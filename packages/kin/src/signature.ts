// Minisign signatures, checked with node:crypto alone (no minisign binary, no dependency).
// A release's SHASUMS256.txt is signed with the release key; install.sh and `elakyn update` check that signature
// against the public key built into them before they trust any checksum in it.
// Format (jedisct1/minisign, ISC): a public key is base64("Ed" | key id (8) | Ed25519 key (32)); a signature file is
//   untrusted comment: ...
//   base64("ED" | key id (8) | Ed25519 signature over BLAKE2b-512(file) (64))
//   trusted comment: <text>
//   base64(Ed25519 signature over (the signature above | text) (64))
// The legacy "Ed" form (the whole file signed, not its hash) is refused: minisign has made prehashed the default since 0.10.
import { createHash, createPublicKey, verify } from "node:crypto";

const SPKI_ED25519 = Buffer.from("302a300506032b6570032100", "hex");

export type SigCheck = { ok: true; trusted: string } | { ok: false; why: string };

/** The base64 line of a public key, from a bare key or a whole minisign .pub file. */
export function pubkeyLine(text: string): string {
  const lines = text.split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith("untrusted comment:"));
  return lines[0] ?? "";
}

/** Check a minisign signature of data against a public key. Never throws. */
export function verifyMinisign(data: Uint8Array, sigFile: string, pubkey: string): SigCheck {
  try {
    const pk = Buffer.from(pubkeyLine(pubkey), "base64");
    if (pk.length !== 42 || pk.subarray(0, 2).toString("latin1") !== "Ed") return { ok: false, why: "the public key isn't a minisign Ed25519 key" };
    const lines = sigFile.split(/\r?\n/);
    if (lines.length < 4 || !lines[0].startsWith("untrusted comment:") || !lines[2].startsWith("trusted comment: "))
      return { ok: false, why: "the signature file isn't in minisign's format" };
    const sig = Buffer.from(lines[1].trim(), "base64"), global = Buffer.from(lines[3].trim(), "base64");
    if (sig.length !== 74 || global.length !== 64) return { ok: false, why: "the signature has the wrong length" };
    if (sig.subarray(0, 2).toString("latin1") !== "ED") return { ok: false, why: "the signature isn't prehashed (minisign -H); legacy signatures are refused" };
    if (!sig.subarray(2, 10).equals(pk.subarray(2, 10))) return { ok: false, why: "it was signed with a different key" };
    const key = createPublicKey({ key: Buffer.concat([SPKI_ED25519, pk.subarray(10)]), format: "der", type: "spki" });
    const digest = createHash("blake2b512").update(data).digest();
    if (!verify(null, digest, key, sig.subarray(10))) return { ok: false, why: "the signature doesn't match the file" };
    const trusted = lines[2].slice("trusted comment: ".length);
    if (!verify(null, Buffer.concat([sig.subarray(10), Buffer.from(trusted, "utf8")]), key, global))
      return { ok: false, why: "the trusted comment was changed" };
    return { ok: true, trusted };
  } catch (e) { return { ok: false, why: `the signature couldn't be read (${(e as Error).message})` }; }
}
