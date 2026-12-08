//! The sealed memory core. Only the intake pipeline writes here.
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub enum Kind { Fact, Skill, File, Preference, Result }

fn default_source() -> String { "kin".into() }

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Tag {
    pub spool: String, pub spool_version: String, pub thread: String, pub mission: String, pub at: String, pub journal_ref: String,
    /// Who wrote the note: kin, organ, helper, web, or pool. Missing on older notes means kin.
    #[serde(default = "default_source")]
    pub source: String,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub enum Status { Committed, Quarantined, Contested, Revoked, Proposed }

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Item { pub key: String, pub kind: Kind, pub content: String, pub hash: String, pub tag: Tag, pub status: Status }

#[derive(Default)]
pub struct Core { pub(crate) items: Vec<Item> }

impl Core {
    pub fn committed(&self, key: &str) -> Option<&Item> {
        self.items.iter().rev().find(|i| i.key == key && i.status == Status::Committed)
    }
    pub fn all(&self) -> &[Item] { &self.items }
    /// Undo everything one spool ever wrote, in one move.
    pub fn revoke_spool(&mut self, spool: &str) -> usize {
        let mut n = 0;
        for i in self.items.iter_mut().filter(|i| i.tag.spool == spool && i.status != Status::Revoked) { i.status = Status::Revoked; n += 1; }
        n
    }
}
