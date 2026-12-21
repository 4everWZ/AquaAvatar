//! Embodied "小肚子" holding queue — single shared domain service for Desktop drop
//! and IM attachment ingestion, sandboxed organization planning, and atomic execution
//! backed by `UndoLedger`.
//!
//! Invariants:
//! - `ingest()` records metadata and lightweight preview hash ONLY (never moves/deletes originals).
//! - `plan_organize()` validates every op through `PolicyGuard`.
//! - `execute_plan()` atomically executes inside allowlist, rolls back already-moved files on
//!   mid-batch error, and records a reversible batch in `UndoLedger`.

use crate::{
    policy_guard::{FileOp, GuardDecision, PolicyGuard},
    undo_ledger::{preview_file_hash, UndoBatch, UndoLedger, UndoOp},
};
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeSet,
    fs,
    path::{Path, PathBuf},
};

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum IngestSource {
    DesktopDrop,
    ImAttachment { channel: String, sender_id: String },
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct StomachItem {
    pub item_id: String,
    pub original_path: PathBuf,
    pub file_name: String,
    pub byte_len: u64,
    pub preview_hash: String,
    pub mime_hint: &'static str,
    pub source: IngestSource,
    pub ingested_at: u64,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum PlanStatus {
    ReadyToExecute,
    NeedsConfirmation { reasons: Vec<String> },
    Rejected { reasons: Vec<String> },
    Executed { batch_id: String },
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OrganizePlan {
    pub plan_id: String,
    pub instruction: String,
    pub ops: Vec<FileOp>,
    pub status: PlanStatus,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ExecutionReceipt {
    pub plan_id: String,
    pub batch_id: String,
    pub executed_count: usize,
    pub undo_recorded: bool,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum StomachError {
    ItemNotFound(String),
    PlanNotFound(String),
    PlanRejected(Vec<String>),
    ConfirmationRequired(Vec<String>),
    AlreadyExecuted(String),
    ExecutionFailed(String),
    UndoLedgerError(String),
    Io(String),
}

pub struct StomachQueue {
    items: Vec<StomachItem>,
    plans: Vec<OrganizePlan>,
    next_item_seq: u64,
    next_plan_seq: u64,
}

impl Default for StomachQueue {
    fn default() -> Self {
        Self::new()
    }
}

impl StomachQueue {
    pub fn new() -> Self {
        Self {
            items: Vec::new(),
            plans: Vec::new(),
            next_item_seq: 1,
            next_plan_seq: 1,
        }
    }

    pub fn items(&self) -> &[StomachItem] {
        &self.items
    }

    /// Return a staged item only. Never execute or reverse a filesystem operation.
    pub fn release(&mut self, id: &str) -> Result<StomachItem, StomachError> {
        let index = self.items.iter().position(|item| item.item_id == id)
            .ok_or_else(|| StomachError::ItemNotFound(id.to_owned()))?;
        let item = self.items.remove(index);
        // Releasing a source also withdraws any unexecuted plan that relied on it.
        for plan in &mut self.plans {
            if matches!(plan.status, PlanStatus::ReadyToExecute | PlanStatus::NeedsConfirmation { .. })
                && plan.ops.iter().any(|op| match op {
                    FileOp::Read { path } | FileOp::HardDelete { path } => path == &item.original_path,
                    FileOp::Move { from, .. } | FileOp::Rename { from, .. }
                    | FileOp::Quarantine { from, .. } => from == &item.original_path,
                })
            {
                plan.status = PlanStatus::Rejected { reasons: vec!["暂存项已退回".into()] };
            }
        }
        Ok(item)
    }

    pub fn plan(&self, plan_id: &str) -> Option<&OrganizePlan> {
        self.plans.iter().find(|p| p.plan_id == plan_id)
    }

    /// Records metadata and lightweight preview hash ONLY. Never moves/deletes originals.
    pub fn ingest(
        &mut self,
        paths: &[PathBuf],
        source: IngestSource,
        now: u64,
    ) -> Result<Vec<StomachItem>, StomachError> {
        let mut added = Vec::with_capacity(paths.len());
        for path in paths {
            let meta = fs::metadata(path).map_err(|e| StomachError::Io(e.to_string()))?;
            let preview_hash = preview_file_hash(path).map_err(StomachError::Io)?;
            let file_name = path
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_default();
            let item = StomachItem {
                item_id: format!("stomach-{}", self.next_item_seq + added.len() as u64),
                original_path: path.clone(),
                mime_hint: guess_mime_hint(path),
                file_name,
                byte_len: meta.len(),
                preview_hash,
                source: source.clone(),
                ingested_at: now,
            };
            added.push(item);
        }
        self.next_item_seq += added.len() as u64;
        self.items.extend_from_slice(&added);
        Ok(added)
    }

    /// Validates proposed organization ops through `PolicyGuard` and conflict checks.
    pub fn plan_organize(
        &mut self,
        instruction: impl Into<String>,
        proposed_ops: Vec<FileOp>,
        guard: &PolicyGuard,
    ) -> OrganizePlan {
        let mut denied_reasons = Vec::new();
        let mut confirm_reasons = Vec::new();
        let mut seen_dests: BTreeSet<String> = BTreeSet::new();

        for op in &proposed_ops {
            match guard.evaluate(op) {
                GuardDecision::Allow => {}
                GuardDecision::NeedsConfirmation { reason } => confirm_reasons.push(reason),
                GuardDecision::Denied { reason } => denied_reasons.push(reason),
            }
            if let FileOp::Rename { to, .. } | FileOp::Move { to, .. } = op {
                let key = to.to_string_lossy().to_ascii_lowercase();
                if !seen_dests.insert(key) {
                    confirm_reasons.push(format!("多个操作指向同一目标路径: {}", to.display()));
                }
                if to.exists() {
                    confirm_reasons.push(format!("目标文件已存在，需要确认: {}", to.display()));
                }
            }
        }

        let status = if !denied_reasons.is_empty() {
            PlanStatus::Rejected { reasons: denied_reasons }
        } else if !confirm_reasons.is_empty() {
            PlanStatus::NeedsConfirmation { reasons: confirm_reasons }
        } else {
            PlanStatus::ReadyToExecute
        };

        let plan = OrganizePlan {
            plan_id: format!("plan-{}", self.next_plan_seq),
            instruction: instruction.into(),
            ops: proposed_ops,
            status,
        };
        self.next_plan_seq += 1;
        self.plans.push(plan.clone());
        plan
    }

    /// Executes a validated plan atomically inside the allowlist, rolling back already-moved
    /// files on any mid-batch failure, and appends a reversible batch to `UndoLedger`.
    pub fn execute_plan(
        &mut self,
        plan_id: &str,
        confirmed: bool,
        guard: &PolicyGuard,
        undo_ledger: &mut UndoLedger,
        now: u64,
    ) -> Result<ExecutionReceipt, StomachError> {
        let Some(idx) = self.plans.iter().position(|p| p.plan_id == plan_id) else {
            return Err(StomachError::PlanNotFound(plan_id.to_owned()));
        };
        let plan = self.plans[idx].clone();
        match &plan.status {
            PlanStatus::Rejected { reasons } => {
                return Err(StomachError::PlanRejected(reasons.clone()));
            }
            PlanStatus::NeedsConfirmation { reasons } if !confirmed => {
                return Err(StomachError::ConfirmationRequired(reasons.clone()));
            }
            PlanStatus::Executed { .. } => {
                return Err(StomachError::AlreadyExecuted(plan_id.to_owned()));
            }
            _ => {}
        }

        // Re-verify every op right before execution (TOCTOU defense).
        for op in &plan.ops {
            if let GuardDecision::Denied { reason } = guard.evaluate(op) {
                return Err(StomachError::PlanRejected(vec![reason]));
            }
        }

        let mut executed_ops: Vec<UndoOp> = Vec::new();
        let mut digested_sources: BTreeSet<PathBuf> = BTreeSet::new();

        for op in &plan.ops {
            let step_res: Result<Option<(UndoOp, PathBuf)>, String> = match op {
                FileOp::Read { .. } => Ok(None),
                FileOp::HardDelete { .. } => Err("硬删除已永久禁用".into()),
                FileOp::Rename { from, to } | FileOp::Move { from, to } => {
                    execute_move(from, to, false).map(|u| Some((u, from.clone())))
                }
                FileOp::Quarantine { from, quarantine_root } => {
                    if !confirmed {
                        Err("移入隔离区需要用户显式确认".into())
                    } else if let Some(name) = from.file_name() {
                        let to = quarantine_root.join(name);
                        execute_move(from, &to, true).map(|u| Some((u, from.clone())))
                    } else {
                        Err("invalid source file name".into())
                    }
                }
            };
            match step_res {
                Ok(Some((undo_op, orig))) => {
                    executed_ops.push(undo_op);
                    digested_sources.insert(orig);
                }
                Ok(None) => {}
                Err(err) => {
                    // Roll back every completed move in reverse order.
                    rollback(&executed_ops)?;
                    return Err(StomachError::ExecutionFailed(err));
                }
            }
        }

        let batch_id = format!("undo-{plan_id}-{now}");
        let count = executed_ops.len();
        if let Err(error) = undo_ledger.record_batch(UndoBatch {
                batch_id: batch_id.clone(),
                label: plan.instruction,
                created_at: now,
                ops: executed_ops.clone(),
                undone: false,
                restored: Vec::new(),
            }) {
            rollback(&executed_ops)?;
            return Err(StomachError::UndoLedgerError(format!("{error:?}")));
        }

        self.plans[idx].status = PlanStatus::Executed { batch_id: batch_id.clone() };
        self.items.retain(|item| !digested_sources.contains(&item.original_path));

        Ok(ExecutionReceipt {
            plan_id: plan_id.to_owned(),
            batch_id,
            executed_count: count,
            undo_recorded: true,
        })
    }
}

fn rollback(ops: &[UndoOp]) -> Result<(), StomachError> {
    let mut failed = 0;
    for done in ops.iter().rev() {
        if done.from.exists() || fs::rename(&done.to, &done.from).is_err() {
            failed += 1;
        }
    }
    if failed > 0 {
        return Err(StomachError::ExecutionFailed(format!("{failed} 个文件回滚失败，请核对原位置和目标位置")));
    }
    Ok(())
}

fn execute_move(from: &Path, to: &Path, is_quarantine: bool) -> Result<UndoOp, String> {
    if !from.exists() {
        return Err(format!("源文件不存在: {}", from.display()));
    }
    if to.exists() {
        return Err(format!("目标文件已存在，拒绝覆盖: {}", to.display()));
    }
    if let Some(parent) = to.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::rename(from, to).map_err(|e| e.to_string())?;
    let hash = preview_file_hash(to).ok();
    Ok(UndoOp {
        from: from.to_path_buf(),
        to: to.to_path_buf(),
        post_move_hash: hash,
        is_quarantine,
    })
}

fn guess_mime_hint(path: &Path) -> &'static str {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    match ext.as_str() {
        "md" | "txt" => "text/plain",
        "json" => "application/json",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "pdf" => "application/pdf",
        "doc" | "docx" => "application/msword",
        _ => "application/octet-stream",
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "aqua-stomach-{tag}-{}",
            SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn ingest_never_mutates_originals_and_organize_round_trips_with_spit_undo() {
        let dir = temp_dir("roundtrip");
        let f1 = dir.join("draft.md");
        let f2 = dir.join("photo.png");
        fs::write(&f1, "# 文档草稿").unwrap();
        fs::write(&f2, b"\x89PNGfakecontent").unwrap();

        let guard = PolicyGuard::new(vec![dir.clone()]).unwrap();
        let mut stomach = StomachQueue::new();
        let mut undo = UndoLedger::in_memory();

        let ingested = stomach
            .ingest(
                &[f1.clone(), f2.clone()],
                IngestSource::ImAttachment { channel: "telegram".into(), sender_id: "owner-1".into() },
                1_000,
            )
            .unwrap();
        assert_eq!(ingested.len(), 2);
        // Originals remain untouched during ingest.
        assert!(f1.exists() && f2.exists());

        let dst1 = dir.join("docs").join("draft.md");
        let dst2 = dir.join("images").join("photo.png");
        let plan = stomach.plan_organize(
            "按类型归档",
            vec![
                FileOp::Move { from: f1.clone(), to: dst1.clone() },
                FileOp::Move { from: f2.clone(), to: dst2.clone() },
            ],
            &guard,
        );
        assert_eq!(plan.status, PlanStatus::ReadyToExecute);

        let receipt = stomach.execute_plan(&plan.plan_id, false, &guard, &mut undo, 1_001).unwrap();
        assert_eq!(receipt.executed_count, 2);
        assert!(dst1.exists() && dst2.exists());
        assert!(!f1.exists() && !f2.exists());
        assert!(stomach.items().is_empty());

        // Spit-out undo restores both files atomically in LIFO order.
        let report = undo.spit_out_undo(&receipt.batch_id).unwrap();
        assert!(report.fully_restored);
        assert!(f1.exists() && f2.exists());
        assert!(!dst1.exists() && !dst2.exists());

        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn outside_allowlist_needs_confirmation_and_hard_delete_is_rejected() {
        let allow = temp_dir("guard-allow");
        let outside = temp_dir("guard-outside");
        let f = allow.join("a.txt");
        fs::write(&f, "hello").unwrap();

        let guard = PolicyGuard::new(vec![allow.clone()]).unwrap();
        let mut stomach = StomachQueue::new();
        let mut undo = UndoLedger::in_memory();

        let bad_plan = stomach.plan_organize(
            "删除文件",
            vec![FileOp::HardDelete { path: f.clone() }],
            &guard,
        );
        assert!(matches!(bad_plan.status, PlanStatus::Rejected { .. }));
        assert!(matches!(
            stomach.execute_plan(&bad_plan.plan_id, true, &guard, &mut undo, 10),
            Err(StomachError::PlanRejected(_))
        ));

        let outside_plan = stomach.plan_organize(
            "移出白名单",
            vec![FileOp::Move { from: f.clone(), to: outside.join("a.txt") }],
            &guard,
        );
        assert!(matches!(outside_plan.status, PlanStatus::NeedsConfirmation { .. }));
        assert!(matches!(
            stomach.execute_plan(&outside_plan.plan_id, false, &guard, &mut undo, 11),
            Err(StomachError::ConfirmationRequired(_))
        ));

        let _ = fs::remove_dir_all(allow);
        let _ = fs::remove_dir_all(outside);
    }
}
