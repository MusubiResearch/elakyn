// Test-only: make a minisign key and sign like `minisign -S` (prehashed), so tests need no minisign binary.
import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from "node:crypto";

export type FakeKey = { pub: string; priv: KeyObject; id: Buffer };

export function fakeKey(): FakeKey {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519"), id = randomBytes(8);
  const raw = publicKey.export({ format: "der", type: "spki" }).subarray(12);
  return { pub: Buffer.concat([Buffer.from("Ed", "latin1"), id, raw]).toString("base64"), priv: privateKey, id };
}

export function fakeSign(data: Uint8Array, k: FakeKey, trusted = "timestamp:1765400000\tfile:SHASUMS256.txt\thashed"): string {
  const s = sign(null, createHash("blake2b512").update(data).digest(), k.priv);
  const line = Buffer.concat([Buffer.from("ED", "latin1"), k.id, s]).toString("base64");
  const g = sign(null, Buffer.concat([s, Buffer.from(trusted, "utf8")]), k.priv).toString("base64");
  return `untrusted comment: signature from minisign secret key\n${line}\ntrusted comment: ${trusted}\n${g}\n`;
}
