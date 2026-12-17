#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod character_pack;
mod chat;
mod chat_store;
mod follow;
mod jetson;
mod life;
mod region;
mod room;
mod stride;
mod tray;
mod verify;
mod world_state;

use chat::ActivityPhase;
use chat_store::ChatStore;
use region::Mask;
use serde_json::json;
use std::{
    collections::{HashMap, HashSet},
    sync::{
        atomic::{AtomicU64, AtomicU8, Ordering::Relaxed},
        Mutex,
    },
};
use tauri::{
    webview::{NewWindowResponse, PageLoadEvent, PermissionResponse},
    AppHandle, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, WindowEvent,
};

const BASE: (f64, f64) = (320., 420.);
const COMPACT: (f64, f64) = (340., 176.);
const BUBBLE: (f64, f64) = (380., 480.);
const LIMIT: usize = 4;
type Result<T = ()> = std::result::Result<T, String>;
fn message(e: impl std::fmt::Display) -> String {
    e.to_string()
}

struct Host {
    character: Option<character_pack::CharacterPack>,
    interaction: follow::Interaction,
    count: usize,
    verify: bool,
    verify_jetson: bool,
    verify_life: bool,
    verify_room: bool,
    verify_stride: bool,
    strides: stride::Routes,
    masks: Mutex<HashMap<String, Mask>>,
    room_epoch: [AtomicU64; LIMIT],
    ready: Mutex<HashSet<String>>,
    locked: AtomicU8,
    autonomy_mode: AtomicU8,
    last_active_pet: AtomicU8,
    bubble_mode: Mutex<[(bool, String); LIMIT]>,
}

impl Host {
    fn character_name(&self) -> &str {
        self.character.as_ref().map_or("Aqua", |c| c.name.as_str())
    }

    fn parse(args: impl IntoIterator<Item = String>) -> Result<Self> {
        let mut count = 1;
        let mut pack_id = None;
        let mut verify = false;
        let mut verify_jetson = false;
        let mut verify_life = false;
        let mut verify_room = false;
        let mut verify_stride = false;
        let mut args = args.into_iter();
        while let Some(arg) = args.next() {
            match arg.as_str() {
                "--character" if pack_id.is_none() => {
                    pack_id = Some(args.next().ok_or("missing character id")?);
                }
                "--pets" => {
                    count = match args.next().as_deref() {
                        Some("1") => 1,
                        Some("2") => 2,
                        Some("4") => 4,
                        _ => return Err("expected --pets 1, 2 or 4".into()),
                    }
                }
                "--verify" => verify = true,
                "--verify-life" => verify_life = true,
                "--verify-room" => verify_room = true,
                "--verify-stride" => verify_stride = true,
                "--verify-jetson" => verify_jetson = true,
                _ => return Err("unknown parameter".into()),
            }
        }
        if [
            verify,
            verify_jetson,
            verify_life,
            verify_room,
            verify_stride,
        ]
        .into_iter()
        .filter(|v| *v)
        .count()
            > 1
        {
            return Err("choose one verification mode".into());
        }
        let character = if let Some(id) = pack_id {
            if count != 1 || verify_jetson || verify_room || verify_stride {
                return Err(
                    "external characters support one pet, --verify or --verify-life".into(),
                );
            }
            let exe = std::env::current_exe().map_err(message)?;
            let root = exe
                .parent()
                .ok_or("missing install location")?
                .join("characters");
            Some(character_pack::load(&root, &id)?)
        } else {
            None
        };
        Ok(Self {
            character,
            interaction: Default::default(),
            count,
            verify: verify || verify_jetson || verify_life || verify_room || verify_stride,
            verify_jetson,
            verify_life,
            verify_room,
            verify_stride,
            strides: Default::default(),
            masks: Default::default(),
            room_epoch: Default::default(),
            ready: Default::default(),
            locked: AtomicU8::new(0),
            autonomy_mode: AtomicU8::new(0),
            last_active_pet: AtomicU8::new(1),
            bubble_mode: Mutex::new(std::array::from_fn(|_| (false, "chat".to_owned()))),
        })
    }
    fn is_ready(&self, label: &str) -> bool {
        self.ready.lock().is_ok_and(|s| s.contains(label))
    }
    fn mask(&self, label: &str) -> Option<Mask> {
        self.masks.lock().ok()?.get(label).cloned()
    }
    pub fn is_locked(&self, id: usize) -> bool {
        self.locked.load(Relaxed) & (1 << id) != 0
    }
    pub fn set_locked(&self, id: usize, on: bool) {
        if on {
            self.locked.fetch_or(1 << id, Relaxed);
            self.strides.stop(id);
        } else {
            self.locked.fetch_and(!(1 << id), Relaxed);
        }
    }
    pub fn is_lively(&self, id: usize) -> bool {
        self.autonomy_mode.load(Relaxed) & (1 << id) != 0
    }
    pub fn set_lively(&self, id: usize, on: bool) {
        if on {
            self.autonomy_mode.fetch_or(1 << id, Relaxed);
        } else {
            self.autonomy_mode.fetch_and(!(1 << id), Relaxed);
        }
    }
    fn bubble_pref(&self, id: usize) -> (bool, String) {
        self.bubble_mode
            .lock()
            .ok()
            .and_then(|g| g.get(id - 1).cloned())
            .unwrap_or_else(|| (false, "chat".into()))
    }
    fn set_bubble_pref(&self, id: usize, expanded: bool, tab: &str) {
        if let Ok(mut g) = self.bubble_mode.lock() {
            if let Some(slot) = g.get_mut(id - 1) {
                *slot = (expanded, tab.to_owned());
            }
        }
    }
}

fn id_of(label: &str, prefix: &str) -> Result<usize> {
    (1..=LIMIT)
        .find(|id| label == format!("{prefix}-{id}"))
        .ok_or("unknown window".into())
}

fn valid_tab(tab: &str) -> bool {
    matches!(tab, "chat" | "memory" | "settings")
}

fn sync_pet_ui(app: &AppHandle, id: usize) {
    let host = app.state::<Host>();
    let payload = json!({
        "locked": host.is_locked(id),
        "hasReading": app.state::<chat::Chat>().has_reading,
        "fullRoom": app.state::<room::Preferences>().full_room(id),
        "autonomyMode": if host.is_lively(id) { "lively" } else { "quiet" },
        "editing": host.interaction.editing(id),
        "gaze": host.interaction.enabled(),
    });
    let script =
        format!("window.dispatchEvent(new CustomEvent('aqua:host-state',{{detail:{payload}}}))");
    for label in [format!("pet-{id}"), format!("bubble-{id}")] {
        if let Some(win) = app.get_webview_window(&label) {
            let _ = win.eval(script.clone());
        }
    }
}

fn sync_all_pet_ui(app: &AppHandle) {
    let count = app.state::<Host>().count;
    for id in 1..=count {
        sync_pet_ui(app, id);
    }
}

fn layout(
    window: &WebviewWindow,
    owner: &WebviewWindow,
    size: (f64, f64),
    pet: Option<usize>,
) -> Result<f64> {
    layout_at(window, owner, size, pet, None)
}

fn layout_at(
    window: &WebviewWindow,
    owner: &WebviewWindow,
    size: (f64, f64),
    pet: Option<usize>,
    foot: Option<(i32, i32)>,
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
    let (x, y) = if let Some((cx, bottom)) = foot {
        (cx - w / 2, bottom - h)
    } else if let Some(id) = pet {
        let count = window.state::<Host>().count;
        let dx = (w + gap).min((aw - w - gap * 2).max(0) / (count as i32 - 1).max(1));
        (x0 + aw - w - gap - (id as i32 - 1) * dx, y0 + ah - h - gap)
    } else {
        let pos = owner.outer_position().map_err(message)?;
        let old = owner.outer_size().map_err(message)?;
        if owner.label() == window.label() {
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
    Ok(ratio / unit)
}

fn anchor(owner: &WebviewWindow, id: usize) {
    if let Some(bubble) = owner.get_webview_window(&format!("bubble-{id}")) {
        let (expanded, _) = owner.state::<Host>().bubble_pref(id);
        let size = if expanded { BUBBLE } else { COMPACT };
        let _ = layout(&bubble, owner, size, None);
    }
}

fn create(app: &AppHandle, id: usize, bubble: Option<(bool, &str)>) -> Result<WebviewWindow> {
    let (label, query, (w, h)) = if let Some((expanded, tab)) = bubble {
        let mode = if expanded { "expanded" } else { "compact" };
        (
            format!("bubble-{id}"),
            format!("bubble={id}&mode={mode}&tab={tab}"),
            if expanded { BUBBLE } else { COMPACT },
        )
    } else {
        let form = if id == 1 { "q" } else { "mature" };
        (format!("pet-{id}"), format!("pet={id}&form={form}"), BASE)
    };
    let host = app.state::<Host>();
    let verification = host.verify;
    let name = host.character_name();
    let url = WebviewUrl::App(format!("index.html?{query}").into());
    let mut builder = WebviewWindowBuilder::new(app, &label, url)
        .title(format!("{name} · {id}"))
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
        .on_page_load(|window, payload| {
            if matches!(payload.event(), PageLoadEvent::Started) {
                room::page_started(window);
            }
        })
        .on_navigation(|url| {
            url.scheme() == "http"
                && url.host_str() == Some("tauri.localhost")
                && url.port().is_none()
                && matches!(url.path(), "/" | "/index.html")
        });
    if let Some(pack) = &host.character {
        let identity = json!({ "id": pack.id, "displayName": pack.name });
        builder = builder.initialization_script(format!("window.__AQUA_CHARACTER__={identity};"));
    }
    if verification {
        let dir = verify::folder()?.join(format!("webview-{}", std::process::id()));
        builder = builder.data_directory(dir).initialization_script(
            "for (const type of ['pointerdown','wheel','contextmenu','keydown']) window.addEventListener(type,e=>{if(e.isTrusted){e.preventDefault();e.stopImmediatePropagation()}},{capture:true,passive:false})"
        );
    }
    let window = builder.build().map_err(message)?;
    if let Some((expanded, _)) = bubble {
        let owner = app
            .get_webview_window(&format!("pet-{id}"))
            .ok_or("owner unavailable")?;
        layout(
            &window,
            &owner,
            if expanded { BUBBLE } else { COMPACT },
            None,
        )?;
    } else {
        layout(&window, &window, BASE, Some(id))?;
        tray::watch_move(&window)?;
    }
    Ok(window)
}

fn open_bubble_mode(pet: &WebviewWindow, id: usize, expanded: bool, tab: &str) -> Result {
    if !valid_tab(tab) {
        return Err("invalid panel tab".into());
    }
    if !pet.is_visible().map_err(message)? {
        return Err("pet is hidden".into());
    }
    let app = pet.app_handle();
    let host = app.state::<Host>();
    host.last_active_pet.store(id as u8, Relaxed);
    host.set_bubble_pref(id, expanded, tab);
    if let Some(bubble) = pet.get_webview_window(&format!("bubble-{id}")) {
        let size = if expanded { BUBBLE } else { COMPACT };
        layout(&bubble, pet, size, None)?;
        let detail = json!({ "expanded": expanded, "tab": tab });
        let _ = bubble.eval(format!(
            "window.dispatchEvent(new CustomEvent('aqua:bubble-view',{{detail:{detail}}}))"
        ));
        if bubble.is_visible().map_err(message)? && !host.verify {
            bubble.set_focus().map_err(message)?;
        }
        sync_pet_ui(app, id);
    } else {
        create(app, id, Some((expanded, tab)))?;
    }
    Ok(())
}

fn toggle_hotkey_bubble(app: &AppHandle) {
    let host = app.state::<Host>();
    let id = (host.last_active_pet.load(Relaxed) as usize).clamp(1, host.count);
    if let Some(bubble) = app.get_webview_window(&format!("bubble-{id}")) {
        if bubble.is_visible().unwrap_or(false) {
            let _ = bubble.destroy();
            return;
        }
    }
    if let Some(pet) = app.get_webview_window(&format!("pet-{id}")) {
        let _ = open_bubble_mode(&pet, id, false, "chat");
    }
}

fn toggle_lock_active(app: &AppHandle) {
    let host = app.state::<Host>();
    let id = (host.last_active_pet.load(Relaxed) as usize).clamp(1, host.count);
    let next = !host.is_locked(id);
    host.set_locked(id, next);
    sync_pet_ui(app, id);
}

fn toggle_autonomy_active(app: &AppHandle) {
    let host = app.state::<Host>();
    let id = (host.last_active_pet.load(Relaxed) as usize).clamp(1, host.count);
    let lively = !host.is_lively(id);
    host.set_lively(id, lively);
    let mode = if lively { "lively" } else { "quiet" };
    app.state::<chat::Chat>().set_autonomy(id, mode);
    if let Some(pet) = app.get_webview_window(&format!("pet-{id}")) {
        let _ = pet.eval(format!(
            "window.dispatchEvent(new CustomEvent('aqua:autonomy',{{detail:'{mode}'}}))"
        ));
    }
    sync_pet_ui(app, id);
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
    pet.state::<Host>().strides.stop(id);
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
    let base = room::base(pet)?;
    let ratio = layout(
        pet,
        pet,
        (base.0 * value / 100., base.1 * value / 100.),
        None,
    )?;
    scale_event(pet, value * ratio)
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
        host.strides.stop(id);
        let scale = pet.inner_size().map_err(message)?.width as f64
            / pet.scale_factor().map_err(message)?
            / room::base(pet)?.0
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
    .map_err(message)?;
    sync_pet_ui(pet.app_handle(), id);
    Ok(())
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
            let visible = window.is_visible().map_err(message)?;
            if host.interaction.blocked() || !visible {
                return Err("pet unavailable".into());
            }
            match action.as_str() {
                "drag" => {
                    if !host.interaction.editing(id) && host.is_locked(id) {
                        return Err("pet position locked".into());
                    }
                    host.strides.stop(id);
                    window.start_dragging().map_err(message)
                }
                "scale" => {
                    if !host.interaction.editing(id) {
                        return Err("edit mode required".into());
                    }
                    resize(&window, value)
                }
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

#[tauri::command]
fn memory_action(
    window: WebviewWindow,
    action: String,
    text: String,
    id: Option<u64>,
) -> Result<chat::Snapshot> {
    let pet_id = id_of(window.label(), "bubble")?;
    window
        .state::<chat::Chat>()
        .memory_action(pet_id, &action, &text, id)
}

#[tauri::command]
fn pet_pack(window: WebviewWindow, file: String) -> Result<tauri::ipc::Response> {
    id_of(window.label(), "pet")?;
    window
        .state::<Host>()
        .character
        .as_ref()
        .and_then(|pack| pack.asset(&file))
        .map(|bytes| tauri::ipc::Response::new(bytes.to_vec()))
        .ok_or_else(|| "asset is not registered".to_owned())
}

#[tauri::command]
async fn pet_open_panel(window: WebviewWindow, expanded: bool, tab: String) -> Result {
    let label = window.label();
    if let Ok(id) = id_of(label, "pet") {
        return open_bubble_mode(&window, id, expanded, &tab);
    }
    if let Ok(id) = id_of(label, "bubble") {
        let owner = window
            .get_webview_window(&format!("pet-{id}"))
            .ok_or("owner unavailable")?;
        return open_bubble_mode(&owner, id, expanded, &tab);
    }
    Err("window unavailable".into())
}

#[tauri::command]
async fn pet_set_pref(window: WebviewWindow, key: String, value: String) -> Result {
    let app = window.app_handle().clone();
    let label = window.label();
    let id = id_of(label, "pet").or_else(|_| id_of(label, "bubble"))?;
    let host = app.state::<Host>();
    let pet = app
        .get_webview_window(&format!("pet-{id}"))
        .ok_or("pet unavailable")?;
    if host.character.is_some()
        && (matches!(key.as_str(), "form" | "fullRoom") || key == "form-ready" && value != "q")
    {
        return Err("unsupported character preference".into());
    }
    if key != "form-ready" {
        host.last_active_pet.store(id as u8, Relaxed);
    }
    match key.as_str() {
        "fullRoom" => {
            app.state::<room::Preferences>().set_full_room(id, &value)?;
            sync_pet_ui(&app, id);
        }
        "locked" => {
            let on = match value.as_str() {
                "true" | "1" => true,
                "false" | "0" => false,
                _ => return Err("invalid locked value".into()),
            };
            host.set_locked(id, on);
            sync_pet_ui(&app, id);
        }
        "autonomy" => {
            let lively = match value.as_str() {
                "lively" => true,
                "quiet" => false,
                _ => return Err("invalid autonomy value".into()),
            };
            host.set_lively(id, lively);
            app.state::<chat::Chat>().set_autonomy(id, &value);
            pet.eval(format!(
                "window.dispatchEvent(new CustomEvent('aqua:autonomy',{{detail:'{value}'}}))"
            ))
            .map_err(message)?;
            sync_pet_ui(&app, id);
        }
        "gaze" => {
            let on = match value.as_str() {
                "true" | "1" => true,
                "false" | "0" => false,
                _ => return Err("invalid gaze value".into()),
            };
            host.interaction.set_enabled(on);
            follow::reconcile(&app);
            sync_all_pet_ui(&app);
        }
        "action" => {
            if value == "stroll" && !stride::available(&pet, id) {
                return Err("pet cannot move right now".into());
            }
            let snapshot = app
                .state::<chat::Chat>()
                .life_action(id, "menu", &value, 0)?;
            display_life(&pet, snapshot)?;
        }
        "visibility" => {
            let on = match value.as_str() {
                "true" | "1" => true,
                "false" | "0" => false,
                _ => return Err("invalid visibility value".into()),
            };
            if on {
                visibility(&pet, true)?;
            } else {
                hide(&pet, id)?;
            }
        }
        "form" => {
            if !matches!(value.as_str(), "q" | "mature") {
                return Err("invalid form value".into());
            }
            pet.eval(format!(
                "window.dispatchEvent(new CustomEvent('aqua:set-form',{{detail:'{value}'}}))"
            ))
            .map_err(message)?;
        }
        "form-ready" => {
            id_of(label, "pet")?;
            if !matches!(value.as_str(), "q" | "mature") {
                return Err("invalid form value".into());
            }
            app.state::<chat::Chat>().set_form(id, &value);
        }
        _ => return Err("unknown preference key".into()),
    }
    Ok(())
}

fn display_life(pet: &WebviewWindow, snapshot: life::LifeSnapshot) -> Result {
    pet.eval(format!(
        "window.dispatchEvent(new CustomEvent('aqua:life',{{detail:{}}}))",
        json!(snapshot)
    ))
    .map_err(message)
}

#[tauri::command]
fn pet_life(
    window: WebviewWindow,
    source: String,
    value: String,
    revision: u64,
    can_stroll: Option<bool>,
    can_put_book: Option<bool>,
) -> Result<life::LifeSnapshot> {
    let id = id_of(window.label(), "pet")?;
    let chat = window.state::<chat::Chat>();
    match source.as_str() {
        "snapshot" => Ok(chat.life_snapshot_with_stroll(
            id,
            can_stroll.unwrap_or(false) && stride::available(&window, id),
        )),
        "complete" => {
            chat.renderer_action(id, &source, &value, revision, can_put_book.unwrap_or(false))
        }
        "invite" | "cancel" => chat.life_action(id, &source, &value, revision),
        _ => Err("unknown life action".into()),
    }
}

#[tauri::command]
fn pet_interact(window: WebviewWindow, touch_type: String) -> Result {
    let id = id_of(window.label(), "pet")?;
    let host = window.state::<Host>();
    host.last_active_pet.store(id as u8, Relaxed);
    let chat = window.state::<chat::Chat>();
    if matches!(touch_type.as_str(), "pet" | "poke" | "tail") {
        chat.record_touch(id, &touch_type);
    }
    Ok(())
}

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
        (Some(id), _, "ready") | (_, Some(id), "ready") => {
            if pet.is_some() && host.mask(label).is_none() {
                return Err("missing silhouette".into());
            }
            if bubble.is_some()
                && !window
                    .get_webview_window(&format!("pet-{id}"))
                    .is_some_and(|p| p.is_visible().unwrap_or(false))
            {
                return window.destroy().map_err(message);
            }
            window.show().map_err(message)?;
            if bubble.is_some() && !host.verify {
                window.set_focus().map_err(message)?;
            }
            host.ready.lock().map_err(message)?.insert(label.to_owned());
            if pet.is_some() {
                follow::reconcile(window.app_handle());
            }
            sync_pet_ui(window.app_handle(), id);
            Ok(())
        }
        (Some(id), _, "bubble") => open_bubble_mode(&window, id, false, "chat"),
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
        .invoke_handler(tauri::generate_handler![
            pet_action,
            pet_pack,
            pet_region,
            room::pet_room,
            stride::pet_stride,
            pet_open_panel,
            pet_set_pref,
            pet_interact,
            pet_life,
            chat_action,
            chat_draft,
            memory_action
        ])
        .on_window_event(on_window)
        .setup(|app| {
            let host = app.state::<Host>();
            let backend = if host.character.is_some() || host.verify && !host.verify_jetson {
                None
            } else {
                jetson::configured()
            };
            let store = if host.verify {
                ChatStore::in_memory()
            } else {
                app.path()
                    .app_local_data_dir()
                    .map(|p| ChatStore::desktop(p, host.character.as_ref().map(|c| c.id.as_str())))
                    .unwrap_or_else(|_| ChatStore::in_memory())
            };
            app.manage(room::Preferences::new(store.clone()));
            let handle = app.handle().clone();
            // Inspect exact keys. Resolving a missing path can return index.html.
            let has_reading = host.character.is_none() && handle
                .asset_resolver()
                .iter()
                .any(|(path, _)| path == "/rig-assets/mature/reading/manifest.json");
            let life_handle = handle.clone();
            let chat = chat::Chat::new(
                backend,
                store,
                has_reading,
                std::sync::Arc::new(move |id, phase| {
                    if let Some(pet) = handle.get_webview_window(&format!("pet-{id}")) {
                        let state = match phase {
                            ActivityPhase::Thinking => "thinking",
                            ActivityPhase::Speaking => "speaking",
                            ActivityPhase::Idle => "idle",
                        };
                        let _ = pet.eval(format!(
                            "window.dispatchEvent(new CustomEvent('aqua:activity',{{detail:'{state}'}}))"
                        ));
                    }
                }),
            );
            app.manage(chat.with_life_updates(std::sync::Arc::new(move |id, state| {
                if let Some(pet) = life_handle.get_webview_window(&format!("pet-{id}")) {
                    let _ = display_life(&pet, state);
                }
            })));
            if host.verify {
                verify::start(app.handle().clone());
            }
            for id in 1..=host.count {
                let pet = create(app.handle(), id, None)?;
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
        assert!(Host::parse(["--character".into()]).is_err());
        for args in [
            "--character x --pets 2",
            "--character x --verify-jetson",
            "--character x --verify-room",
            "--character x --character y",
        ] {
            let error = Host::parse(args.split_whitespace().map(String::from))
                .err()
                .unwrap();
            assert!(error.contains("one pet") || error == "unknown parameter");
        }
        assert!(Host::parse(["--verify".into(), "--verify-jetson".into()]).is_err());
        assert!(Host::parse(["--verify-life".into(), "--verify-jetson".into()]).is_err());
        let host = Host::parse(["--verify-life".into()]).unwrap();
        assert!(host.verify && host.verify_life && !host.verify_jetson);
        assert!(Host::parse(["--verify-room".into(), "--verify-jetson".into()]).is_err());
        let host = Host::parse(["--verify-room".into()]).unwrap();
        assert!(host.verify && host.verify_room && !host.verify_jetson);
        assert!(Host::parse(["--verify-stride".into(), "--verify-room".into()]).is_err());
        let host = Host::parse(["--verify-stride".into()]).unwrap();
        assert!(host.verify && host.verify_stride && !host.verify_jetson);
    }
}
