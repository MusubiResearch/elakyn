//! Effect broker: every action she takes asks here first.
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Serialize, Deserialize)]
pub enum Effect { ReadFile(String), WriteFile(String), Exec(String), Network(String), Spend(u64), SendMessage(String) }

#[derive(Debug, PartialEq)]
pub enum Decision { Allow, Ask(String), Deny(String) }

pub struct Broker { pub workspace: String }

impl Broker {
    pub fn decide(&self, e: &Effect) -> Decision {
        match e {
            Effect::ReadFile(p) | Effect::WriteFile(p) if p.starts_with(&self.workspace) && !p.contains("..") => Decision::Allow,
            Effect::ReadFile(_) | Effect::WriteFile(_) => Decision::Ask("outside workspace".into()),
            Effect::Exec(_) => Decision::Ask("runs a command (sandboxed)".into()),
            Effect::Network(_) => Decision::Ask("network access".into()),
            Effect::Spend(_) => Decision::Ask("spends money".into()),
            Effect::SendMessage(_) => Decision::Ask("speaks for you".into()),
        }
    }
}

/// Grants the user gave with "always". Spending never becomes a standing grant.
#[derive(Default)]
pub struct Grants { keys: std::collections::HashSet<String> }

impl Grants {
    pub fn key(e: &Effect) -> Option<String> {
        match e {
            Effect::ReadFile(p) => Some(format!("read:{p}")),
            Effect::WriteFile(p) => Some(format!("write:{p}")),
            Effect::Exec(c) => Some(format!("exec:{}", c.split_whitespace().take(2).collect::<Vec<_>>().join(" "))),
            Effect::Network(u) => Some(format!("network:{u}")),
            Effect::SendMessage(t) => Some(format!("send:{t}")),
            Effect::Spend(_) => None,
        }
    }
    pub fn allow_always(&mut self, e: &Effect) { if let Some(k) = Self::key(e) { self.keys.insert(k); } }
    pub fn has(&self, e: &Effect) -> bool { Self::key(e).map_or(false, |k| self.keys.contains(&k)) }
    pub fn revoke_all(&mut self) { self.keys.clear(); }
}
