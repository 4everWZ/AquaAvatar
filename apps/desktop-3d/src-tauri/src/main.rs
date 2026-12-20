//! Minimal Tauri 2 desktop pet host skeleton wiring `aqua-companion` as the single source of truth.
//!
//! Default build compiles offline against `aqua-companion` only (no Tauri crates required).
//! Enable `--features desktop-tauri` to mount the full Tauri 2 transparent frameless window shell.

use aqua_companion::{chat::Chat, chat_store::ChatStore};
use serde::{Deserialize, Serialize};
use std::sync::{Arc, Mutex};

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum HostAvatarMode {
    DesktopCutout,
    AquaSpace,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct StomachFileInput {
    pub id: String,
    pub name: String,
    pub size_bytes: Option<u64>,
    pub preview_hash: Option<String>,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct StomachPlanRequest {
    pub instruction: String,
    pub target_names: Vec<String>,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct StomachPlanResponse {
    pub plan_id: String,
    pub status: String, // "ready_to_execute" | "needs_confirmation"
    pub summary: String,
    pub item_count: usize,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct CareSignalInput {
    pub app_category: String,
    pub continuous_typing_secs: u64,
    pub dnd_active: bool,
    pub fullscreen_active: bool,
    pub privacy_paused: bool,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct CareSignalResponse {
    pub emit_doc_sneak: bool,
    pub reason: String,
    pub motion_prompt: Option<String>,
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
    pub stomach_queue: Mutex<Vec<StomachFileInput>>,
}

impl DesktopHostState {
    pub fn new_ephemeral() -> Self {
        let store = ChatStore::in_memory();
        let chat = Chat::new(None, store, true, Arc::new(|_, _| {}));
        Self {
            chat,
            mode: Mutex::new(HostAvatarMode::DesktopCutout),
            click_through: Mutex::new(false),
            stomach_queue: Mutex::new(Vec::new()),
        }
    }

    /// Stage dropped file metadata only. Original files are never moved or deleted here.
    pub fn stomach_ingest(&self, items: Vec<StomachFileInput>) -> Result<usize, String> {
        let mut queue = self
            .stomach_queue
            .lock()
            .map_err(|_| "无法访问小肚子暂存队列。".to_owned())?;
        for item in items {
            if item.id.trim().is_empty() || item.name.trim().is_empty() {
                continue;
            }
            if !queue.iter().any(|existing| existing.id == item.id) {
                queue.push(item);
            }
        }
        Ok(queue.len())
    }

    /// Build a safe organization plan placeholder aligned with `aqua_companion::stomach`.
    pub fn stomach_plan_organize(&self, req: StomachPlanRequest) -> Result<StomachPlanResponse, String> {
        let queue = self
            .stomach_queue
            .lock()
            .map_err(|_| "无法访问小肚子暂存队列。".to_owned())?;
        let count = queue.len();
        let needs_confirm = req.instruction.contains("删除") || req.instruction.contains("delete");
        Ok(StomachPlanResponse {
            plan_id: format!("plan-{}", count),
            status: if needs_confirm {
                "needs_confirmation".to_owned()
            } else {
                "ready_to_execute".to_owned()
            },
            summary: format!("待整理 {} 个文件（未改动原文件）", count),
            item_count: count,
        })
    }

    /// LIFO undo / spit-out hook ready to delegate to `aqua_companion::undo_ledger`.
    pub fn stomach_spit_undo(&self) -> Result<Option<StomachFileInput>, String> {
        let mut queue = self
            .stomach_queue
            .lock()
            .map_err(|_| "无法访问小肚子暂存队列。".to_owned())?;
        Ok(queue.pop())
    }

    /// Non-intrusive care perception tick: zero screenshots, zero keystrokes, zero window titles.
    pub fn care_tick(&self, signal: CareSignalInput) -> CareSignalResponse {
        if signal.privacy_paused {
            return CareSignalResponse {
                emit_doc_sneak: false,
                reason: "privacy_paused".to_owned(),
                motion_prompt: None,
            };
        }
        if signal.dnd_active || signal.fullscreen_active {
            return CareSignalResponse {
                emit_doc_sneak: false,
                reason: "suppressed_by_focus_mode".to_owned(),
                motion_prompt: None,
            };
        }
        let writing_doc = matches!(signal.app_category.as_str(), "editor" | "document" | "notes");
        if writing_doc && signal.continuous_typing_secs >= 600 {
            return CareSignalResponse {
                emit_doc_sneak: true,
                reason: "doc_sneak_threshold_reached".to_owned(),
                motion_prompt: Some("蹑手蹑脚凑到右边偷看，好奇歪头".to_owned()),
            };
        }
        CareSignalResponse {
            emit_doc_sneak: false,
            reason: "idle_watch".to_owned(),
            motion_prompt: None,
        }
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
        let stomach_count = self.stomach_queue.lock().map(|q| q.len()).unwrap_or(0);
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
        items: Vec<StomachFileInput>,
    ) -> Result<usize, String> {
        state.stomach_ingest(items)
    }

    #[tauri::command]
    pub fn stomach_plan_organize(
        state: State<'_, DesktopHostState>,
        req: StomachPlanRequest,
    ) -> Result<StomachPlanResponse, String> {
        state.stomach_plan_organize(req)
    }

    #[tauri::command]
    pub fn stomach_spit_undo(
        state: State<'_, DesktopHostState>,
    ) -> Result<Option<StomachFileInput>, String> {
        state.stomach_spit_undo()
    }

    #[tauri::command]
    pub fn care_tick(
        state: State<'_, DesktopHostState>,
        signal: CareSignalInput,
    ) -> CareSignalResponse {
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

    #[test]
    fn stomach_stage_spit_and_mode_toggle_preserve_queue() {
        let host = DesktopHostState::new_ephemeral();
        let count = host
            .stomach_ingest(vec![StomachFileInput {
                id: "f1".into(),
                name: "outline.md".into(),
                size_bytes: Some(1024),
                preview_hash: None,
            }])
            .unwrap();
        assert_eq!(count, 1);

        let toggled = host.toggle_aqua_space().unwrap();
        assert_eq!(toggled.mode, HostAvatarMode::AquaSpace);
        assert_eq!(toggled.stomach_count, 1);

        let popped = host.stomach_spit_undo().unwrap();
        assert_eq!(popped.unwrap().name, "outline.md");
    }

    #[test]
    fn care_tick_respects_privacy_and_dnd() {
        let host = DesktopHostState::new_ephemeral();
        let paused = host.care_tick(CareSignalInput {
            app_category: "editor".into(),
            continuous_typing_secs: 900,
            dnd_active: false,
            fullscreen_active: false,
            privacy_paused: true,
        });
        assert!(!paused.emit_doc_sneak);

        let sneaky = host.care_tick(CareSignalInput {
            app_category: "editor".into(),
            continuous_typing_secs: 600,
            dnd_active: false,
            fullscreen_active: false,
            privacy_paused: false,
        });
        assert!(sneaky.emit_doc_sneak);
        assert!(sneaky.motion_prompt.is_some());
    }
}
