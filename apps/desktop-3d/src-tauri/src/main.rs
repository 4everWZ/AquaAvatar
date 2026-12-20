//! Tauri 2 desktop pet host skeleton wiring `aqua-companion` as the single source of truth.
//!
//! Default build compiles offline against `aqua-companion` only (no Tauri crates required).
//! Enable `--features desktop-tauri` to mount the full Tauri 2 transparent frameless window shell.

use aqua_companion::{
    care_perception::{AppCategory, CareConfig, CareEvent, CarePerception, CareSignal},
    chat::Chat,
    chat_store::ChatStore,
    life::now_unix_secs,
    policy_guard::{FileOp, PolicyGuard},
    stomach::{ExecutionReceipt, IngestSource, PlanStatus, StomachItem, StomachQueue},
    undo_ledger::{UndoConflict, UndoLedger, UndoReport},
};
use serde::{Deserialize, Serialize};
use std::{
    path::PathBuf,
    sync::{Arc, Mutex},
};

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum HostAvatarMode {
    DesktopCutout,
    AquaSpace,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct StomachPlanRequest {
    pub instruction: String,
    pub ops: Vec<FileOp>,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct StomachPlanResponse {
    pub plan_id: String,
    /// "ready_to_execute" | "needs_confirmation" | "rejected" | "executed"
    pub status: String,
    pub reasons: Vec<String>,
    pub op_count: usize,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct StomachExecuteResponse {
    pub plan_id: String,
    pub batch_id: String,
    pub executed_count: usize,
    pub undo_recorded: bool,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct StomachUndoResponse {
    pub batch_id: String,
    pub restored_paths: Vec<PathBuf>,
    pub conflict_count: usize,
    pub fully_restored: bool,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct CareSignalInput {
    pub app_category: AppCategory,
    pub continuous_typing_secs: u64,
    pub dnd_active: bool,
    pub fullscreen_active: bool,
    pub privacy_paused: bool,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct CareSignalResponse {
    pub emit_doc_sneak: bool,
    pub event: Option<String>,
    pub motion_prompt: Option<String>,
    pub gentle_line: Option<String>,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct ToggleModeResponse {
    pub mode: HostAvatarMode,
    pub width: u32,
    pub height: u32,
    pub stomach_count: usize,
}

pub struct DesktopHostState {
    pub chat: Chat,
    pub mode: Mutex<HostAvatarMode>,
    pub click_through: Mutex<bool>,
    pub policy_guard: PolicyGuard,
    pub stomach: Mutex<StomachQueue>,
    pub undo_ledger: Mutex<UndoLedger>,
    pub care: Mutex<CarePerception>,
}

fn map_plan_status(status: &PlanStatus) -> (&'static str, Vec<String>) {
    match status {
        PlanStatus::ReadyToExecute => ("ready_to_execute", Vec::new()),
        PlanStatus::NeedsConfirmation { reasons } => ("needs_confirmation", reasons.clone()),
        PlanStatus::Rejected { reasons } => ("rejected", reasons.clone()),
        PlanStatus::Executed { batch_id } => ("executed", vec![batch_id.clone()]),
    }
}

fn map_undo_report(report: UndoReport) -> StomachUndoResponse {
    let conflicts: Vec<UndoConflict> = report.conflicts;
    StomachUndoResponse {
        batch_id: report.batch_id,
        restored_paths: report.restored_in_order,
        conflict_count: conflicts.len(),
        fully_restored: report.fully_restored,
    }
}

fn map_receipt(receipt: ExecutionReceipt) -> StomachExecuteResponse {
    StomachExecuteResponse {
        plan_id: receipt.plan_id,
        batch_id: receipt.batch_id,
        executed_count: receipt.executed_count,
        undo_recorded: receipt.undo_recorded,
    }
}

impl DesktopHostState {
    pub fn new_ephemeral() -> Self {
        let guard = PolicyGuard::new(Vec::new()).expect("empty allowlist policy guard is valid");
        Self::with_services(ChatStore::in_memory(), guard, UndoLedger::in_memory())
    }

    pub fn with_services(
        store: ChatStore,
        policy_guard: PolicyGuard,
        undo_ledger: UndoLedger,
    ) -> Self {
        let chat = Chat::new(None, store, true, Arc::new(|_, _| {}));
        Self {
            chat,
            mode: Mutex::new(HostAvatarMode::DesktopCutout),
            click_through: Mutex::new(false),
            policy_guard,
            stomach: Mutex::new(StomachQueue::new()),
            undo_ledger: Mutex::new(undo_ledger),
            care: Mutex::new(CarePerception::new(CareConfig::default())),
        }
    }

    /// Stage dropped file metadata/hash via `aqua_companion::stomach`. Never moves or deletes originals.
    pub fn stomach_ingest(&self, paths: Vec<PathBuf>) -> Result<Vec<StomachItem>, String> {
        let mut stomach = self
            .stomach
            .lock()
            .map_err(|_| "无法访问小肚子暂存队列。".to_owned())?;
        stomach
            .ingest(&paths, IngestSource::DesktopDrop, now_unix_secs())
            .map_err(|e| format!("暂存文件失败: {e:?}"))
    }

    /// Validate proposed organization ops through `PolicyGuard` and conflict checks.
    pub fn stomach_plan_organize(
        &self,
        req: StomachPlanRequest,
    ) -> Result<StomachPlanResponse, String> {
        let mut stomach = self
            .stomach
            .lock()
            .map_err(|_| "无法访问小肚子暂存队列。".to_owned())?;
        let plan = stomach.plan_organize(req.instruction, req.ops, &self.policy_guard);
        let (status, reasons) = map_plan_status(&plan.status);
        Ok(StomachPlanResponse {
            plan_id: plan.plan_id,
            status: status.to_owned(),
            reasons,
            op_count: plan.ops.len(),
        })
    }

    /// Execute a validated plan atomically inside the allowlist and record in `UndoLedger`.
    pub fn stomach_execute_plan(
        &self,
        plan_id: &str,
        confirmed: bool,
    ) -> Result<StomachExecuteResponse, String> {
        let mut stomach = self
            .stomach
            .lock()
            .map_err(|_| "无法访问小肚子暂存队列。".to_owned())?;
        let mut ledger = self
            .undo_ledger
            .lock()
            .map_err(|_| "无法访问撤销账本。".to_owned())?;
        stomach
            .execute_plan(plan_id, confirmed, &self.policy_guard, &mut ledger, now_unix_secs())
            .map(map_receipt)
            .map_err(|e| format!("执行整理计划失败: {e:?}"))
    }

    /// LIFO undo / spit-out via `aqua_companion::undo_ledger`. Defaults to latest un-undone batch.
    pub fn stomach_spit_undo(&self, batch_id: Option<String>) -> Result<StomachUndoResponse, String> {
        let mut ledger = self
            .undo_ledger
            .lock()
            .map_err(|_| "无法访问撤销账本。".to_owned())?;
        let target = match batch_id {
            Some(id) => id,
            None => ledger
                .batches()
                .iter()
                .rev()
                .find(|b| !b.undone)
                .map(|b| b.batch_id.clone())
                .ok_or_else(|| "没有可撤销的整理批次。".to_owned())?,
        };
        ledger
            .spit_out_undo(&target)
            .map(map_undo_report)
            .map_err(|e| format!("撤销失败: {e:?}"))
    }

    /// Non-intrusive care perception tick via `aqua_companion::care_perception`.
    pub fn care_tick(&self, signal: CareSignalInput) -> Result<CareSignalResponse, String> {
        self.care_tick_at(signal, now_unix_secs())
    }

    pub fn care_tick_at(
        &self,
        signal: CareSignalInput,
        now: u64,
    ) -> Result<CareSignalResponse, String> {
        if signal.privacy_paused {
            return Ok(CareSignalResponse {
                emit_doc_sneak: false,
                event: Some("privacy_paused".to_owned()),
                motion_prompt: None,
                gentle_line: None,
            });
        }
        let mut care = self
            .care
            .lock()
            .map_err(|_| "无法访问陪伴感知状态。".to_owned())?;
        let event = care.tick(
            CareSignal {
                foreground_app_category: signal.app_category,
                continuous_typing_secs: signal.continuous_typing_secs,
                dnd_active: signal.dnd_active,
                fullscreen_active: signal.fullscreen_active,
            },
            now,
        );
        Ok(match event {
            Some(CareEvent::DocSneakCare { motion_prompt, gentle_line }) => CareSignalResponse {
                emit_doc_sneak: true,
                event: Some("doc_sneak_care".to_owned()),
                motion_prompt: Some(motion_prompt.to_owned()),
                gentle_line: Some(gentle_line.to_owned()),
            },
            Some(CareEvent::IgnoreTimeoutRetreat { motion_prompt }) => CareSignalResponse {
                emit_doc_sneak: false,
                event: Some("ignore_timeout_retreat".to_owned()),
                motion_prompt: Some(motion_prompt.to_owned()),
                gentle_line: None,
            },
            Some(CareEvent::RetreatToQuiet) => CareSignalResponse {
                emit_doc_sneak: false,
                event: Some("retreat_to_quiet".to_owned()),
                motion_prompt: None,
                gentle_line: None,
            },
            Some(CareEvent::Acknowledged) => CareSignalResponse {
                emit_doc_sneak: false,
                event: Some("acknowledged".to_owned()),
                motion_prompt: None,
                gentle_line: None,
            },
            None => CareSignalResponse {
                emit_doc_sneak: false,
                event: None,
                motion_prompt: None,
                gentle_line: None,
            },
        })
    }

    pub fn chat_send(&self, pet_id: usize, text: String) -> Result<serde_json::Value, String> {
        let snap = self.chat.action(pet_id, "send", &text)?;
        serde_json::to_value(snap).map_err(|e| format!("序列化聊天状态失败: {e}"))
    }

    pub fn set_click_through(&self, enabled: bool) -> Result<bool, String> {
        let mut flag = self
            .click_through
            .lock()
            .map_err(|_| "无法更新穿透状态。".to_owned())?;
        *flag = enabled;
        Ok(*flag)
    }

    pub fn toggle_aqua_space(&self) -> Result<ToggleModeResponse, String> {
        let mut mode = self
            .mode
            .lock()
            .map_err(|_| "无法切换 AquaSpace 模式。".to_owned())?;
        let next = match *mode {
            HostAvatarMode::DesktopCutout => HostAvatarMode::AquaSpace,
            HostAvatarMode::AquaSpace => HostAvatarMode::DesktopCutout,
        };
        *mode = next;
        let (width, height) = match next {
            HostAvatarMode::DesktopCutout => (420, 520),
            HostAvatarMode::AquaSpace => (960, 680),
        };
        let stomach_count = self.stomach.lock().map(|s| s.items().len()).unwrap_or(0);
        Ok(ToggleModeResponse {
            mode: next,
            width,
            height,
            stomach_count,
        })
    }
}

#[cfg(feature = "desktop-tauri")]
mod tauri_ipc {
    use super::*;
    use tauri::{LogicalSize, Size, State, Window};

    #[tauri::command]
    pub fn stomach_ingest(
        state: State<'_, DesktopHostState>,
        paths: Vec<PathBuf>,
    ) -> Result<Vec<StomachItem>, String> {
        state.stomach_ingest(paths)
    }

    #[tauri::command]
    pub fn stomach_plan_organize(
        state: State<'_, DesktopHostState>,
        req: StomachPlanRequest,
    ) -> Result<StomachPlanResponse, String> {
        state.stomach_plan_organize(req)
    }

    #[tauri::command]
    pub fn stomach_execute_plan(
        state: State<'_, DesktopHostState>,
        plan_id: String,
        confirmed: bool,
    ) -> Result<StomachExecuteResponse, String> {
        state.stomach_execute_plan(&plan_id, confirmed)
    }

    #[tauri::command]
    pub fn stomach_spit_undo(
        state: State<'_, DesktopHostState>,
        batch_id: Option<String>,
    ) -> Result<StomachUndoResponse, String> {
        state.stomach_spit_undo(batch_id)
    }

    #[tauri::command]
    pub fn care_tick(
        state: State<'_, DesktopHostState>,
        signal: CareSignalInput,
    ) -> Result<CareSignalResponse, String> {
        state.care_tick(signal)
    }

    #[tauri::command]
    pub fn chat_send(
        state: State<'_, DesktopHostState>,
        pet_id: usize,
        text: String,
    ) -> Result<serde_json::Value, String> {
        state.chat_send(pet_id, text)
    }

    #[tauri::command]
    pub fn set_click_through(
        window: Window,
        state: State<'_, DesktopHostState>,
        enabled: bool,
    ) -> Result<bool, String> {
        let applied = state.set_click_through(enabled)?;
        window
            .set_ignore_cursor_events(applied)
            .map_err(|e| format!("设置鼠标穿透失败: {e}"))?;
        Ok(applied)
    }

    #[tauri::command]
    pub fn toggle_aqua_space(
        window: Window,
        state: State<'_, DesktopHostState>,
    ) -> Result<ToggleModeResponse, String> {
        let res = state.toggle_aqua_space()?;
        window
            .set_size(Size::Logical(LogicalSize {
                width: f64::from(res.width),
                height: f64::from(res.height),
            }))
            .map_err(|e| format!("调整窗口尺寸失败: {e}"))?;
        Ok(res)
    }
}

#[cfg(feature = "desktop-tauri")]
fn main() {
    tauri::Builder::default()
        .manage(DesktopHostState::new_ephemeral())
        .invoke_handler(tauri::generate_handler![
            tauri_ipc::stomach_ingest,
            tauri_ipc::stomach_plan_organize,
            tauri_ipc::stomach_execute_plan,
            tauri_ipc::stomach_spit_undo,
            tauri_ipc::care_tick,
            tauri_ipc::chat_send,
            tauri_ipc::set_click_through,
            tauri_ipc::toggle_aqua_space,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Aqua Desktop 3D");
}

#[cfg(not(feature = "desktop-tauri"))]
fn main() {
    let host = DesktopHostState::new_ephemeral();
    let mode = host.mode.lock().map(|m| *m).unwrap_or(HostAvatarMode::DesktopCutout);
    println!("aqua-desktop-3d core ready (mode={mode:?}, build with --features desktop-tauri for Tauri 2 window)");
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{fs, time::{SystemTime, UNIX_EPOCH}};

    fn temp_dir(label: &str) -> PathBuf {
        let nonce = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let dir = std::env::temp_dir().join(format!("aqua-desktop-3d-{label}-{nonce}"));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn stomach_ingest_plan_execute_spit_undo_and_mode_toggle() {
        let root = temp_dir("stomach");
        let outside = temp_dir("outside");
        let src = root.join("outline.md");
        let dst = root.join("sorted_outline.md");
        let outside_dst = outside.join("escaped.md");
        let original_bytes = b"hello aqua bit-for-bit\n\x00\x01\xff";
        fs::write(&src, original_bytes).unwrap();

        let guard = PolicyGuard::new(vec![root.clone()]).unwrap();
        let host = DesktopHostState::with_services(
            ChatStore::in_memory(),
            guard,
            UndoLedger::in_memory(),
        );

        let staged = host.stomach_ingest(vec![src.clone()]).unwrap();
        assert_eq!(staged.len(), 1);
        assert!(src.exists(), "ingest must never move or delete original file");

        let toggled = host.toggle_aqua_space().unwrap();
        assert_eq!(toggled.mode, HostAvatarMode::AquaSpace);
        assert_eq!(toggled.stomach_count, 1);

        // Hard delete is permanently rejected by PolicyGuard.
        let hard_del = host
            .stomach_plan_organize(StomachPlanRequest {
                instruction: "delete".into(),
                ops: vec![FileOp::HardDelete { path: src.clone() }],
            })
            .unwrap();
        assert_eq!(hard_del.status, "rejected");

        // Outside-allowlist move requires explicit confirmation (zero mutation).
        let outside_plan = host
            .stomach_plan_organize(StomachPlanRequest {
                instruction: "move outside".into(),
                ops: vec![FileOp::Move { from: src.clone(), to: outside_dst.clone() }],
            })
            .unwrap();
        assert_eq!(outside_plan.status, "needs_confirmation");
        assert!(host.stomach_execute_plan(&outside_plan.plan_id, false).is_err());
        assert!(src.exists() && !outside_dst.exists());

        // Allowlisted rename executes cleanly and reverses bit-for-bit via LIFO UndoLedger.
        let plan = host
            .stomach_plan_organize(StomachPlanRequest {
                instruction: "rename".into(),
                ops: vec![FileOp::Rename { from: src.clone(), to: dst.clone() }],
            })
            .unwrap();
        assert_eq!(plan.status, "ready_to_execute");

        let receipt = host.stomach_execute_plan(&plan.plan_id, false).unwrap();
        assert_eq!(receipt.executed_count, 1);
        assert!(!src.exists() && dst.exists());

        let undone = host.stomach_spit_undo(None).unwrap();
        assert!(undone.fully_restored);
        assert!(src.exists() && !dst.exists());
        assert_eq!(fs::read(&src).unwrap(), original_bytes);

        // chat_send routes through aqua_companion::chat::Chat.
        let snap = host.chat_send(1, "你好 Aqua".into()).unwrap();
        assert!(snap.get("world_state").is_some());

        let _ = fs::remove_dir_all(&root);
        let _ = fs::remove_dir_all(&outside);
    }

    #[test]
    fn care_tick_delegates_to_companion_care_perception() {
        let host = DesktopHostState::new_ephemeral();
        let paused = host
            .care_tick_at(
                CareSignalInput {
                    app_category: AppCategory::Document,
                    continuous_typing_secs: 900,
                    dnd_active: false,
                    fullscreen_active: false,
                    privacy_paused: true,
                },
                100,
            )
            .unwrap();
        assert!(!paused.emit_doc_sneak);
        assert_eq!(paused.event.as_deref(), Some("privacy_paused"));

        let dnd = host
            .care_tick_at(
                CareSignalInput {
                    app_category: AppCategory::Document,
                    continuous_typing_secs: 900,
                    dnd_active: true,
                    fullscreen_active: false,
                    privacy_paused: false,
                },
                101,
            )
            .unwrap();
        assert!(!dnd.emit_doc_sneak);

        let sneak = host
            .care_tick_at(
                CareSignalInput {
                    app_category: AppCategory::Document,
                    continuous_typing_secs: 600,
                    dnd_active: false,
                    fullscreen_active: false,
                    privacy_paused: false,
                },
                1_000,
            )
            .unwrap();
        assert!(sneak.emit_doc_sneak);
        assert_eq!(sneak.event.as_deref(), Some("doc_sneak_care"));
        assert!(sneak.motion_prompt.is_some());

        let retreat = host
            .care_tick_at(
                CareSignalInput {
                    app_category: AppCategory::Document,
                    continuous_typing_secs: 620,
                    dnd_active: false,
                    fullscreen_active: false,
                    privacy_paused: false,
                },
                1_020,
            )
            .unwrap();
        assert!(!retreat.emit_doc_sneak);
        assert_eq!(retreat.event.as_deref(), Some("ignore_timeout_retreat"));
    }
}
