//! Gradual-trust sandbox guard for local file actions.
//!
//! Invariants:
//! - Canonicalized allowlist roots reject `..` traversal, symlink/junction escapes,
//!   Windows device paths, and system directories.
//! - Hard delete is ALWAYS denied (must use quarantine + explicit user confirmation).
//! - Outside-allowlist actions always return `NeedsConfirmation`.
//! - Zero self-escalation: neither model nor plugin callers can widen the allowlist.

use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::{Component, Path, PathBuf},
};

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CallerKind {
    Host,
    Model,
    Plugin,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub enum FileOp {
    Read { path: PathBuf },
    Rename { from: PathBuf, to: PathBuf },
    Move { from: PathBuf, to: PathBuf },
    Quarantine { from: PathBuf, quarantine_root: PathBuf },
    HardDelete { path: PathBuf },
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub enum GuardDecision {
    Allow,
    NeedsConfirmation { reason: String },
    Denied { reason: String },
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum GuardError {
    SelfEscalationForbidden,
    InvalidRoot(String),
}

#[derive(Clone, Debug)]
pub struct PolicyGuard {
    allowlist_roots: Vec<PathBuf>,
}

impl PolicyGuard {
    /// Constructs a guard strictly from host-supplied allowlist roots.
    pub fn new(roots: Vec<PathBuf>) -> Result<Self, GuardError> {
        let mut canonical = Vec::with_capacity(roots.len());
        for root in roots {
            if is_system_dir(&root) || is_windows_device_path(&root) {
                return Err(GuardError::InvalidRoot(root.display().to_string()));
            }
            let norm = canonicalize_best_effort(&root)
                .ok_or_else(|| GuardError::InvalidRoot(root.display().to_string()))?;
            if is_system_dir(&norm) {
                return Err(GuardError::InvalidRoot(norm.display().to_string()));
            }
            canonical.push(norm);
        }
        Ok(Self { allowlist_roots: canonical })
    }

    pub fn allowlist_roots(&self) -> &[PathBuf] {
        &self.allowlist_roots
    }

    /// Immutable zero-self-escalation invariant: models and plugins can NEVER widen roots.
    pub fn request_widen_allowlist(&self, caller: CallerKind, _new_root: &Path) -> Result<(), GuardError> {
        match caller {
            CallerKind::Model | CallerKind::Plugin => Err(GuardError::SelfEscalationForbidden),
            CallerKind::Host => Err(GuardError::InvalidRoot(
                "construct a new PolicyGuard instance from trusted host config".into(),
            )),
        }
    }

    pub fn evaluate(&self, op: &FileOp) -> GuardDecision {
        match op {
            FileOp::HardDelete { .. } => GuardDecision::Denied {
                reason: "硬删除已永久禁用；请改为移入隔离区并经用户确认。".into(),
            },
            FileOp::Read { path } => self.check_path(path, false),
            FileOp::Rename { from, to } | FileOp::Move { from, to } => {
                let d1 = self.check_path(from, false);
                if matches!(d1, GuardDecision::Denied { .. }) {
                    return d1;
                }
                let d2 = self.check_path(to, false);
                if matches!(d2, GuardDecision::Denied { .. }) {
                    return d2;
                }
                match (d1, d2) {
                    (GuardDecision::Allow, GuardDecision::Allow) => GuardDecision::Allow,
                    (GuardDecision::NeedsConfirmation { reason }, _)
                    | (_, GuardDecision::NeedsConfirmation { reason }) => {
                        GuardDecision::NeedsConfirmation { reason }
                    }
                    _ => unreachable!(),
                }
            }
            FileOp::Quarantine { from, quarantine_root } => {
                let d1 = self.check_path(from, true);
                if matches!(d1, GuardDecision::Denied { .. }) {
                    return d1;
                }
                let d2 = self.check_path(quarantine_root, true);
                if matches!(d2, GuardDecision::Denied { .. }) {
                    return d2;
                }
                GuardDecision::NeedsConfirmation {
                    reason: "移入隔离区需要用户显式确认。".into(),
                }
            }
        }
    }

    pub fn check_path(&self, path: &Path, _is_quarantine: bool) -> GuardDecision {
        if has_parent_traversal(path) {
            return GuardDecision::Denied {
                reason: "检测到路径穿越 (..)，已拒绝。".into(),
            };
        }
        if is_windows_device_path(path) {
            return GuardDecision::Denied {
                reason: "检测到设备或保留路径，已拒绝。".into(),
            };
        }
        if is_system_dir(path) {
            return GuardDecision::Denied {
                reason: "禁止访问系统目录。".into(),
            };
        }
        if path_contains_symlink_escape(path, &self.allowlist_roots) {
            return GuardDecision::Denied {
                reason: "检测到符号链接或联接逃逸，已拒绝。".into(),
            };
        }
        let Some(canon) = canonicalize_best_effort(path) else {
            return GuardDecision::NeedsConfirmation {
                reason: "目标路径无法解析为受信任目录。".into(),
            };
        };
        if is_system_dir(&canon) {
            return GuardDecision::Denied {
                reason: "解析后的目标位于系统目录，已拒绝。".into(),
            };
        }
        if self.allowlist_roots.iter().any(|root| is_within_root(&canon, root)) {
            GuardDecision::Allow
        } else {
            GuardDecision::NeedsConfirmation {
                reason: format!("路径位于白名单目录之外: {}", path.display()),
            }
        }
    }
}

pub fn has_parent_traversal(path: &Path) -> bool {
    path.components().any(|c| matches!(c, Component::ParentDir))
        || path
            .to_string_lossy()
            .split(['/', '\\'])
            .any(|seg| seg == "..")
}

pub fn is_windows_device_path(path: &Path) -> bool {
    let s = path.to_string_lossy();
    let lower = s.to_ascii_lowercase();
    if lower.starts_with(r"\\.\")
        || lower.starts_with(r"\\?\")
        || lower.starts_with("//./")
        || lower.starts_with("//?/")
    {
        return true;
    }
    for comp in path.components() {
        if let Component::Normal(os) = comp {
            let name = os.to_string_lossy();
            let stem = name.split('.').next().unwrap_or("").to_ascii_uppercase();
            if matches!(
                stem.as_str(),
                "CON" | "PRN" | "AUX" | "NUL"
                    | "COM1" | "COM2" | "COM3" | "COM4" | "COM5" | "COM6" | "COM7" | "COM8" | "COM9"
                    | "LPT1" | "LPT2" | "LPT3" | "LPT4" | "LPT5" | "LPT6" | "LPT7" | "LPT8" | "LPT9"
            ) {
                return true;
            }
        }
    }
    false
}

pub fn is_system_dir(path: &Path) -> bool {
    let norm = strip_extended_prefix(&path.to_string_lossy())
        .replace('/', "\\")
        .to_ascii_lowercase();
    for prefix in [
        r"c:\windows",
        r"c:\program files",
        r"c:\program files (x86)",
        r"c:\programdata",
        r"c:\system volume information",
    ] {
        if norm == prefix || norm.starts_with(&format!(r"{prefix}\")) {
            return true;
        }
    }
    let posix = path.to_string_lossy().replace('\\', "/").to_ascii_lowercase();
    for prefix in ["/etc", "/usr", "/bin", "/sbin", "/system"] {
        if posix == prefix || posix.starts_with(&format!("{prefix}/")) {
            return true;
        }
    }
    false
}

fn path_contains_symlink_escape(path: &Path, roots: &[PathBuf]) -> bool {
    let mut cur = path.to_path_buf();
    loop {
        if let Ok(meta) = fs::symlink_metadata(&cur) {
            if meta.file_type().is_symlink() {
                let Ok(resolved) = fs::canonicalize(&cur) else {
                    return true;
                };
                let stripped = PathBuf::from(strip_extended_prefix(&resolved.to_string_lossy()));
                if !roots.iter().any(|root| is_within_root(&stripped, root)) {
                    return true;
                }
            }
        }
        if !cur.pop() {
            break;
        }
    }
    false
}

pub fn canonicalize_best_effort(path: &Path) -> Option<PathBuf> {
    if path.exists() {
        let canon = fs::canonicalize(path).ok()?;
        return Some(PathBuf::from(strip_extended_prefix(&canon.to_string_lossy())));
    }
    let mut tail = Vec::new();
    let mut cur = path.to_path_buf();
    while !cur.exists() {
        let name = cur.file_name()?.to_os_string();
        tail.push(name);
        if !cur.pop() {
            return None;
        }
    }
    let mut base = PathBuf::from(strip_extended_prefix(&fs::canonicalize(&cur).ok()?.to_string_lossy()));
    for part in tail.into_iter().rev() {
        base.push(part);
    }
    Some(base)
}

fn strip_extended_prefix(s: &str) -> &str {
    s.strip_prefix(r"\\?\")
        .or_else(|| s.strip_prefix("//?/"))
        .unwrap_or(s)
}

pub fn is_within_root(path: &Path, root: &Path) -> bool {
    let p = strip_extended_prefix(&path.to_string_lossy())
        .replace('/', "\\")
        .trim_end_matches('\\')
        .to_ascii_lowercase();
    let r = strip_extended_prefix(&root.to_string_lossy())
        .replace('/', "\\")
        .trim_end_matches('\\')
        .to_ascii_lowercase();
    p == r || p.starts_with(&format!(r"{r}\"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "aqua-policy-{tag}-{}",
            SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn allows_inside_allowlist_and_blocks_traversal_device_system_and_hard_delete() {
        let allow = temp_dir("allow");
        let outside = temp_dir("outside");
        let guard = PolicyGuard::new(vec![allow.clone()]).unwrap();

        let src = allow.join("note.md");
        let dst = allow.join("notes").join("note.md");
        fs::write(&src, "hi").unwrap();

        assert_eq!(guard.evaluate(&FileOp::Move { from: src.clone(), to: dst }), GuardDecision::Allow);
        assert!(matches!(
            guard.evaluate(&FileOp::HardDelete { path: src.clone() }),
            GuardDecision::Denied { .. }
        ));
        assert!(matches!(
            guard.evaluate(&FileOp::Read { path: allow.join("..").join("secret.txt") }),
            GuardDecision::Denied { .. }
        ));
        assert!(matches!(
            guard.evaluate(&FileOp::Read { path: PathBuf::from(r"\\.\PhysicalDrive0") }),
            GuardDecision::Denied { .. }
        ));
        assert!(matches!(
            guard.evaluate(&FileOp::Read { path: allow.join("CON.txt") }),
            GuardDecision::Denied { .. }
        ));
        assert!(matches!(
            guard.evaluate(&FileOp::Read { path: PathBuf::from(r"C:\Windows\System32\drivers\etc\hosts") }),
            GuardDecision::Denied { .. }
        ));
        assert!(matches!(
            guard.evaluate(&FileOp::Move { from: src.clone(), to: outside.join("moved.md") }),
            GuardDecision::NeedsConfirmation { .. }
        ));
        assert!(matches!(
            guard.evaluate(&FileOp::Quarantine {
                from: src,
                quarantine_root: allow.join(".quarantine"),
            }),
            GuardDecision::NeedsConfirmation { .. }
        ));
        assert_eq!(
            guard.request_widen_allowlist(CallerKind::Model, &outside),
            Err(GuardError::SelfEscalationForbidden)
        );
        assert_eq!(
            guard.request_widen_allowlist(CallerKind::Plugin, &outside),
            Err(GuardError::SelfEscalationForbidden)
        );

        let _ = fs::remove_dir_all(allow);
        let _ = fs::remove_dir_all(outside);
    }

    #[cfg(windows)]
    #[test]
    fn symlink_escape_outside_allowlist_is_denied() {
        let allow = temp_dir("sym-allow");
        let outside = temp_dir("sym-outside");
        let target = outside.join("secret.txt");
        fs::write(&target, "top-secret").unwrap();
        let link = allow.join("escape_link.txt");
        // Try file symlink; skip cleanly if Windows lacks SeCreateSymbolicLinkPrivilege.
        if std::os::windows::fs::symlink_file(&target, &link).is_ok() {
            let guard = PolicyGuard::new(vec![allow.clone()]).unwrap();
            assert!(matches!(
                guard.evaluate(&FileOp::Read { path: link }),
                GuardDecision::Denied { .. }
            ));
        }
        let _ = fs::remove_dir_all(allow);
        let _ = fs::remove_dir_all(outside);
    }
}
