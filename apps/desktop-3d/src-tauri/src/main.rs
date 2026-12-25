//! Tauri 2 desktop pet host wiring `aqua-companion` as the single source of truth.
//!
//! Default build compiles offline against `aqua-companion` only (no Tauri crates required).
//! Enable `--features desktop-tauri` to mount the full Tauri 2 transparent frameless window shell.

#![cfg_attr(all(feature = "desktop-tauri", not(debug_assertions)), windows_subsystem = "windows")]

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

pub type CareSignalResponse = Option<CareEvent>;

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct ToggleModeResponse {
    pub mode: HostAvatarMode,
    pub width: u32,
    pub height: u32,
    pub stomach_count: usize,
}

pub struct DesktopHostState {
    pub chat: Chat,
    #[cfg(feature = "desktop-tauri")]
    readback: readback::Reader,
    #[cfg(feature = "desktop-tauri")]
    bubble_edge: Mutex<bubble_edge::Consent>,
    #[cfg(feature = "desktop-tauri")]
    control: Mutex<desktop::Control>,
    #[cfg(feature = "desktop-tauri")]
    own_drag: Mutex<interaction::OwnDragState>,
    #[cfg(feature = "desktop-tauri")]
    preview_air_ball: bool,
    #[cfg(feature = "desktop-tauri")]
    mature_desk_trial: bool,
    #[cfg(feature = "desktop-tauri")]
    combined_q_desk_trial: bool,
    #[cfg(feature = "desktop-tauri")]
    combined_q_desk_package: bool,
    #[cfg(feature = "desktop-tauri")]
    walking_profile: Option<&'static str>,
    #[cfg(feature = "desktop-tauri")]
    anatomical_rest_profile: Option<&'static str>,
    #[cfg(feature = "desktop-tauri")]
    reviewed_rear_hair: bool,
    #[cfg(feature = "desktop-tauri")]
    mature_floor_rest: bool,
    #[cfg(feature = "desktop-tauri")]
    rear_hair_quiet_idle_trial: bool,
    #[cfg(feature = "desktop-tauri")]
    ordinary_idle_profile: bool,
    #[cfg(feature = "desktop-tauri")]
    ordinary_idle_dual: bool,
    #[cfg(feature = "desktop-tauri")]
    idle_package_observer: bool,
    #[cfg(feature = "desktop-tauri")]
    desk_load: Mutex<desktop::DeskLoad>,
    #[cfg(feature = "desktop-tauri")]
    decision_epoch: std::sync::atomic::AtomicU64,
    pub mode: Mutex<HostAvatarMode>,
    pub click_through: Mutex<bool>,
    pub policy_guard: PolicyGuard,
    pub stomach: Mutex<StomachQueue>,
    #[cfg(feature = "desktop-tauri")]
    drop_gate: Mutex<stomach_drop::DropGate>,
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
            #[cfg(feature = "desktop-tauri")]
            readback: Default::default(),
            #[cfg(feature = "desktop-tauri")]
            bubble_edge: Mutex::default(),
            #[cfg(feature = "desktop-tauri")]
            control: Mutex::default(),
            #[cfg(feature = "desktop-tauri")]
            own_drag: Mutex::default(),
            #[cfg(feature = "desktop-tauri")]
            preview_air_ball: false,
            #[cfg(feature = "desktop-tauri")]
            mature_desk_trial: false,
            #[cfg(feature = "desktop-tauri")]
            combined_q_desk_trial: false,
            #[cfg(feature = "desktop-tauri")]
            combined_q_desk_package: false,
            #[cfg(feature = "desktop-tauri")]
            walking_profile: None,
            #[cfg(feature = "desktop-tauri")]
            anatomical_rest_profile: None,
            #[cfg(feature = "desktop-tauri")]
            reviewed_rear_hair: false,
            #[cfg(feature = "desktop-tauri")]
            mature_floor_rest: false,
            #[cfg(feature = "desktop-tauri")]
            rear_hair_quiet_idle_trial: false,
            #[cfg(feature = "desktop-tauri")]
            ordinary_idle_profile: false,
            #[cfg(feature = "desktop-tauri")]
            ordinary_idle_dual: false,
            #[cfg(feature = "desktop-tauri")]
            idle_package_observer: false,
            #[cfg(feature = "desktop-tauri")]
            desk_load: Mutex::default(),
            #[cfg(feature = "desktop-tauri")]
            decision_epoch: Default::default(),
            mode: Mutex::new(HostAvatarMode::DesktopCutout),
            click_through: Mutex::new(false),
            policy_guard,
            stomach: Mutex::new(StomachQueue::new()),
            #[cfg(feature = "desktop-tauri")]
            drop_gate: Default::default(),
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

    pub fn stomach_items(&self) -> Result<Vec<StomachItem>, String> {
        self.stomach.lock().map(|queue| queue.items().to_vec())
            .map_err(|_| "无法访问暂存队列。".to_owned())
    }

    pub fn stomach_release(&self, item_id: &str) -> Result<StomachItem, String> {
        self.stomach.lock().map_err(|_| "无法访问暂存队列。".to_owned())?
            .release(item_id).map_err(|_| "暂存项已失效。".to_owned())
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
        let mut care = self
            .care
            .lock()
            .map_err(|_| "无法访问陪伴感知状态。".to_owned())?;
        if signal.privacy_paused {
            return Ok(care.pause());
        }
        Ok(care.tick(
            CareSignal {
                foreground_app_category: signal.app_category,
                continuous_typing_secs: signal.continuous_typing_secs,
                dnd_active: signal.dnd_active,
                fullscreen_active: signal.fullscreen_active,
            },
            now,
        ))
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
        #[cfg(feature = "desktop-tauri")]
        bubble_edge::host::revoke(self);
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

#[cfg(any(feature = "desktop-tauri", test))]
mod desktop;
#[cfg(feature = "desktop-tauri")]
mod workspace;
mod window_content_layout;
#[cfg(feature = "desktop-tauri")]
mod tray;
#[cfg(feature = "desktop-tauri")]
mod bubble;
#[cfg(feature = "desktop-tauri")]
mod home;
#[cfg(feature = "desktop-tauri")]
mod readback;
#[cfg(feature = "desktop-tauri")]
mod window_edge_fixture;
#[cfg(feature = "desktop-tauri")]
mod ledge_fixture;
#[cfg(feature = "desktop-tauri")]
mod surface_fixture;
#[cfg(feature = "desktop-tauri")]
mod stomach_drop;
#[cfg(any(feature = "desktop-tauri", test))]
mod bubble_edge;
#[cfg(any(feature = "desktop-tauri", test))]
mod interaction;

#[cfg(feature = "desktop-tauri")]
mod tauri_ipc {
    use super::*;
    use tauri::{LogicalSize, Size, State, Window, Manager};

    #[tauri::command]
    pub fn stomach_ingest(
        window: Window,
        state: State<'_, DesktopHostState>,
        drop_id: u64,
        position:[f64;2],
    ) -> Result<Vec<StomachItem>, String> {
        let paths=super::stomach_drop::take(&window,&state,drop_id,position)?;
        state.stomach_ingest(paths)
    }

    #[tauri::command]
    pub fn stomach_items(state: State<'_, DesktopHostState>) -> Result<Vec<StomachItem>, String> {
        state.stomach_items()
    }

    #[tauri::command]
    pub fn stomach_release(state: State<'_, DesktopHostState>, item_id: String) -> Result<StomachItem, String> {
        state.stomach_release(&item_id)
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
        app:tauri::AppHandle,
        state: State<'_, DesktopHostState>,
        signal: CareSignalInput,
    ) -> Result<CareSignalResponse, String> {
        let blocked = signal.dnd_active || signal.privacy_paused;
        let pause_edge = blocked || signal.fullscreen_active;
        let event = state.care_tick(signal)?;
        desktop::observe(&state, event, blocked)?;
        if blocked { super::readback::revoke(&app, &state); }
        if pause_edge { super::window_edge_fixture::revoke(&app); super::bubble_edge::host::revoke(&state); }
        Ok(event)
    }

    #[tauri::command]
    pub fn chat_send(
        window: Window,
        state: State<'_, DesktopHostState>,
        pet_id: usize,
        text: String,
        image_png: Option<String>,
    ) -> Result<serde_json::Value, String> {
        if pet_id != 1 { return Err("桌面只使用个人会话。".into()); }
        let _idle=super::bubble::idle_transition(window.app_handle(),true);
        if let Some(data) = image_png {
            if window.label() != "bubble" { return Err("请在个人对话气泡中选择图片。".into()); }
            let image = aqua_companion::chat_image::SelectedPng::new(data)?;
            let snap = state.chat.send_image(pet_id, &text, image)?;
            state.decision_epoch.fetch_add(1, std::sync::atomic::Ordering::AcqRel);
            return serde_json::to_value(snap).map_err(|_| "无法显示聊天状态。".into());
        }
        state.decision_epoch.fetch_add(1, std::sync::atomic::Ordering::AcqRel);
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
    surface_fixture::initialize();
    tauri::Builder::default()
        .setup(desktop::setup)
        .on_window_event(stomach_drop::window_event)
        .invoke_handler(tauri::generate_handler![
            desktop::avatar_begin_load,
            desktop::avatar_asset,
            desktop::avatar_q_rear_hair_chart,
            desktop::avatar_mature_floor_rest_chart,
            desktop::avatar_form,
            desktop::window_location,
            desktop::toy_scale,
            desktop::desktop_toys,
            desktop::desktop_air_ball,
            desktop::desktop_desk,
            desktop::desktop_life,
            desktop::desktop_control,
            desktop::motion_receipt,
            desktop::navigation_weights,
            desktop::desktop_read,
            desktop::desktop_status,
            bubble_edge::host::bubble_edge_control,
            window_edge_fixture::verify_edge_fixture,
            window_edge_fixture::review_window_encounter,
            desktop::desktop_close,
            interaction::desktop_cursor,
            #[cfg(target_os="windows")]
            interaction::verify_editor_route,
            interaction::desktop_scale,
            interaction::desktop_drag,
            interaction::desktop_posture,
            interaction::desktop_touch,
            desktop::desktop_passive_attention,
            desktop::desktop_verify,
            desktop::desktop_resource_probe,
            desktop::walk_verification::desktop_walk_begin,
            desktop::walk_verification::desktop_walk_sample,
            desktop::walk_verification::desktop_walk_frame,
            desktop::walk_verification::desktop_walk_report,
            desktop::verify_own_desk_menu,
            desktop::desktop_pose_sheet,
            desktop::verify_anatomical_mouse,
            ledge_fixture::verify_ledge_fixture,
            surface_fixture::verify_ledge_surface,
            surface_fixture::verify_ledge_swept_surface,
            bubble::desktop_bubble,
            bubble::desktop_bubble_data,
            home::desktop_home,
            readback::readback_voice,
            readback::readback_open,
            readback::readback_part,
            readback::readback_stop,
            bubble::bubble_voice_open,
            bubble::bubble_transcription_open,
            bubble::bubble_transcription_read,
            bubble::bubble_voice_render,
            bubble::bubble_voice_finish,
            bubble::bubble_voice_fixture,
            tauri_ipc::stomach_ingest,
            stomach_drop::verify_stomach_drop,
            tauri_ipc::stomach_items,
            tauri_ipc::stomach_release,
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

        // A failed durable ledger write must put the source back.
        let invalid_path = root.join("regular-file");
        fs::write(&invalid_path, "not a directory").unwrap();
        let transient = root.join("temporary.md");
        let ledger = UndoLedger::at_path(invalid_path.join("ledger.json")).unwrap();
        let failing = DesktopHostState::with_services(ChatStore::in_memory(),
            PolicyGuard::new(vec![root.clone()]).unwrap(), ledger);
        failing.stomach_ingest(vec![dst.clone()]).unwrap();
        let pending_move = failing.stomach_plan_organize(StomachPlanRequest {
            instruction: "move".into(),
            ops: vec![FileOp::Move { from: dst.clone(), to: transient.clone() }],
        }).unwrap();
        assert!(failing.stomach_execute_plan(&pending_move.plan_id, false).is_err());
        assert!(dst.exists() && !transient.exists());
        assert_eq!(failing.stomach_items().unwrap().len(), 1);
        assert!(failing.stomach_spit_undo(None).is_err());

        // A mixed drop must not leave a hidden partial batch.
        let spare = root.join("other.txt");
        fs::write(&spare, b"other").unwrap();
        assert!(host.stomach_ingest(vec![spare.clone(), root.join("missing")]).is_err());
        assert!(host.stomach_items().unwrap().is_empty());
        let other = host.stomach_ingest(vec![spare.clone()]).unwrap();
        let pending = host.stomach_plan_organize(StomachPlanRequest {
            instruction: "rename".into(),
            ops: vec![FileOp::Rename { from: spare.clone(), to: root.join("other2.txt") }],
        }).unwrap();
        host.stomach_release(&other[0].item_id).unwrap();
        assert!(host.stomach_release(&other[0].item_id).is_err());
        assert!(host.stomach_execute_plan(&pending.plan_id, true).is_err());
        assert_eq!(host.toggle_aqua_space().unwrap().stomach_count, 0);
        assert!(spare.exists() && dst.exists() && !src.exists());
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
        let signal = CareSignalInput {
            app_category: AppCategory::Media,
            continuous_typing_secs: 0,
            dnd_active: false,
            fullscreen_active: true,
            privacy_paused: false,
        };
        let first = host.care_tick_at(signal.clone(), 100).unwrap().unwrap();
        assert!(first.context.unwrap().fullscreen);
        assert_eq!(host.care_tick_at(signal.clone(), 110).unwrap(), None);
        let paused = host.care_tick_at(CareSignalInput {
            privacy_paused: true, ..signal.clone()
        }, 111).unwrap().unwrap();
        assert_eq!(paused.context, None);
        assert!(paused.revision > first.revision);
        let resumed = host.care_tick_at(signal.clone(), 112).unwrap().unwrap();
        assert!(resumed.revision > paused.revision);
        assert!(host.care_tick_at(CareSignalInput {
            dnd_active: true, ..signal
        }, 113).unwrap().unwrap().context.is_none());
    }
}
