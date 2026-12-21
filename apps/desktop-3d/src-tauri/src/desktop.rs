use std::path::PathBuf;

fn model_path(form: &str) -> Result<PathBuf, String> {
    let file = match form {
        "chibi" => "chibi_v1/aqua_chibi_v1.glb",
        "mature" => "mature_v1/aqua_mature_v1.glb",
        _ => return Err("不支持此形态。".into()),
    };
    Ok(PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../../.local/models")
        .join(file))
}

// The host owns physical coordinates, including monitors left of the primary display.
fn placement(
    origin: [i32; 2],
    area: [u32; 2],
    size: [u32; 2],
    current: [i32; 2],
    target: Option<[f64; 2]>,
) -> Result<([i32; 2], [f64; 2]), String> {
    let mut xy = current;
    let mut normalized = [0.; 2];
    for axis in 0..2 {
        let span = f64::from(area[axis].saturating_sub(size[axis]));
        if let Some(goal) = target {
            if !(0.0..=1.0).contains(&goal[axis]) {
                return Err("目标超出工作区。".into());
            }
            xy[axis] = (f64::from(origin[axis]) + goal[axis] * span).round() as i32;
        }
        if span > 0. {
            normalized[axis] =
                ((f64::from(xy[axis]) - f64::from(origin[axis])) / span).clamp(0., 1.);
        }
    }
    Ok((xy, normalized))
}

#[cfg(feature = "desktop-tauri")]
use super::*;
#[cfg(feature = "desktop-tauri")]
use tauri::{Manager, State, Window};

#[cfg(feature = "desktop-tauri")]
use std::sync::atomic::{AtomicBool, Ordering};

#[cfg(feature = "desktop-tauri")]
#[derive(Default)]
pub struct StrollPlanner {
    backend: Option<Arc<dyn aqua_companion::chat::Backend>>,
    active: Mutex<Option<(u64, Arc<AtomicBool>)>>,
}

#[cfg(feature = "desktop-tauri")]
impl StrollPlanner {
    pub fn cancel(&self, revision: Option<u64>) {
        if let Ok(mut active) = self.active.lock() {
            if let Some((_, cancel)) = active.take_if(|(id, _)| revision.is_none_or(|r| r == *id)) {
                cancel.store(true, Ordering::Release);
            }
        }
    }

    fn start(&self, revision: u64) -> Option<Arc<AtomicBool>> {
        let mut active = self.active.lock().ok()?;
        let cancel = Arc::new(AtomicBool::new(false));
        if let Some((_, prior)) = active.replace((revision, cancel.clone())) {
            prior.store(true, Ordering::Release);
        }
        Some(cancel)
    }
}

#[cfg(feature = "desktop-tauri")]
fn verifying() -> bool {
    cfg!(debug_assertions) && std::env::args().any(|a| a == "--verify-desktop")
}

#[cfg(feature = "desktop-tauri")]
pub fn setup(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    if verifying() {
        app.manage(DesktopHostState::new_ephemeral());
    } else {
        let data = app.path().app_local_data_dir()?;
        let mut host = DesktopHostState::new_ephemeral();
        host.planner.backend = aqua_companion::jetson::configured();
        host.chat = Chat::new(
            host.planner.backend.clone(),
            ChatStore::desktop(data, None),
            true,
            Arc::new(|_, _| {}),
        );
        app.manage(host);
        app.get_webview_window("main").ok_or("缺少主窗口")?.show()?;
    }
    Ok(())
}

#[cfg(feature = "desktop-tauri")]
#[tauri::command]
pub fn avatar_asset(form: String) -> Result<tauri::ipc::Response, String> {
    std::fs::read(model_path(&form)?)
        .map(tauri::ipc::Response::new)
        .map_err(|_| "本地模型不可用。".into())
}

#[cfg(feature = "desktop-tauri")]
#[tauri::command]
pub fn avatar_form(state: State<'_, DesktopHostState>, form: String) -> Result<(), String> {
    model_path(&form)?;
    state.chat.set_form(1, &form);
    Ok(())
}

#[cfg(feature = "desktop-tauri")]
#[tauri::command]
pub fn window_location(
    window: Window,
    state: State<'_, DesktopHostState>,
    target: Option<[f64; 2]>,
    stroll: Option<u64>,
) -> Result<[f64; 2], String> {
    if target.is_some() && stroll.is_some_and(|revision| !state.chat.stride_allowed(1, revision)) {
        return Err("散步已结束。".into());
    }
    let monitor = window
        .current_monitor()
        .map_err(|e| e.to_string())?
        .ok_or("显示器不可用")?;
    let area = monitor.work_area();
    let size = window.outer_size().map_err(|e| e.to_string())?;
    let pos = window.outer_position().map_err(|e| e.to_string())?;
    let measure = |point, request| {
        placement(
            [area.position.x, area.position.y],
            [area.size.width, area.size.height],
            [size.width, size.height],
            point,
            request,
        )
    };
    let (xy, location) = measure([pos.x, pos.y], target)?;
    if target.is_none() || xy == [pos.x, pos.y] {
        return Ok(location);
    }
    window
        .set_position(tauri::PhysicalPosition::new(xy[0], xy[1]))
        .map_err(|e| e.to_string())?;
    let actual = window.outer_position().map_err(|e| e.to_string())?;
    Ok(measure([actual.x, actual.y], None)?.1)
}

#[cfg(feature = "desktop-tauri")]
#[tauri::command]
pub fn desktop_status(state: State<'_, DesktopHostState>) -> Result<serde_json::Value, String> {
    Ok(serde_json::json!({
        "verifying": verifying(),
        "chat": state.chat.action(1, "state", "")?,
    }))
}

#[cfg(feature = "desktop-tauri")]
#[tauri::command]
pub fn desktop_life(
    state: State<'_, DesktopHostState>,
    visible: bool,
    allow_stroll: bool,
) -> Result<serde_json::Value, String> {
    if !visible || !allow_stroll {
        state.planner.cancel(None);
    }
    let life = state.chat.desktop_poll(1, visible, allow_stroll)?;
    Ok(serde_json::json!({
        "life": life, "catalog": state.chat.reading_catalog(1)
    }))
}

#[cfg(feature = "desktop-tauri")]
#[tauri::command]
pub fn desktop_read(
    state: State<'_, DesktopHostState>,
    action: aqua_companion::reading::ReadingAction,
    revision: u64,
) -> Result<aqua_companion::life::LifeSnapshot, String> {
    state.chat.reading_action(1, &action, revision)
}

#[cfg(feature = "desktop-tauri")]
#[tauri::command]
pub fn desktop_verify(app: tauri::AppHandle, passed: bool, stage: String) {
    if verifying() {
        println!("desktop verification {passed} {stage}");
        app.exit(if passed { 0 } else { 1 });
    }
}

#[cfg(feature = "desktop-tauri")]
#[tauri::command]
pub async fn stroll_goal(
    app: tauri::AppHandle,
    revision: u64,
    x: f64,
    use_jetson: bool,
) -> Result<Option<aqua_companion::omni_router::StrollGoal>, String> {
    let state = app.state::<DesktopHostState>();
    let Some((world, _)) = state.chat.world_context(1) else {
        return Ok(None);
    };
    if world.life.revision != revision || !state.chat.stride_allowed(1, revision) {
        return Ok(None);
    }
    let Some(cancel) = state.planner.start(revision) else {
        return Ok(None);
    };
    let backend = if use_jetson {
        state.planner.backend.clone()
    } else {
        None
    };
    let worker = cancel.clone();
    let goal = tauri::async_runtime::spawn_blocking(move || {
        aqua_companion::omni_router::propose_stroll(backend.as_deref(), &world, x, &worker)
    })
    .await
    .map_err(|_| "自主移动提议失败。")?;
    Ok(goal.filter(|_| !cancel.load(Ordering::Acquire) && state.chat.stride_allowed(1, revision)))
}

#[cfg(feature = "desktop-tauri")]
#[tauri::command]
pub fn stroll_end(
    state: State<'_, DesktopHostState>,
    revision: u64,
    completed: bool,
) -> Result<(), String> {
    state.planner.cancel(Some(revision));
    let action = if completed { "complete" } else { "cancel" };
    state
        .chat
        .renderer_action(1, action, "stroll", revision, false)
        .map(|_| ())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(feature = "desktop-tauri")]
    #[test]
    fn old_cancellation_cannot_revoke_new_movement() {
        let planner = StrollPlanner::default();
        let old = planner.start(5).unwrap();
        let new = planner.start(6).unwrap();
        planner.cancel(Some(5));
        assert!(old.load(Ordering::Acquire));
        assert!(!new.load(Ordering::Acquire));
        planner.cancel(None);
        assert!(new.load(Ordering::Acquire));
    }

    #[test]
    fn fixed_assets_only() {
        assert!(model_path("../../private").is_err());
        for name in ["mature", "chibi"] {
            assert!(model_path(name)
                .unwrap()
                .ends_with(format!("aqua_{name}_v1.glb")));
        }
    }

    #[test]
    fn work_area_round_trip_including_negative_origins() {
        let project = |pos, goal| placement([-1920, -40], [1920, 1040], [420, 520], pos, goal);
        let (pos, p) = project([0, 0], Some([1., 0.])).unwrap();
        assert_eq!(pos, [-420, -40]);
        assert_eq!(project(pos, None).unwrap().1, p);
        assert_eq!(project(pos, Some([0., 1.])).unwrap().0, [-1920, 480]);
        assert!(project(pos, Some([-0.01, 1.])).is_err());
        assert!(project(pos, Some([0., f64::NAN])).is_err());
        assert_eq!(
            placement([0; 2], [200; 2], [500; 2], pos, Some([1.; 2]))
                .unwrap()
                .0,
            [0; 2]
        );
    }
}
