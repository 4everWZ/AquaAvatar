//! desktop-v2 layout_at and interaction bridge adapted to the shared 3D host.
#[cfg(feature = "desktop-tauri")]
use super::DesktopHostState;
#[cfg(feature = "desktop-tauri")]
use tauri::{State, Window};

use super::window_content_layout::scale_bounds;
#[cfg(feature = "desktop-tauri")]
use super::window_content_layout::EditorVisual;
#[cfg(feature = "desktop-tauri")]
use super::window_content_layout::{anchored_position,content_margins,extend_horizontal};

#[cfg(feature="desktop-tauri")]
fn physical_displays(monitors:&[tauri::Monitor])->Vec<super::workspace::WorkArea> {
    monitors.iter().map(|m|super::workspace::WorkArea{
        origin:[m.position().x,m.position().y],size:[m.size().width,m.size().height]
    }).collect()
}

#[cfg(feature="desktop-tauri")]
pub(crate) fn content_workspace(window:&Window,work:super::workspace::WorkArea,size:[u32;2],visual:Option<EditorVisual>,monitors:&[tauri::Monitor])->super::workspace::WorkArea {
    let Some(visual)=visual else{return work;};
    // Insets use actual client pixels. Do not admit offscreen space for
    // an unexpectedly decorated or otherwise mismatched window.
    if window.inner_size().ok().map(|s|[s.width,s.height])!=Some(size) {return work;}
    let Ok(dpi)=window.scale_factor() else {return work;};
    extend_horizontal(work,&physical_displays(monitors),content_margins(visual,size,dpi))
}
#[cfg(feature = "desktop-tauri")]
#[tauri::command]
pub fn desktop_scale(window: Window,state:State<'_,DesktopHostState>,percent: f64,visual:Option<EditorVisual>,previous_visual:Option<EditorVisual>,content_layout:Option<bool>) -> Result<serde_json::Value, String> {
    if window.label() != "main" {
        return Err("仅能编辑角色。".into());
    }
    let message = |e: tauri::Error| e.to_string();
    let old_inner=window.inner_position().map_err(message)?;
    let old_size=window.inner_size().map_err(message)?;
    let owned_content=content_layout==Some(true);
    if owned_content&&!visual.is_some_and(|v|v.valid()){return Err("缺少实际角色内容边界。".into());}
    let visible_anchor=match previous_visual.or(visual) {
        Some(v) if v.valid()=>Some(v.screen_anchor([old_inner.x,old_inner.y],[old_size.width,old_size.height])),
        Some(_)=>return Err("角色可见边界不可用。".into()),
        None=>None,
    };
    // Any monitor choice and coordinate conversion is native physical px.
    // The foot/seat anchor, rather than a largely transparent HWND, selects DPI.
    let monitor=if let Some([x,y])=visible_anchor {window.monitor_from_point(x,y).map_err(message)?}
        else{window.current_monitor().map_err(message)?}.ok_or("显示器不可用")?;
    let area = monitor.work_area();
    let p = window.outer_position().map_err(message)?;
    let s = window.outer_size().map_err(message)?;
    let (mut xy,size,actual)=if let (Some(v),Some(anchor))=(visual,visible_anchor){
        let old=[s.width,s.height];
        let (_,size,actual)=scale_bounds([area.position.x,area.position.y],[area.size.width,area.size.height],
            [p.x,p.y],monitor.scale_factor(),percent)?;
        let full=super::workspace::WorkArea{origin:[area.position.x,area.position.y],size:[area.size.width,area.size.height]};
        let range=if owned_content&&old==[old_size.width,old_size.height]{
            extend_horizontal(full,&physical_displays(&window.available_monitors().unwrap_or_default()),content_margins(v,size,monitor.scale_factor()))
        }else{full};
        (anchored_position(range,size,anchor,v)?,size,actual)
    }else{scale_bounds(
        [area.position.x, area.position.y],
        [area.size.width, area.size.height],
        [p.x + s.width as i32 / 2, p.y + s.height as i32],
        monitor.scale_factor(),
        percent,
    )?};
    // set_position addresses outer HWND, the measured renderer lives in client pixels.
    if visual.is_some(){xy[0]+=p.x-old_inner.x;xy[1]+=p.y-old_inner.y;}
    // A native size write and position write are one layout operation. If
    // any later step fails, restore the previous measured HWND before
    // claiming that a renderer's content geometry owns it.
    let restore=||{
        window.set_size(s).map_err(message)?;
        window.set_position(p).map_err(message)?;
        Ok::<_,String>(())
    };
    let result=(||{
        window.set_size(tauri::PhysicalSize::new(size[0],size[1])).map_err(message)?;
        window.set_position(tauri::PhysicalPosition::new(xy[0],xy[1])).map_err(message)?;
        let receipt=if owned_content {
            let inner=window.inner_size().map_err(message)?;
            let dpi=window.scale_factor().map_err(message)?;
            serde_json::json!({"percent":super::window_content_layout::viewport_scale(inner.height,dpi),"size":[inner.width,inner.height],"scaleFactor":dpi})
        }else{serde_json::json!(actual)};
        let mut owner=state.own_drag.lock().map_err(|_|"布局不可用。")?;
        owner.layout=if owned_content{visual}else{None};
        Ok::<_,String>(receipt)
    })();
    match result{
        Ok(receipt)=>Ok(receipt),
        Err(error)=>if restore().is_ok(){Err(error)}else{Err(format!("{error} 旧窗口布局也未恢复。"))}
    }
}

// Tauri's decorations=false changes the client calculation, but Tao still
// writes caption/edge bits for ordinary top-level windows. Eliminate those
// actual Win32 decoration bits, including subsequent framework style updates.
#[cfg(all(feature="desktop-tauri",target_os="windows"))]
fn pet_shell_style(index:i32,flags:u32)->u32 {
    use windows_sys::Win32::UI::WindowsAndMessaging::*;
    let remove=match index {
        GWL_STYLE=>WS_CAPTION|WS_THICKFRAME|WS_BORDER|WS_DLGFRAME,
        GWL_EXSTYLE=>WS_EX_WINDOWEDGE|WS_EX_CLIENTEDGE|WS_EX_DLGMODALFRAME,
        _=>0,
    };
    flags & !remove
}

// A single main-HWND subclass preserves the shell contract. No caption
// dragging, maximize, or dressing the transparent client as a normal window.
// All other window messages, including DPI, focus, normal sizing and cursor
// passthrough, continue through the unchanged Tao/WebView2 chain.
#[cfg(all(feature="desktop-tauri",target_os="windows"))]
pub(crate) fn protect_pet_shell(window:&tauri::WebviewWindow)->Result<(),String>{
    use windows_sys::Win32::{
        Foundation::{HWND,WPARAM,LPARAM,LRESULT,GetLastError,SetLastError},
        Graphics::Dwm::{DwmSetWindowAttribute,DwmGetWindowAttribute,DWMWA_BORDER_COLOR,DWMWA_COLOR_NONE},
        UI::{Shell::{SetWindowSubclass,GetWindowSubclass,RemoveWindowSubclass,DefSubclassProc},
             WindowsAndMessaging::*},
    };
    unsafe extern "system" fn main_shell(hwnd:HWND,msg:u32,wp:WPARAM,lp:LPARAM,id:usize,_ref:usize)->LRESULT{
        if msg==WM_SYSCOMMAND&&(wp&0xfff0)==SC_MAXIMIZE as usize{return 0;}
        if msg==WM_STYLECHANGING && lp!=0 && matches!(wp as i32,GWL_STYLE|GWL_EXSTYLE) {
            // STYLESTRUCT belongs to Windows for the duration of this message.
            // Mask before and after the framework handlers so its normal
            // visibility/transparency/resizing state cannot restore edge bits.
            let change=lp as *mut STYLESTRUCT;
            unsafe{(*change).styleNew=pet_shell_style(wp as i32,(*change).styleNew);}
            let result=unsafe{DefSubclassProc(hwnd,msg,wp,lp)};
            unsafe{(*change).styleNew=pet_shell_style(wp as i32,(*change).styleNew);}
            return result;
        }
        if msg==WM_NCDESTROY{unsafe {RemoveWindowSubclass(hwnd,Some(main_shell),id);}}
        unsafe {DefSubclassProc(hwnd,msg,wp,lp)}
    }
    if window.label()!="main"{return Err("宠物壳保护仅限主窗口。".into());}
    let hwnd=window.hwnd().map_err(|e|e.to_string())?.0 as HWND;
    const MAIN_GUARD:usize=0xA51C;
    if unsafe {SetWindowSubclass(hwnd,Some(main_shell),MAIN_GUARD,0)}==0{return Err("宠物窗口保护未安装。".into());}
    let mut reference=0usize;
    if unsafe {GetWindowSubclass(hwnd,Some(main_shell),MAIN_GUARD,&mut reference)}==0||reference!=0{
        unsafe {RemoveWindowSubclass(hwnd,Some(main_shell),MAIN_GUARD);}
        return Err("宠物窗口保护未确认。".into());
    }

    let read=|index:i32|->Result<u32,String>{
        unsafe{SetLastError(0);}
        let value=unsafe{GetWindowLongPtrW(hwnd,index)};
        let error=unsafe{GetLastError()};
        if value==0&&error!=0{return Err(format!("宠物窗口样式读取失败：{error}"));}
        Ok(value as u32)
    };
    let mut changed=false;
    for index in [GWL_STYLE,GWL_EXSTYLE]{
        let current=read(index)?;
        let wanted=pet_shell_style(index,current);
        if current!=wanted{
            unsafe{SetLastError(0);}
            let previous=unsafe{SetWindowLongPtrW(hwnd,index,wanted as i32 as isize)};
            let error=unsafe{GetLastError()};
            if previous==0&&error!=0{return Err(format!("宠物窗口样式设置失败：{error}"));}
            changed=true;
        }
    }
    if changed&&unsafe{SetWindowPos(hwnd,std::ptr::null_mut(),0,0,0,0,
        SWP_NOMOVE|SWP_NOSIZE|SWP_NOZORDER|SWP_NOACTIVATE|SWP_FRAMECHANGED)}==0{
        return Err("宠物窗口非客户区刷新失败。".into());
    }
    for index in [GWL_STYLE,GWL_EXSTYLE]{
        let actual=read(index)?;
        if pet_shell_style(index,actual)!=actual{return Err("宠物窗口实际非客户区样式未清除。".into());}
    }
    // On an active supported DWM also request no compositor-drawn perimeter.
    // A private non-input/older compositor may reject this attribute; we
    // already confirmed the platform decoration bits independently above.
    let color=DWMWA_COLOR_NONE;
    let hr=unsafe{DwmSetWindowAttribute(hwnd,DWMWA_BORDER_COLOR as u32,&color as *const u32 as *const _,4)};
    if hr>=0 {
        let mut actual=0u32;
        let got=unsafe{DwmGetWindowAttribute(hwnd,DWMWA_BORDER_COLOR as u32,&mut actual as *mut u32 as *mut _,4)};
        if got<0||actual!=color{eprintln!("Aqua main compositor border readback unavailable");}
    }
    Ok(())
}

// Explicit owner drag: never ask Windows to enter caption moving/sizing,
// Snap, or maximize. The only sampled screen point is the physical held
// mouse location on a real, already-selected pet gesture. No client pixel
// or screen coordinate is returned to life/model code.
#[cfg(feature="desktop-tauri")]
#[derive(Default)]
pub(crate) struct OwnDragState { serial:u64, held:Option<OwnDrag>, pub(crate) layout:Option<EditorVisual> }
#[cfg(feature="desktop-tauri")]
struct OwnDrag { id:u64, epoch:u64, grip:[f64;2] }

fn drag_in_work_area(origin:[i32;2],area:[u32;2],size:[u32;2],cursor:[f64;2],grip:[f64;2])->Result<[i32;2],String>{
    if size.contains(&0)||(0..2).any(|i|size[i]>area[i]||!cursor[i].is_finite()||!grip[i].is_finite()) {
        return Err("当前工作区无法完整容纳角色。".into());
    }
    let mut xy=[0;2];
    for i in 0..2 {
        let high=i64::from(origin[i])+i64::from(area[i]-size[i]);
        xy[i]=(cursor[i]-grip[i]*f64::from(size[i])).round().clamp(f64::from(origin[i]),high as f64) as i32;
    }
    Ok(xy)
}

#[cfg(feature="desktop-tauri")]
#[tauri::command]
pub fn desktop_drag(window:Window,state:State<'_,DesktopHostState>,action:String,token:Option<u64>,probe_point:Option<[i32;2]>)->Result<serde_json::Value,String>{
    use std::sync::atomic::Ordering;
    use super::workspace::{WorkArea,navigation_workspace};
    if window.label()!="main" { return Err("仅主角色可移动。".into()); }
    let mut owner=state.own_drag.lock().map_err(|_|"拖动不可用。")?;
    if action=="end" {
        let released=owner.held.as_ref().is_some_and(|d|Some(d.id)==token && d.epoch==state.decision_epoch.load(Ordering::Acquire));
        if owner.held.as_ref().is_some_and(|d|Some(d.id)==token){owner.held=None;}
        return Ok(serde_json::json!({"ended":true,"released":released}));
    }
    if !matches!(action.as_str(),"begin"|"move") {return Err("未知拖动请求。".into());}
    let msg=|e:tauri::Error|e.to_string();
    let private_probe=probe_point.is_some();
    if private_probe&&!(super::desktop::packaged_editor_routing_check()&&super::bubble_edge::host::on_named_non_input_scratch_desktop()) {
        return Err("仅自有隔离拖动验收。".into());
    }
    if !window.is_visible().map_err(msg)?||window.is_minimized().map_err(msg)?||window.is_maximized().map_err(msg)? {
        owner.held=None;return Err("角色窗口不可移动。".into());
    }
    #[cfg(windows)]
    if !private_probe&&unsafe {
        use windows_sys::Win32::UI::{Input::KeyboardAndMouse::GetAsyncKeyState,WindowsAndMessaging::{GetSystemMetrics,SM_SWAPBUTTON}};
        GetAsyncKeyState(if GetSystemMetrics(SM_SWAPBUTTON)!=0 {2}else{1})
    }>=0 {
        owner.held=None;return Err("鼠标已释放。".into());
    }
    let cursor=if let Some(p)=probe_point{p.map(f64::from)}else{let p=window.cursor_position().map_err(msg)?;[p.x,p.y]};
    if cursor.iter().any(|p|!p.is_finite()){owner.held=None;return Err("鼠标位置不可用。".into());}
    let p=window.outer_position().map_err(msg)?;let s=window.outer_size().map_err(msg)?;
    let size=[s.width,s.height];let pos=[p.x,p.y];let dpi=window.scale_factor().map_err(msg)?;
    if size.contains(&0){owner.held=None;return Err("角色窗口尺寸不可用。".into());}
    let epoch=state.decision_epoch.load(Ordering::Acquire);
    if action=="begin" {
        owner.held=None;
        if token.is_some()||(!private_probe&&(0..2).any(|i|cursor[i]<f64::from(pos[i])-32.||cursor[i]>f64::from(pos[i])+f64::from(size[i])+32.)){
            return Err("拖动起点已离开角色。".into());
        }
        owner.serial=owner.serial.checked_add(1).ok_or("拖动编号耗尽。")?;
        let id=owner.serial;
        let grip=[0,1].map(|i|(cursor[i]-f64::from(pos[i]))/f64::from(size[i]));
        owner.held=Some(OwnDrag{id,epoch,grip});
        return Ok(serde_json::json!({"token":id,"position":pos,"size":size,"scaleFactor":dpi,
            "resizable":window.is_resizable().map_err(msg)?,"maximizable":window.is_maximizable().map_err(msg)?}));
    }
    let Some(d)=owner.held.as_ref() else{return Err("拖动已结束。".into());};
    if Some(d.id)!=token{return Err("过期拖动请求。".into());}
    if d.epoch!=epoch{owner.held=None;return Err("拖动授权已失效。".into());}
    let grip=d.grip;let id=d.id;
    let at=[0,1].map(|i|(cursor[i]-grip[i]*f64::from(size[i])).round() as i32);
    let monitor=window.monitor_from_point(cursor[0],cursor[1]).map_err(msg)?.or(window.current_monitor().map_err(msg)?).ok_or("显示器不可用。")?;
    let area_of=|m:&tauri::Monitor|{let a=m.work_area();WorkArea{origin:[a.position.x,a.position.y],size:[a.size.width,a.size.height]}};
    let current=area_of(&monitor);
    let monitors=window.available_monitors().unwrap_or_default();
    let areas:Vec<_>=monitors.iter().map(area_of).collect();
    let work=content_workspace(&window,navigation_workspace(&areas,current,at,size)?,size,owner.layout,&monitors);
    let xy=drag_in_work_area(work.origin,work.size,size,cursor,grip)?;
    if xy!=pos{window.set_position(tauri::PhysicalPosition::new(xy[0],xy[1])).map_err(msg)?;}
    let actual=window.outer_position().map_err(msg)?;let actual_size=window.outer_size().map_err(msg)?;
    Ok(serde_json::json!({"token":id,"beforePosition":pos,"position":[actual.x,actual.y],"size":[actual_size.width,actual_size.height],"scaleFactor":window.scale_factor().map_err(msg)?,"work":[work.origin[0],work.origin[1],work.size[0] as i32,work.size[1] as i32]}))
}

// Only an in-window point is needed for dynamic silhouette hit testing.
// No global pointer coordinates go to the renderer or the model.
#[cfg(feature = "desktop-tauri")]
#[tauri::command]
pub fn desktop_cursor(window: Window) -> Result<Option<[f64; 2]>, String> {
    if window.label() != "main" {
        return Ok(None);
    }
    // Outside is valid observation; native sampling errors are not.
    let point = window.cursor_position().map_err(|e| e.to_string())?;
    let origin = window.inner_position().map_err(|e| e.to_string())?;
    let size = window.inner_size().map_err(|e| e.to_string())?;
    if size.width == 0 || size.height == 0 || !point.x.is_finite() || !point.y.is_finite() {
        return Err("当前鼠标位置不可用。".into());
    }
    let px = (point.x - origin.x as f64) / size.width as f64;
    let py = (point.y - origin.y as f64) / size.height as f64;
    Ok(((0.0..1.0).contains(&px) && (0.0..1.0).contains(&py)).then_some([px, py]))
}

#[cfg(feature = "desktop-tauri")]
#[tauri::command]
pub fn desktop_touch(state: State<'_, DesktopHostState>, kind: String, revision: u64) -> Result<serde_json::Value, String> {
    if !matches!(kind.as_str(), "pet" | "poke" | "tail") {
        return Err("未知接触。".into());
    }
    let (accepted,mood,woke)=state.chat.record_desktop_touch(1,&kind,Some(revision)).ok_or_else(|| "状态不可用。".to_owned())?;
    if accepted { super::bubble_edge::host::cancel_lean(&state); }
    Ok(serde_json::json!({"accepted":accepted,"mood":mood,"woke":woke}))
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
pub async fn verify_editor_route(window: Window,state:State<'_,DesktopHostState>, point:[f64;2]) -> Result<serde_json::Value,String> {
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
    let packaged=state.preview_air_ball && super::desktop::packaged_editor_routing_check();
    let debug=cfg!(debug_assertions) && std::env::args().any(|a|a=="--with-editor-routing") && super::bubble_edge::host::private_test_desktop();
    if window.label()!="main" || !(debug||packaged)
      || !point.iter().all(|v|v.is_finite() && *v>=0. && *v<1.) {
        return Err("private editor fixture only".into());
    }
    let main=window.clone();
    let (tx,rx)=mpsc::sync_channel(1);
    window.run_on_main_thread(move||{
        let run=||->Result<serde_json::Value,String>{
            if !(debug && super::bubble_edge::host::private_test_desktop() || packaged && super::desktop::packaged_editor_routing_check()) {return Err("private desktop required".into());}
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
                        "physical":[size.width,size.height],"physicalOrigin":[origin.x,origin.y]}))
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
    #[cfg(all(feature="desktop-tauri",target_os="windows"))]
    #[test]
    fn pet_shell_removes_only_nonclient_decorations_across_framework_style_changes(){
        use windows_sys::Win32::UI::WindowsAndMessaging::*;
        let base=WS_POPUP|WS_CLIPSIBLINGS|WS_SYSMENU|WS_MINIMIZEBOX|WS_VISIBLE;
        let decorated=base|WS_CAPTION|WS_THICKFRAME|WS_BORDER|WS_DLGFRAME;
        assert_eq!(pet_shell_style(GWL_STYLE,decorated),base);
        let ex=WS_EX_TOPMOST|WS_EX_ACCEPTFILES|WS_EX_NOREDIRECTIONBITMAP;
        let edges=WS_EX_WINDOWEDGE|WS_EX_CLIENTEDGE|WS_EX_DLGMODALFRAME;
        assert_eq!(pet_shell_style(GWL_EXSTYLE,ex|edges),ex);
        let ignore=WS_EX_LAYERED|WS_EX_TRANSPARENT;
        assert_eq!(pet_shell_style(GWL_EXSTYLE,ex|ignore|edges),ex|ignore);
        assert_eq!(pet_shell_style(GWL_EXSTYLE,ex|edges),ex);
        assert_eq!(pet_shell_style(GWLP_USERDATA,decorated),decorated);
    }
    #[test]
    fn owner_drag_clamps_physical_coordinates_without_resize(){
        let o=[-1920,-40];let a=[4480,1040];let size=[640,520];let grip=[0.5,0.25];
        assert_eq!(drag_in_work_area(o,a,size,[-3000.,-600.],grip).unwrap(),[-1920,-40]);
        assert_eq!(drag_in_work_area(o,a,size,[4000.,2000.],grip).unwrap(),[1920,480]);
        assert_eq!(drag_in_work_area(o,a,size,[-100.,250.],grip).unwrap(),[-420,120]);
        assert_eq!(drag_in_work_area(o,a,[960,780],[-100.,250.],grip).unwrap(),[-580,55]);
        assert!(drag_in_work_area(o,a,[640,1200],[-100.,250.],grip).is_err());
    }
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
