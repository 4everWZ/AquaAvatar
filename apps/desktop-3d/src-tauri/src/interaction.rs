//! desktop-v2 layout_at and interaction bridge adapted to the shared 3D host.
#[cfg(feature = "desktop-tauri")]
use super::DesktopHostState;
#[cfg(feature = "desktop-tauri")]
use tauri::{State, Window};

fn scale_bounds(
    origin: [i32; 2],
    area: [u32; 2],
    foot: [i32; 2],
    dpi: f64,
    percent: f64,
) -> Result<([i32; 2], [u32; 2], f64), String> {
    if !(40.0..=220.0).contains(&percent) || !dpi.is_finite() || dpi <= 0. || area.contains(&0) {
        return Err("缩放范围无效。".into());
    }
    let unit = (dpi * percent / 100.)
        .min(area[0] as f64 / 640.)
        .min(area[1] as f64 / 520.);
    let size = [(640. * unit).round() as u32, (520. * unit).round() as u32];
    let mut pos = [foot[0] - size[0] as i32 / 2, foot[1] - size[1] as i32];
    for axis in 0..2 {
        pos[axis] = pos[axis].clamp(
            origin[axis],
            origin[axis] + (area[axis] - size[axis]) as i32,
        );
    }
    Ok((pos, size, unit * 100. / dpi))
}

#[cfg(feature = "desktop-tauri")]
#[tauri::command]
pub fn desktop_scale(window: Window, percent: f64) -> Result<f64, String> {
    if window.label() != "main" {
        return Err("仅能编辑角色。".into());
    }
    let message = |e: tauri::Error| e.to_string();
    let monitor = window
        .current_monitor()
        .map_err(message)?
        .ok_or("显示器不可用")?;
    let area = monitor.work_area();
    let p = window.outer_position().map_err(message)?;
    let s = window.outer_size().map_err(message)?;
    let (xy, size, actual) = scale_bounds(
        [area.position.x, area.position.y],
        [area.size.width, area.size.height],
        [p.x + s.width as i32 / 2, p.y + s.height as i32],
        monitor.scale_factor(),
        percent,
    )?;
    window
        .set_size(tauri::PhysicalSize::new(size[0], size[1]))
        .map_err(message)?;
    window
        .set_position(tauri::PhysicalPosition::new(xy[0], xy[1]))
        .map_err(message)?;
    Ok(actual)
}

// Only an in-window point is needed for dynamic silhouette hit testing.
// No global pointer coordinates go to the renderer or the model.
#[cfg(feature = "desktop-tauri")]
#[tauri::command]
pub fn desktop_cursor(window: Window) -> Option<[f64; 2]> {
    if window.label() != "main" {
        return None;
    }
    let point = window.cursor_position().ok()?;
    let origin = window.inner_position().ok()?;
    let size = window.inner_size().ok()?;
    let px = (point.x - origin.x as f64) / size.width as f64;
    let py = (point.y - origin.y as f64) / size.height as f64;
    ((0.0..1.0).contains(&px) && (0.0..1.0).contains(&py)).then_some([px, py])
}

#[cfg(feature = "desktop-tauri")]
#[tauri::command]
pub fn desktop_touch(state: State<'_, DesktopHostState>, kind: String) -> Result<String, String> {
    if !matches!(kind.as_str(), "pet" | "poke" | "tail") {
        return Err("未知接触。".into());
    }
    state.chat.record_touch(1, &kind);
    state
        .chat
        .world_context(1)
        .map(|(world, _)| world.mood)
        .ok_or_else(|| "状态不可用。".into())
}

#[cfg(feature = "desktop-tauri")]
#[tauri::command]
pub fn desktop_posture(
    state: State<'_, DesktopHostState>,
    action: String,
) -> Result<aqua_companion::life::LifeSnapshot, String> {
    let life = state.chat.world_context(1).ok_or("状态不可用。")?.0.life;
    let (source, value) = match action.as_str() {
        "invite" if life.pending.is_some() => ("cancel", ""),
        "invite" => ("invite", "nap"),
        "eat" | "sit" | "nap" | "read" | "idle" => ("menu", action.as_str()),
        _ => return Err("未注册的动作。".into()),
    };
    state
        .chat
        .renderer_action(1, source, value, life.revision, false)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn editing_keeps_the_foot_anchor_and_clamps_at_work_area_edges() {
        let at = |pct| scale_bounds([-1920, -50], [1920, 1000], [-900, 900], 1.25, pct);
        let (pos, size, _) = at(80.).unwrap();
        assert_eq!(pos, [-1220, 380]);
        assert_eq!(size, [640, 520]);
        assert_eq!(at(220.).unwrap().0[1], -50);
        assert!(at(39.).is_err());
        assert!(at(f64::NAN).is_err());
    }
}
