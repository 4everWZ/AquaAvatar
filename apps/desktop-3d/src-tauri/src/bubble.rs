//! Independent compact/expanded conversation window, adapted from alpha.15.
//! Chat, memory and drafts remain owned by the shared personal Chat session.
use super::DesktopHostState;
use serde_json::{json, Value};
use tauri::{
    webview::{NewWindowResponse, PermissionResponse},
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, State, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};

const COMPACT: (f64, f64) = (310., 154.);
const EXPANDED: (f64, f64) = (380., 480.);

fn layout(bubble: &WebviewWindow, owner: &WebviewWindow, expanded: bool) -> Result<(), String> {
    let monitor = owner
        .current_monitor()
        .map_err(|e| e.to_string())?
        .or(owner.primary_monitor().map_err(|e| e.to_string())?)
        .ok_or("无法定位显示器。")?;
    let area = monitor.work_area();
    let pos = owner.outer_position().map_err(|e| e.to_string())?;
    let owner_size = owner.outer_size().map_err(|e| e.to_string())?;
    let unit = monitor.scale_factor();
    let (width, height) = if expanded { EXPANDED } else { COMPACT };
    let (aw, ah) = (area.size.width as i32, area.size.height as i32);
    let scale = unit.min(aw as f64 / width).min(ah as f64 / height);
    let (w, h) = (
        (width * scale).round() as i32,
        (height * scale).round() as i32,
    );
    let gap = (14. * unit).round() as i32;
    let (ow, oh) = (owner_size.width as i32, owner_size.height as i32);
    let (x0, y0) = (area.position.x, area.position.y);
    let top = (pos.x + (ow - w) / 2, pos.y - h - gap, "down");
    let bottom = (pos.x + (ow - w) / 2, pos.y + oh + gap, "up");
    let side_y = if expanded {
        pos.y + oh - h
    } else {
        pos.y + oh / 3 - h / 3
    };
    let left = (pos.x - w - gap, side_y, "right");
    let right = (pos.x + ow + gap, side_y, "left");
    let candidates = if expanded {
        [left, right, top, bottom]
    } else {
        [top, left, right, bottom]
    };
    // Prefer the old layout order; if clamping is necessary, minimize overlap.
    let mut best = (0, 0, "down", i64::MAX);
    for (x, y, side) in candidates {
        let x = x.clamp(x0, (x0 + aw - w).max(x0));
        let y = y.clamp(y0, (y0 + ah - h).max(y0));
        let overlap_x = ((x + w).min(pos.x + ow) - x.max(pos.x)).max(0);
        let overlap_y = ((y + h).min(pos.y + oh) - y.max(pos.y)).max(0);
        let overlap = i64::from(overlap_x) * i64::from(overlap_y);
        if overlap < best.3 {
            best = (x, y, side, overlap);
        }
    }
    bubble
        .set_size(PhysicalSize::new(w as u32, h as u32))
        .map_err(|e| e.to_string())?;
    bubble
        .set_position(PhysicalPosition::new(best.0, best.1))
        .map_err(|e| e.to_string())?;
    let _ = bubble.eval(format!("document.documentElement.dataset.tip='{}'", best.2));
    Ok(())
}

#[tauri::command]
pub async fn desktop_bubble(app: AppHandle, action: String) -> Result<(), String> {
    let existing = app.get_webview_window("bubble");
    let verifying = super::desktop::verifying();
    if action == "close"
        || (action == "chat"
            && existing
                .as_ref()
                .is_some_and(|window| verifying || window.is_visible().unwrap_or(false)))
    {
        if let Some(window) = existing {
            window.destroy().map_err(|e| e.to_string())?;
        }
        return Ok(());
    }
    if action == "ready" {
        // Initial page load may finish while a close request is in flight.
        if let Some(window) = existing {
            if let Some(owner) = app.get_webview_window("main") {
                let size = window.inner_size().map_err(|e| e.to_string())?;
                layout(&window, &owner, size.height > size.width)?;
            }
            if !verifying {
                window.set_focus().map_err(|e| e.to_string())?;
            }
        }
        return Ok(());
    }
    let owner = app.get_webview_window("main").ok_or("桌宠窗口不可用。")?;
    if action == "follow" {
        if let Some(window) = existing {
            let size = window.inner_size().map_err(|e| e.to_string())?;
            return layout(&window, &owner, size.height > size.width);
        }
        return Ok(());
    }
    let (expanded, tab) = match action.as_str() {
        "chat" | "compact" => (false, "chat"),
        "details" => (true, "chat"),
        "settings" => (true, "settings"),
        _ => return Err("未知的气泡操作。".into()),
    };
    if !verifying && !owner.is_visible().map_err(|e| e.to_string())? {
        return Err("桌宠已隐藏。".into());
    }
    let mode = if expanded { "expanded" } else { "compact" };
    let (w, h) = if expanded { EXPANDED } else { COMPACT };
    let window = if let Some(window) = existing {
        window
    } else {
        WebviewWindowBuilder::new(
            &app,
            "bubble",
            WebviewUrl::App(
                format!("apps/desktop-3d/src/bubble.html?mode={mode}&tab={tab}").into(),
            ),
        )
        .title("Aqua · 对话")
        .inner_size(w, h)
        .visible(false)
        .focused(false)
        .focusable(!verifying)
        .transparent(true)
        .decorations(false)
        .shadow(false)
        .resizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .disable_drag_drop_handler()
        .on_new_window(|_, _| NewWindowResponse::Deny)
        .on_download(|_, _| false)
        .on_permission_request(|_, _| PermissionResponse::Deny)
        .on_navigation(|url| {
            url.scheme() == "http"
                && url.host_str() == Some("tauri.localhost")
                && url.port().is_none()
                && url.path() == "/apps/desktop-3d/src/bubble.html"
        })
        .build()
        .map_err(|e| e.to_string())?
    };
    layout(&window, &owner, expanded)?;
    window
        .emit(
            "aqua:bubble-view",
            json!({ "expanded": expanded, "tab": tab }),
        )
        .map_err(|e| e.to_string())?;
    if !verifying {
        window.show().map_err(|e| e.to_string())?;
        window.set_focus().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn desktop_bubble_data(
    window: WebviewWindow,
    state: State<'_, DesktopHostState>,
    action: String,
    text: Option<String>,
    memory_id: Option<u64>,
) -> Result<Value, String> {
    if window.label() != "bubble" {
        return Err("记忆和对话编辑需要个人会话窗口。".into());
    }
    if action == "draft" {
        return state.chat.draft(1, text).map(|value| json!(value));
    }
    let text = text.as_deref().unwrap_or("");
    let snapshot = match action.as_str() {
        "stop" | "clear" | "probe" | "compact" => state.chat.action(1, &action, text)?,
        "memory_add" => state.chat.memory_action(1, "add", text, None)?,
        "memory_delete" => state.chat.memory_action(1, "delete", "", memory_id)?,
        "memory_clear" => state.chat.memory_action(1, "clear", "", None)?,
        _ => return Err("未知的对话操作。".into()),
    };
    serde_json::to_value(snapshot).map_err(|e| e.to_string())
}
