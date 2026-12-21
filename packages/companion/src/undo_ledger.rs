//! Persistent reversible batch ledger (`spit_out_undo(batch_id)`).
//!
//! Guarantees:
//! - Reverses operations in strict LIFO order.
//! - Verifies target integrity (content preview hash) before moving back.
//! - Never overwrites an unrelated file sitting at the original source path.
//! - Reports partial conflicts safely so the user can inspect or retry.

use crate::memory_store::fnv1a_64;
use serde::{Deserialize, Serialize};
use std::{
    fs::{self, File},
    io::{Read, Write},
    path::{Path, PathBuf},
};

const PREVIEW_HASH_LIMIT: usize = 64 * 1024;

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct UndoOp {
    pub from: PathBuf,
    pub to: PathBuf,
    pub post_move_hash: Option<String>,
    #[serde(default)]
    pub is_quarantine: bool,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct UndoBatch {
    pub batch_id: String,
    pub label: String,
    pub created_at: u64,
    pub ops: Vec<UndoOp>,
    #[serde(default)]
    pub undone: bool,
    /// Original operation indices already restored by a partially successful undo.
    #[serde(default)]
    pub restored: Vec<usize>,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum UndoConflictKind {
    MissingTarget,
    TargetModified,
    SourceOccupied,
    IoError(String),
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct UndoConflict {
    pub from: PathBuf,
    pub to: PathBuf,
    pub kind: UndoConflictKind,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct UndoReport {
    pub batch_id: String,
    pub restored_in_order: Vec<PathBuf>,
    pub conflicts: Vec<UndoConflict>,
    pub fully_restored: bool,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum UndoError {
    BatchNotFound(String),
    AlreadyUndone(String),
    Io(String),
}

impl From<std::io::Error> for UndoError {
    fn from(err: std::io::Error) -> Self {
        Self::Io(err.to_string())
    }
}

pub struct UndoLedger {
    path: Option<PathBuf>,
    batches: Vec<UndoBatch>,
}

impl UndoLedger {
    pub fn in_memory() -> Self {
        Self {
            path: None,
            batches: Vec::new(),
        }
    }

    pub fn at_path(path: PathBuf) -> Result<Self, UndoError> {
        let mut ledger = Self {
            path: Some(path),
            batches: Vec::new(),
        };
        ledger.load()?;
        Ok(ledger)
    }

    fn load(&mut self) -> Result<(), UndoError> {
        let Some(path) = self.path.as_ref() else { return Ok(()); };
        if !path.exists() {
            return Ok(());
        }
        let raw = fs::read(path)?;
        self.batches = serde_json::from_slice(&raw).map_err(|e| UndoError::Io(e.to_string()))?;
        Ok(())
    }

    fn save(&self) -> Result<(), UndoError> {
        let Some(path) = self.path.as_ref() else { return Ok(()); };
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        let bytes = serde_json::to_vec(&self.batches).map_err(|e| UndoError::Io(e.to_string()))?;
        let tmp = path.with_extension("json.tmp");
        {
            let mut file = File::create(&tmp)?;
            file.write_all(&bytes)?;
            file.sync_all()?;
        }
        fs::rename(&tmp, path)?;
        Ok(())
    }

    pub fn record_batch(&mut self, batch: UndoBatch) -> Result<(), UndoError> {
        self.batches.push(batch);
        if let Err(error) = self.save() {
            self.batches.pop();
            return Err(error);
        }
        Ok(())
    }

    pub fn batches(&self) -> &[UndoBatch] {
        &self.batches
    }

    pub fn get(&self, batch_id: &str) -> Option<&UndoBatch> {
        self.batches.iter().find(|b| b.batch_id == batch_id)
    }

    /// Reverses operations in strict LIFO order, verifying target integrity and refusing
    /// to overwrite unrelated files occupying the original source path.
    pub fn spit_out_undo(&mut self, batch_id: &str) -> Result<UndoReport, UndoError> {
        let Some(idx) = self.batches.iter().position(|b| b.batch_id == batch_id) else {
            return Err(UndoError::BatchNotFound(batch_id.to_owned()));
        };
        if self.batches[idx].undone {
            return Err(UndoError::AlreadyUndone(batch_id.to_owned()));
        }

        let ops = self.batches[idx].ops.clone();
        let mut restored_in_order = Vec::new();
        let mut conflicts = Vec::new();

        for (index, op) in ops.into_iter().enumerate().rev() {
            if self.batches[idx].restored.contains(&index) {
                continue;
            }
            if !op.to.exists() {
                conflicts.push(UndoConflict {
                    from: op.from,
                    to: op.to,
                    kind: UndoConflictKind::MissingTarget,
                });
                continue;
            }
            if let Some(expected_hash) = op.post_move_hash.as_deref() {
                match preview_file_hash(&op.to) {
                    Ok(actual) if actual == expected_hash => {}
                    Ok(_) => {
                        conflicts.push(UndoConflict {
                            from: op.from,
                            to: op.to,
                            kind: UndoConflictKind::TargetModified,
                        });
                        continue;
                    }
                    Err(e) => {
                        conflicts.push(UndoConflict {
                            from: op.from,
                            to: op.to,
                            kind: UndoConflictKind::IoError(e),
                        });
                        continue;
                    }
                }
            }
            if op.from.exists() {
                conflicts.push(UndoConflict {
                    from: op.from,
                    to: op.to,
                    kind: UndoConflictKind::SourceOccupied,
                });
                continue;
            }
            if let Some(parent) = op.from.parent() {
                if let Err(e) = fs::create_dir_all(parent) {
                    conflicts.push(UndoConflict {
                        from: op.from,
                        to: op.to,
                        kind: UndoConflictKind::IoError(e.to_string()),
                    });
                    continue;
                }
            }
            match fs::rename(&op.to, &op.from) {
                Ok(()) => {
                    self.batches[idx].restored.push(index);
                    restored_in_order.push(op.from);
                }
                Err(e) => conflicts.push(UndoConflict {
                    from: op.from,
                    to: op.to,
                    kind: UndoConflictKind::IoError(e.to_string()),
                }),
            }
        }

        let fully_restored = conflicts.is_empty();
        if fully_restored {
            self.batches[idx].undone = true;
        }
        self.save()?;
        Ok(UndoReport {
            batch_id: batch_id.to_owned(),
            restored_in_order,
            conflicts,
            fully_restored,
        })
    }
}

/// Computes a lightweight FNV-1a 64-bit preview hash (reads at most the first 64 KB).
pub fn preview_file_hash(path: &Path) -> Result<String, String> {
    let mut file = File::open(path).map_err(|e| e.to_string())?;
    let mut buf = vec![0u8; PREVIEW_HASH_LIMIT];
    let n = file.read(&mut buf).map_err(|e| e.to_string())?;
    Ok(format!("{:016x}", fnv1a_64(&buf[..n])))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "aqua-undo-{tag}-{}",
            SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn spit_out_undo_reverses_lifo_and_persists_state() {
        let dir = temp_dir("lifo");
        let ledger_path = dir.join("ledger.json");
        let a_src = dir.join("a.txt");
        let a_dst = dir.join("sorted").join("a.txt");
        let b_src = dir.join("b.txt");
        let b_dst = dir.join("sorted").join("b.txt");
        fs::create_dir_all(dir.join("sorted")).unwrap();
        fs::write(&a_dst, "alpha").unwrap();
        fs::write(&b_dst, "beta").unwrap();

        let mut ledger = UndoLedger::at_path(ledger_path.clone()).unwrap();
        ledger
            .record_batch(UndoBatch {
                batch_id: "batch-1".into(),
                label: "整理两份笔记".into(),
                created_at: 100,
                ops: vec![
                    UndoOp {
                        from: a_src.clone(),
                        to: a_dst.clone(),
                        post_move_hash: Some(preview_file_hash(&a_dst).unwrap()),
                        is_quarantine: false,
                    },
                    UndoOp {
                        from: b_src.clone(),
                        to: b_dst.clone(),
                        post_move_hash: Some(preview_file_hash(&b_dst).unwrap()),
                        is_quarantine: false,
                    },
                ],
                undone: false,
                restored: Vec::new(),
            })
            .unwrap();

        // Reopen from disk and undo.
        let mut reopened = UndoLedger::at_path(ledger_path).unwrap();
        let report = reopened.spit_out_undo("batch-1").unwrap();
        assert!(report.fully_restored);
        assert_eq!(report.restored_in_order, vec![b_src.clone(), a_src.clone()]);
        assert!(a_src.exists() && b_src.exists());
        assert!(!a_dst.exists() && !b_dst.exists());
        assert_eq!(reopened.spit_out_undo("batch-1"), Err(UndoError::AlreadyUndone("batch-1".into())));

        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn spit_out_undo_reports_partial_conflicts_without_overwriting_unrelated_files() {
        let dir = temp_dir("conflict");
        let a_src = dir.join("a.txt");
        let a_dst = dir.join("moved_a.txt");
        let b_src = dir.join("b.txt");
        let b_dst = dir.join("moved_b.txt");
        fs::write(&a_dst, "original-a").unwrap();
        fs::write(&b_dst, "original-b").unwrap();

        let hash_a = preview_file_hash(&a_dst).unwrap();
        let hash_b = preview_file_hash(&b_dst).unwrap();

        // Simulate unrelated file appearing at a_src AND external edit to b_dst.
        fs::write(&a_src, "unrelated-new-file").unwrap();
        fs::write(&b_dst, "externally-modified-b").unwrap();

        let mut ledger = UndoLedger::in_memory();
        ledger
            .record_batch(UndoBatch {
                batch_id: "b2".into(),
                label: "冲突测试".into(),
                created_at: 200,
                ops: vec![
                    UndoOp { from: a_src.clone(), to: a_dst.clone(), post_move_hash: Some(hash_a), is_quarantine: false },
                    UndoOp { from: b_src.clone(), to: b_dst.clone(), post_move_hash: Some(hash_b), is_quarantine: false },
                ],
                undone: false,
                restored: Vec::new(),
            })
            .unwrap();

        let report = ledger.spit_out_undo("b2").unwrap();
        assert!(!report.fully_restored);
        assert_eq!(report.conflicts.len(), 2);
        assert_eq!(fs::read_to_string(&a_src).unwrap(), "unrelated-new-file");
        assert_eq!(fs::read_to_string(&b_dst).unwrap(), "externally-modified-b");
        assert!(!ledger.get("b2").unwrap().undone);

        fs::write(&b_dst, "original-b").unwrap();
        let partial = ledger.spit_out_undo("b2").unwrap();
        assert_eq!(partial.restored_in_order, vec![b_src.clone()]);
        assert!(!partial.fully_restored);
        fs::remove_file(&a_src).unwrap();
        let retry = ledger.spit_out_undo("b2").unwrap();
        assert_eq!(retry.restored_in_order, vec![a_src]);
        assert!(retry.fully_restored);

        let _ = fs::remove_dir_all(dir);
    }
}
