//! Native ledge used only by the non-input desktop acceptance run. Its fixed top edge is measured independently of the character.
use serde_json::{json, Value};
use tauri::{AppHandle, Manager, PhysicalPosition, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

pub(crate) fn enabled()->bool{
    cfg!(debug_assertions) && std::env::args().any(|s|s=="--with-ledge-support") && super::bubble_edge::host::private_test_desktop()
}

#[tauri::command]
pub(crate) async fn verify_ledge_fixture(app:AppHandle, window:WebviewWindow, action:String, local:Option<[i32;2]>, amount:Option<i32>)->Result<Value,String>{
    if window.label()!="main" || !enabled(){return Err("窗沿验收仅在隔离测试桌面运行。".into());}
    let wrap=|e:tauri::Error|e.to_string();
    let monitor=window.current_monitor().map_err(wrap)?.ok_or("没有当前显示器")?;
    let area=monitor.work_area();
    let cx=area.position.x+area.size.width as i32/2;
    let top=area.position.y+area.size.height as i32/2;
    let scale=window.scale_factor().map_err(wrap)?;
    let px=|v:f64|(v*scale).round() as i32;
    let known=||app.get_webview_window("aqua-support-fixture");
    if action=="create"{
        if known().is_some(){return Err("窗沿已创建".into());}
        let fixture=WebviewWindowBuilder::new(&app,"aqua-support-fixture",WebviewUrl::App("apps/desktop-3d/src/ledge_fixture.html".into()))
            .title("Aqua / isolated ledge").inner_size(164.,30.).visible(false).focused(false).focusable(false)
            .decorations(false).shadow(false).resizable(false).skip_taskbar(true)
            .on_new_window(|_,_|tauri::webview::NewWindowResponse::Deny)
            .on_download(|_,_|false).on_permission_request(|_,_|tauri::webview::PermissionResponse::Deny)
            .on_navigation(|u|u.scheme()=="http" && u.host_str()==Some("tauri.localhost") && u.path()=="/apps/desktop-3d/src/ledge_fixture.html")
            .build().map_err(wrap)?;
        fixture.set_position(PhysicalPosition::new(cx-px(82.),top)).map_err(wrap)?;
        fixture.show().map_err(wrap)?;
    }else if action=="approach" || action=="miss"{
        let fixture=known().ok_or("窗沿不在")?;
        let p=fixture.inner_position().map_err(wrap)?;
        let size=fixture.inner_size().map_err(wrap)?;
        let body=window.inner_size().map_err(wrap)?;
        let d=local.ok_or("需要本体鞋底坐标")?;
        if d[0]<0||d[1]<0||d[0]>=body.width as i32||d[1]>=body.height as i32{return Err("鞋底超出本体窗口".into());}
        let dy=amount.unwrap_or(8);
        if !(0..=26).contains(&dy){return Err("初始落差超出验收范围".into());}
        let target_x=if action=="miss"{p.x-px(30.)}else{p.x+size.width as i32/2};
        window.set_position(PhysicalPosition::new(target_x-d[0],p.y-d[1]-px(dy as f64))).map_err(wrap)?;
    }else if action=="lower"{
        let d=amount.unwrap_or(0);if d<1||d>px(4.){return Err("本体单步垂直位移超出范围".into());}
        let p=window.outer_position().map_err(wrap)?;
        window.set_position(PhysicalPosition::new(p.x,p.y+d)).map_err(wrap)?;
    }else if action=="shift"{
        let fixture=known().ok_or("窗沿不在")?;let p=fixture.outer_position().map_err(wrap)?;
        fixture.set_position(PhysicalPosition::new(p.x+px(11.),p.y+px(16.))).map_err(wrap)?;
    }else if action=="close"{
        if let Some(f)=known(){
            let hwnd=f.hwnd().map_err(wrap)?.0 as windows_sys::Win32::Foundation::HWND;
            // A closed Wry dispatcher can remain in the app map for one callback. Verify the lifetime of the *same* native window, not a cached visible flag.
            f.close().map_err(|e|format!("close fixture: {e}"))?;
            for _ in 0..35 {if unsafe{windows_sys::Win32::UI::WindowsAndMessaging::IsWindow(hwnd)}==0{return Ok(json!({"destroyed":true}));} std::thread::sleep(std::time::Duration::from_millis(10));}
            return Err("原生窗沿仍在，未确认关闭。".into());
        }
        return Ok(json!({"destroyed":false}));
    }else if action!="read"{return Err("未知的窗沿验收操作".into());}
    let b=window.inner_position().map_err(wrap)?;let sz=window.inner_size().map_err(wrap)?;
    let edge=known().and_then(|f|f.hwnd().ok()).and_then(|raw|{
        use windows_sys::Win32::{Foundation::RECT,UI::WindowsAndMessaging::{GetWindowRect,IsWindowVisible,IsIconic}};
        let hwnd=raw.0 as windows_sys::Win32::Foundation::HWND;let mut r:RECT=unsafe{std::mem::zeroed()};
        // The fixture has no decorations or shadow: its window rectangle starts at the painted top border.
        (unsafe{IsWindowVisible(hwnd)!=0 && IsIconic(hwnd)==0 && GetWindowRect(hwnd,&mut r)!=0}).then_some([r.left,r.top,r.right-r.left])
    });
    Ok(json!({"body":[b.x,b.y,sz.width,sz.height],"edge":edge,"scale":scale}))
}
