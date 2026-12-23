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
pub fn desktop_touch(state: State<'_, DesktopHostState>, kind: String) -> Result<serde_json::Value, String> {
    if !matches!(kind.as_str(), "pet" | "poke" | "tail") {
        return Err("未知接触。".into());
    }
    let (accepted,mood)=state.chat.record_touch(1,&kind).ok_or_else(|| "状态不可用。".to_owned())?;
    Ok(serde_json::json!({"accepted":accepted,"mood":mood}))
}

#[cfg(feature = "desktop-tauri")]
#[tauri::command]
pub fn desktop_posture(
    window: Window,
    state: State<'_, DesktopHostState>,
    action: String,
) -> Result<aqua_companion::life::LifeSnapshot, String> {
    super::desktop::apply_desktop_posture(&window, &state, &action)
}

// Test-only native OS hit resolution. WindowFromPoint runs on the UI thread
// with one known, own bottom window. No input desktop, external HWND or cursor.
#[cfg(all(feature = "desktop-tauri", target_os = "windows"))]
#[tauri::command]
pub async fn verify_editor_route(window: Window, point:[f64;2]) -> Result<serde_json::Value,String> {
    use windows_sys::Win32::{Foundation::{HWND, LPARAM, LRESULT, WPARAM, POINT, RECT},
        UI::WindowsAndMessaging::*};
    use std::sync::{atomic::{AtomicU32, Ordering}, mpsc};
    static HITS:AtomicU32=AtomicU32::new(0);
    static DOWNS:AtomicU32=AtomicU32::new(0);
    unsafe extern "system" fn bottom_proc(hwnd:HWND,msg:u32,w:WPARAM,l:LPARAM)->LRESULT {
        if msg==WM_NCHITTEST {HITS.fetch_add(1,Ordering::Relaxed);return HTCLIENT as LRESULT;}
        if msg==WM_LBUTTONDOWN {DOWNS.fetch_add(1,Ordering::Relaxed);}
        DefWindowProcW(hwnd,msg,w,l)
    }
    if window.label()!="main" || !cfg!(debug_assertions)
      || !std::env::args().any(|a|a=="--with-editor-routing")
      || !point.iter().all(|v|v.is_finite() && *v>=0. && *v<1.) {
        return Err("private editor fixture only".into());
    }
    let main=window.clone();
    let (tx,rx)=mpsc::sync_channel(1);
    window.run_on_main_thread(move||{
        let run=||->Result<serde_json::Value,String>{
            if !super::bubble_edge::host::private_test_desktop(){return Err("private desktop required".into());}
            let upper=main.hwnd().map_err(|e|e.to_string())?.0 as HWND;
            let origin=main.inner_position().map_err(|e|e.to_string())?;
            let size=main.inner_size().map_err(|e|e.to_string())?;
            let mut rect:RECT=unsafe{std::mem::zeroed()};
            let static_class:Vec<u16>="STATIC".encode_utf16().chain(Some(0)).collect();
            unsafe {
                if IsWindowVisible(upper)==0 || GetWindowRect(upper,&mut rect)==0 {
                    return Err("real main HWND must be visible on private desktop".into());
                }
                let bottom=CreateWindowExW(0,static_class.as_ptr(),std::ptr::null(),
                    WS_POPUP|0x100,rect.left,rect.top,rect.right-rect.left,rect.bottom-rect.top,
                    std::ptr::null_mut(),std::ptr::null_mut(),std::ptr::null_mut(),std::ptr::null());
                if bottom.is_null(){return Err("owned test bottom creation failed".into());}
                let run_probe=||->Result<serde_json::Value,String>{
                    let prev=SetWindowLongPtrW(bottom,GWLP_WNDPROC,bottom_proc as *const () as isize);
                    if prev==0 {return Err("bottom wndproc not installed".into());}
                    ShowWindow(bottom,SW_SHOWNOACTIVATE);
                    if SetWindowPos(bottom,HWND_BOTTOM,0,0,0,0,SWP_NOMOVE|SWP_NOSIZE|SWP_NOACTIVATE)==0 {
                        return Err("bottom positioning failed".into());
                    }
                    let p=POINT{x:origin.x+(point[0]*size.width as f64).floor() as i32,
                        y:origin.y+(point[1]*size.height as f64).floor() as i32};
                    let style=GetWindowLongPtrW(upper,GWL_EXSTYLE);
                    HITS.store(0,Ordering::Relaxed);DOWNS.store(0,Ordering::Relaxed);
                    let hwnd=WindowFromPoint(p);
                    let root=if hwnd.is_null(){hwnd}else{GetAncestor(hwnd,GA_ROOT)};
                    let dest=if root==bottom {"bottom"} else if root==upper {"aqua"} else {"unexpected"};
                    Ok(serde_json::json!({"destination":dest,
                        "transparent":style&(WS_EX_TRANSPARENT as isize)!=0,
                        "bottomNativeHitTests":HITS.load(Ordering::Relaxed),
                        "actualMouseDown":DOWNS.load(Ordering::Relaxed),
                        "physical":[size.width,size.height]}))
                };
                let result=run_probe();DestroyWindow(bottom);result
            }
        };
        let _=tx.send(run());
    }).map_err(|e|e.to_string())?;
    tauri::async_runtime::spawn_blocking(move||rx.recv_timeout(std::time::Duration::from_secs(5)))
        .await.map_err(|e|e.to_string())?
        .map_err(|e|e.to_string())?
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
