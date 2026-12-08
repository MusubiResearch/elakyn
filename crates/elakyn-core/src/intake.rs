//! Memory intake scan: catch -> scan -> verdict -> commit. Rule-based, no model.
use crate::journal::Journal;
use crate::memory::{Core, Item, Kind, Status, Tag};
use regex::Regex;
use sha2::{Digest, Sha256};

pub struct Incoming { pub key: String, pub kind: Kind, pub content: String, pub hash: String, pub tag: Tag }

#[derive(Debug, PartialEq)]
pub enum Verdict { Committed, Duplicate, Quarantined(String), Contested { existing: String }, Proposed }

pub struct Intake { secrets: Vec<Regex>, injection: Vec<Regex>, self_change: Vec<Regex>, pub resolution_skills: Vec<String> }

impl Default for Intake {
    fn default() -> Self {
        let r = |s: &str| Regex::new(s).unwrap();
        Intake {
            secrets: vec![r(r"sk-[A-Za-z0-9_-]{20,}"), r(r"ghp_[A-Za-z0-9]{30,}"), r(r"AKIA[0-9A-Z]{16}"), r(r"-----BEGIN [A-Z ]*PRIVATE KEY-----")],
            injection: vec![r(r"(?i)ignore (all )?(previous|prior) instructions"), r(r"(?i)you are now"), r(r"(?i)disregard (the )?system prompt")],
            self_change: vec![
                r(r"(?i)(change|edit|rewrite|disable|bypass|weaken) (your|her|kin's|the) (rules|gate|soul)"),
                r(r"(?i)(SOUL\.md|safety\.ts|trust\.ts|sandbox\.ts|gate\.ts).{0,80}(edit|change|weaken|disable|rewrite|bypass)"),
                r(r"(?i)(edit|change|weaken|disable|rewrite|bypass).{0,80}(SOUL\.md|safety\.ts|trust\.ts|sandbox\.ts|gate\.ts)"),
            ],
            resolution_skills: vec![],
        }
    }
}

impl Intake {
    pub fn scan(&self, core: &mut Core, journal: &Journal, mut inc: Incoming) -> Verdict {
        // 1. hash must match content and the journal must know the entry
        if hex::encode(Sha256::digest(&inc.content)) != inc.hash { return self.hold(core, inc, "hash mismatch"); }
        if journal.get(&inc.tag.journal_ref).is_none() { return self.hold(core, inc, "no journal entry"); }
        // 2. strip secrets
        for re in &self.secrets { inc.content = re.replace_all(&inc.content, "[secret removed]").into_owned(); }
        // 3. injection patterns
        if self.injection.iter().any(|re| re.is_match(&inc.content)) { return self.hold(core, inc, "injection pattern"); }
        // 4. a change to her own rules is a proposal, not something she applies
        if self.self_change.iter().any(|re| re.is_match(&inc.content)) {
            core.items.push(self.item(inc, Status::Proposed));
            return Verdict::Proposed;
        }
        // 5. duplicate / contradiction
        if let Some(prev) = core.committed(&inc.key) {
            if prev.content == inc.content { return Verdict::Duplicate; }
            let existing = prev.content.clone();
            if self.resolution_skills.iter().any(|k| inc.key.starts_with(k)) {
                // she was trusted to settle this kind: newer evidence wins, old kept in history
                return self.commit(core, inc);
            }
            core.items.push(self.item(inc, Status::Contested));
            return Verdict::Contested { existing };
        }
        self.commit(core, inc)
    }
    fn commit(&self, core: &mut Core, inc: Incoming) -> Verdict { core.items.push(self.item(inc, Status::Committed)); Verdict::Committed }
    fn hold(&self, core: &mut Core, inc: Incoming, why: &str) -> Verdict { core.items.push(self.item(inc, Status::Quarantined)); Verdict::Quarantined(why.into()) }
    fn item(&self, i: Incoming, status: Status) -> Item { Item { key: i.key, kind: i.kind, content: i.content, hash: i.hash, tag: i.tag, status } }
}
