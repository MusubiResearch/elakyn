//! Append-only, hash-chained journal. Every entry links to the one before it.
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Entry { pub seq: u64, pub at: String, pub kind: String, pub body: serde_json::Value, pub prev: String, pub hash: String }

#[derive(Default)]
pub struct Journal { entries: Vec<Entry> }

impl Journal {
    pub fn append(&mut self, at: &str, kind: &str, body: serde_json::Value) -> &Entry {
        let prev = self.entries.last().map(|e| e.hash.clone()).unwrap_or_else(|| "genesis".into());
        let seq = self.entries.len() as u64;
        let hash = hex::encode(Sha256::digest(format!("{seq}|{at}|{kind}|{body}|{prev}")));
        self.entries.push(Entry { seq, at: at.into(), kind: kind.into(), body, prev, hash });
        self.entries.last().unwrap()
    }
    /// True when no entry has been altered or removed.
    pub fn verify(&self) -> bool {
        let mut prev = "genesis".to_string();
        for e in &self.entries {
            let h = hex::encode(Sha256::digest(format!("{}|{}|{}|{}|{}", e.seq, e.at, e.kind, e.body, prev)));
            if e.prev != prev || e.hash != h { return false; }
            prev = e.hash.clone();
        }
        true
    }
    pub fn get(&self, hash: &str) -> Option<&Entry> { self.entries.iter().find(|e| e.hash == hash) }
}
