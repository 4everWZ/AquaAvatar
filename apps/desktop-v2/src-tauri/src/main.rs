#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod chat;
mod follow;
mod jetson;
mod region;
mod tray;
mod verify;

use region::Mask;
use std::{
    collections::{HashMap, HashSet},
    sync::Mutex,
};
use tauri::{
    webview::{NewWindowResponse, PermissionResponse},
    AppHandle, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, WindowEvent,
};

const BASE: (f64, f64) = (320., 420.);
const BUBBLE: (f64, f64) = (360., 420.);
const LIMIT: usize = 4;
type Result<T = ()> = std::result::Result<T, String>;
fn message(e: impl std::fmt::Display) -> String {
    e.to_string()
}

struct Host {
    interaction: follow::Interaction,
    count: usize,
    verify: bool,
    verify_jetson: bool,
    masks: Mutex<HashMap<String, Mask>>,
    ready: Mutex<HashSet<String>>,
}

impl Host {
    fn parse(args: impl IntoIterator<Item = String>) -> Result<Self> {
        let mut count = 1;
        let mut verify = false;
        let mut verify_jetson = false;
        let mut args = args.into_iter();
        while let Some(arg) = args.next() {
            match arg.as_str() {
                "--pets" => {
                    count = match args.next().as_deref() {
                        Some("1") => 1,
                        Some("2") => 2,
                        Some("4") => 4,
                        _ => return Err("expected --pets 1, 2 or 4".into()),
                    }
                }
                "--verify" => verify = true,
                "--verify-jetson" => verify_jetson = true,
                _ => return Err("unknown parameter".into()),
            }
        }
        if verify && verify_jetson {
            return Err("choose either offline or Jetson verification".into());
        }
        Ok(Self {
            interaction: Default::default(),
            count,
            verify: verify || verify_jetson,
            verify_jetson,
            masks: Default::default(),
            ready: Default::default(),
        })
    }
    fn is_ready(&self, label: &str) -> bool {
        self.ready.lock().is_ok_and(|s| s.contains(label))
    }
    fn mask(&self, label: &str) -> Option<Mask> {
        self.masks.lock().ok()?.get(label).cloned()
    }
}

fn id_of(label: &str, prefix: &str) -> Result<usize> {
    (1..=LIMIT)
        .find(|id| label == format!("{prefix}-{id}"))
        .ok_or("unknown window".into())
}

fn layout(
    window: &WebviewWindow,
    owner: &WebviewWindow,
    size: (f64, f64),
    pet: Option<usize>,
) -> Result<f64> {
    let monitor = owner
        .current_monitor()
        .map_err(message)?
        .or(owner.primary_monitor().map_err(message)?)
        .ok_or("no display")?;
    let area = monitor.work_area();
    let unit = monitor.scale_factor();
    let (x0, y0) = (area.position.x, area.position.y);
    let (aw, ah) = (area.size.width as i32, area.size.height as i32);
    let ratio = unit.min(aw as f64 / size.0).min(ah as f64 / size.1);
    let (w, h) = (
        (size.0 * ratio).round() as i32,
        (size.1 * ratio).round() as i32,
    );
    let gap = (14. * unit).round() as i32;
    let (x, y) = if let Some(id) = pet {
        // Spread instances across the work area without exceeding the right edge.
        let count = window.state::<Host>().count;
        let dx = (w + gap).min((aw - w - gap * 2).max(0) / (count as i32 - 1).max(1));
        (x0 + aw - w - gap - (id as i32 - 1) * dx, y0 + ah - h - gap)
    } else {
        let pos = owner.outer_position().map_err(message)?;
        let old = owner.outer_size().map_err(message)?;
        if owner.label() == window.label() {
            // Keep the feet planted while an edit handle changes the size.
            (
                pos.x + (old.width as i32 - w) / 2,
                pos.y + old.height as i32 - h,
            )
        } else {
            let left = pos.x - w - gap;
            let right = pos.x + old.width as i32 + gap;
            (
                if left >= x0 { left } else { right },
                pos.y + old.height as i32 - h,
            )
        }
    };
    let target = PhysicalSize::new(w as u32, h as u32);
    if window.inner_size().map_err(message)? != target {
        window.set_size(target).map_err(message)?;
    }
    let position = PhysicalPosition::new(
        x.clamp(x0, (x0 + aw - w).max(x0)),
        y.clamp(y0, (y0 + ah - h).max(y0)),
    );
    if window.outer_position().map_err(message)? != position {
        window.set_position(position).map_err(message)?;
    }
    Ok(size.0 * ratio / unit / BASE.0 * 100.)
}

fn anchor(owner: &WebviewWindow, id: usize) {
    if let Some(bubble) = owner.get_webview_window(&format!("bubble-{id}")) {
        let _ = layout(&bubble, owner, BUBBLE, None);
    }
}

fn create(app: &AppHandle, id: usize, bubble: bool) -> Result<WebviewWindow> {
    let (label, query, (w, h)) = if bubble {
        (format!("bubble-{id}"), format!("bubble={id}"), BUBBLE)
    } else {
        let form = if id == 1 { "q" } else { "mature" };
        (format!("pet-{id}"), format!("pet={id}&form={form}"), BASE)
    };
    let verification = app.state::<Host>().verify;
    let url = WebviewUrl::App(format!("index.html?{query}").into());
    let mut builder = WebviewWindowBuilder::new(app, &label, url)
        .title(format!("Aqua · {id}"))
        .inner_size(w, h)
        .visible(false)
        .focused(false)
        .focusable(!verification)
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
                && matches!(url.path(), "/" | "/index.html")
        });
    if verification {
        let dir = verify::folder()?.join(format!("webview-{}", std::process::id()));
        // Physical wheel input during the automated test would alter its
        // expected initial size. Synthetic events still exercise the UI.
        builder = builder.data_directory(dir).initialization_script(
            "for (const type of ['pointerdown','wheel','contextmenu','keydown']) window.addEventListener(type,e=>{if(e.isTrusted){e.preventDefault();e.stopImmediatePropagation()}},{capture:true,passive:false})"
        );
    }
    let window = builder.build().map_err(message)?;
    if bubble {
        let owner = app
            .get_webview_window(&format!("pet-{id}"))
            .ok_or("owner unavailable")?;
        layout(&window, &owner, BUBBLE, None)?;
    } else {
        layout(&window, &window, BASE, Some(id))?;
        tray::watch_move(&window)?;
    }
    Ok(window)
}

fn open_bubble(pet: &WebviewWindow, id: usize) -> Result {
    if !pet.is_visible().map_err(message)? {
        return Err("pet is hidden".into());
    }
    if let Some(bubble) = pet.get_webview_window(&format!("bubble-{id}")) {
        if bubble.is_visible().map_err(message)? {
            bubble.set_focus().map_err(message)?;
        }
    } else {
        create(pet.app_handle(), id, true)?;
    }
    Ok(())
}

fn visibility(window: &WebviewWindow, visible: bool) -> Result {
    window
        .eval(format!(
            "window.dispatchEvent(new CustomEvent('aqua:visibility',{{detail:{visible}}}))"
        ))
        .map_err(message)?;
    if visible {
        window.show()
    } else {
        window.hide()
    }
    .map_err(message)?;
    window
        .state::<Host>()
        .interaction
        .set_hidden(id_of(window.label(), "pet")?, !visible);
    follow::reconcile(window.app_handle());
    Ok(())
}

fn hide(pet: &WebviewWindow, id: usize) -> Result {
    if pet.state::<Host>().interaction.editing(id) {
        edit(pet, id, false)?;
    }
    if let Some(bubble) = pet.get_webview_window(&format!("bubble-{id}")) {
        bubble.destroy().map_err(message)?;
    }
    visibility(pet, false)
}

fn restore(app: &AppHandle) {
    let host = app.state::<Host>();
    for id in 1..=host.count {
        if let Some(pet) = app.get_webview_window(&format!("pet-{id}")) {
            if host.is_ready(pet.label()) {
                let _ = visibility(&pet, true);
            }
        }
    }
}

fn scale_event(pet: &WebviewWindow, scale: f64) -> Result {
    pet.eval(format!(
        "window.dispatchEvent(new CustomEvent('aqua:scale',{{detail:{scale}}}))"
    ))
    .map_err(message)
}

fn resize(pet: &WebviewWindow, value: f64) -> Result {
    if !value.is_finite() || !(40.0..=220.0).contains(&value) {
        return Err("invalid scale".into());
    }
    let actual = layout(
        pet,
        pet,
        (BASE.0 * value / 100., BASE.1 * value / 100.),
        None,
    )?;
    scale_event(pet, actual)
}

fn edit(pet: &WebviewWindow, id: usize, enter: bool) -> Result {
    let host = pet.state::<Host>();
    if enter
        && (!host.is_ready(pet.label())
            || !pet.is_visible().map_err(message)?
            || host.interaction.blocked())
    {
        return Err("pet unavailable".into());
    }
    if enter {
        let scale = pet.inner_size().map_err(message)?.width as f64
            / pet.scale_factor().map_err(message)?
            / BASE.0
            * 100.;
        scale_event(pet, scale)?;
        region::clear(pet)?;
    } else {
        let mask = host.mask(pet.label()).ok_or("missing silhouette")?;
        mask.apply(pet)?;
        anchor(pet, id);
    }
    host.interaction.set_editor(id, enter);
    follow::reconcile(pet.app_handle());
    pet.eval(format!(
        "window.dispatchEvent(new CustomEvent('aqua:edit',{{detail:{enter}}}))"
    ))
    .map_err(message)
}

fn edit_all(app: &AppHandle) {
    let host = app.state::<Host>();
    let enter = !host.interaction.any_editor();
    for id in 1..=host.count {
        if let Some(pet) = app.get_webview_window(&format!("pet-{id}")) {
            if pet.is_visible().unwrap_or(false) {
                let _ = edit(&pet, id, enter);
            }
        }
    }
}

// Keep edit checks together with window mutations on the UI thread. Even if
// IPC and a tray action race, stale scale/drag messages cannot escape edit mode.
fn editor_action(window: WebviewWindow, action: String, value: f64) -> Result {
    let app = window.app_handle().clone();
    let (tx, rx) = std::sync::mpsc::channel();
    app.run_on_main_thread(move || {
        let result = (|| {
            let host = window.state::<Host>();
            if let Ok(id) = id_of(window.label(), "bubble") {
                if action != "edit" || value != 1. {
                    return Err("invalid bubble action".into());
                }
                let owner = window
                    .get_webview_window(&format!("pet-{id}"))
                    .ok_or("owner unavailable")?;
                edit(&owner, id, true)?;
                if !host.verify {
                    let _ = owner.set_focus();
                }
                return window.destroy().map_err(message);
            }
            let id = id_of(window.label(), "pet")?;
            if action == "edit" && (value == 1. || value == 0.) {
                return edit(&window, id, value == 1.);
            }
            if !host.interaction.editing(id)
                || host.interaction.blocked()
                || !window.is_visible().map_err(message)?
            {
                return Err("edit mode required".into());
            }
            match action.as_str() {
                "drag" => window.start_dragging().map_err(message),
                "scale" => resize(&window, value),
                _ => Err("invalid edit action".into()),
            }
        })();
        let _ = tx.send(result);
    })
    .map_err(message)?;
    rx.recv().map_err(message)?
}

#[tauri::command]
fn pet_region(window: WebviewWindow, width: i32, height: i32, rects: Vec<[i32; 4]>) -> Result {
    let id = id_of(window.label(), "pet")?;
    let mask = Mask::new(width, height, rects)?;
    if !window.state::<Host>().interaction.editing(id) {
        mask.apply(&window)?;
    }
    window
        .state::<Host>()
        .masks
        .lock()
        .map_err(message)?
        .insert(window.label().to_owned(), mask);
    Ok(())
}

#[tauri::command]
fn chat_draft(window: WebviewWindow, text: Option<String>) -> Result<String> {
    let id = id_of(window.label(), "bubble")?;
    window.state::<chat::Chat>().draft(id, text)
}

#[tauri::command]
fn chat_action(window: WebviewWindow, action: String, text: String) -> Result<chat::Snapshot> {
    let id = id_of(window.label(), "bubble")?;
    window.state::<chat::Chat>().action(id, &action, &text)
}

// Creation of a new WebView2 window must not run from a synchronous IPC handler.
#[tauri::command]
async fn pet_action(window: WebviewWindow, action: String, value: f64) -> Result {
    if matches!(action.as_str(), "edit" | "scale" | "drag") {
        return editor_action(window, action, value);
    }
    let label = window.label();
    let host = window.state::<Host>();
    let pet = id_of(label, "pet").ok();
    let bubble = id_of(label, "bubble").ok();
    match (pet, bubble, action.as_str()) {
        (Some(_), _, "ready") | (_, Some(_), "ready") => {
            if pet.is_some() && host.mask(label).is_none() {
                return Err("missing silhouette".into());
            }
            if let Some(id) = bubble {
                if !window
                    .get_webview_window(&format!("pet-{id}"))
                    .is_some_and(|p| p.is_visible().unwrap_or(false))
                {
                    return window.destroy().map_err(message);
                }
            }
            window.show().map_err(message)?;
            if bubble.is_some() && !host.verify {
                window.set_focus().map_err(message)?;
            }
            host.ready.lock().map_err(message)?.insert(label.to_owned());
            if pet.is_some() {
                follow::reconcile(window.app_handle());
            }
            Ok(())
        }
        (Some(id), _, "bubble") => open_bubble(&window, id),
        (Some(_), _, "quit") => {
            window.app_handle().exit(0);
            Ok(())
        }
        (_, Some(_), "dismiss") => window.destroy().map_err(message),
        _ => Err("action unavailable for this window".into()),
    }
}

fn on_window(window: &tauri::Window, event: &WindowEvent) {
    let app = window.app_handle();
    let label = window.label();
    if matches!(event, WindowEvent::Destroyed) {
        if let Ok(mut ready) = app.state::<Host>().ready.lock() {
            ready.remove(label);
        }
        if let Ok(id) = id_of(label, "pet") {
            let host = app.state::<Host>();
            host.interaction.set_editor(id, false);
            host.interaction.set_hidden(id, true);
            if let Ok(mut masks) = host.masks.lock() {
                masks.remove(label);
            }
            follow::reconcile(app);
        }
        return;
    }
    let Ok(id) = id_of(label, "pet") else { return };
    let Some(pet) = app.get_webview_window(label) else {
        return;
    };
    match event {
        WindowEvent::CloseRequested { api, .. } => {
            api.prevent_close();
            let _ = hide(&pet, id);
        }
        WindowEvent::Resized(_) => {
            let host = app.state::<Host>();
            if !host.interaction.editing(id) {
                if let Some(mask) = host.mask(label) {
                    let _ = mask.apply(&pet);
                }
            }
            anchor(&pet, id);
        }
        WindowEvent::Moved(_) => anchor(&pet, id),
        _ => {}
    }
}

fn main() {
    let Ok(host) = Host::parse(std::env::args().skip(1)) else {
        std::process::exit(2)
    };
    tauri::Builder::default()
        .manage(host)
        .invoke_handler(tauri::generate_handler![pet_action, pet_region, chat_action, chat_draft])
        .on_window_event(on_window)
        .setup(|app| {
            let host = app.state::<Host>();
            let backend = if host.verify && !host.verify_jetson {
                None
            } else {
                jetson::configured()
            };
            let handle = app.handle().clone();
            app.manage(chat::Chat::new(backend, std::sync::Arc::new(move |id, busy| {
                if let Some(pet) = handle.get_webview_window(&format!("pet-{id}")) {
                    let state = if busy { "thinking" } else { "idle" };
                    let _ = pet.eval(format!(
                        "window.dispatchEvent(new CustomEvent('aqua:activity',{{detail:'{state}'}}))"
                    ));
                }
            })));
            if host.verify {
                verify::start(app.handle().clone());
            }
            for id in 1..=host.count {
                let pet = create(app.handle(), id, false)?;
                if id == 1 {
                    tray::install(app.handle(), &pet)?;
                }
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("Aqua Avatar host failed");
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reject_forged_window_labels_and_nonstandard_counts() {
        assert_eq!(id_of("pet-2", "pet"), Ok(2));
        for label in ["pet-0", "pet-5", "bubble-2", "pet-1x", "pet-01"] {
            assert!(id_of(label, "pet").is_err());
        }
        assert!(Host::parse(["--pets".into(), "8".into()]).is_err());
        assert!(Host::parse(["--verify".into(), "--verify-jetson".into()]).is_err());
    }
}
