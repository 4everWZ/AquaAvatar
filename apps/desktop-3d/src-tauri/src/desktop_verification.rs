//! Private native verification: exact CLI admission, isolated fixture data,
//! owned-window diagnostics, output receipts and certificate asset gate.
use std::path::PathBuf;
use super::model_path;
#[cfg(feature = "desktop-tauri")]
use tauri::{Manager, State, Window};
#[cfg(feature = "desktop-tauri")]
use crate::DesktopHostState;
#[cfg(feature = "desktop-tauri")]
use super::{local_dir, packaged_models};

#[cfg(feature = "desktop-tauri")]
pub(crate) fn verifying() -> bool {
    toy_check() || crate::bubble_edge::host::check() || crate::window_edge_fixture::enabled() || readback_check() || voice_check() || image_check() || std::env::args().any(|a| {
        matches!(
            a.as_str(),
            "--verify-desktop" | "--verify-jetson" | "--verify-roam" | "--verify-poses" | "--verify-actions"
        )
    })
}

#[cfg(feature = "desktop-tauri")]
pub(super) fn toy_check() -> bool {
    cfg!(debug_assertions) && std::env::args().any(|a|a=="--verify-toy-play")
}
#[cfg(feature = "desktop-tauri")]
pub(super) fn leaf_hold_check()->bool{toy_check() && std::env::args().any(|a|a=="--with-leaf-hold") && crate::bubble_edge::host::private_test_desktop() && packaged_models().is_none()}
#[cfg(feature = "desktop-tauri")]
pub(super) fn air_ball_check()->bool{toy_check() && std::env::args().any(|a|a=="--with-air-ball") && crate::bubble_edge::host::private_test_desktop() && packaged_models().is_none()}
#[cfg(feature = "desktop-tauri")]
fn packaged_preview_check(flag:&str)->bool{
    std::env::args().any(|a|a==flag) &&
        std::env::args().any(|a|a=="--require-isolated-preview") &&
        std::env::args().any(|a|a=="--verify-actions") &&
        packaged_models().is_some() && crate::bubble_edge::host::on_named_scratch_desktop()
}
#[cfg(feature = "desktop-tauri")]
pub(crate) fn packaged_air_ball_check()->bool{packaged_preview_check("--with-air-ball")}
#[cfg(feature = "desktop-tauri")]
pub(crate) fn packaged_body_check()->bool{packaged_preview_check("--with-reading-body-tap")}
#[cfg(feature = "desktop-tauri")]
pub(super) fn direct_ball_pointer_check()->bool{
    let args=std::env::args().skip(1).collect::<Vec<_>>();
    let exact=["--verify-actions","--require-isolated-preview","--with-air-ball","--with-direct-hand-ball"];
    args.len()==exact.len() && exact.iter().all(|flag|args.iter().any(|arg|arg==flag))
        && packaged_air_ball_check() && crate::bubble_edge::host::on_named_non_input_scratch_desktop() && scratch_review_profile().is_some()
}
#[cfg(feature = "desktop-tauri")]
fn anatomical_touch_args(args:&[String])->bool {
    let flags=["--verify-actions","--require-isolated-preview","--with-reading-body-tap","--with-anatomical-touch"];
    args.len()==flags.len() && flags.iter().all(|flag|args.iter().any(|arg|arg==flag))
}
#[cfg(feature = "desktop-tauri")]
pub(super) fn anatomical_touch_check()->bool {
    anatomical_touch_args(&std::env::args().skip(1).collect::<Vec<_>>()) && packaged_body_check()
        && crate::bubble_edge::host::on_named_non_input_scratch_desktop() && scratch_review_profile().is_some()
}
#[cfg(feature = "desktop-tauri")]
pub(super) fn anatomical_touch_live_path()->bool {
    anatomical_touch_check() && std::env::var("AQUA_ANATOMICAL_LIVE_PATH").ok().as_deref()==Some("1")
}
// A single test-run selector beneath the already exact native touch guard.
// This is neither an application argument nor a persistent package profile.
#[cfg(feature = "desktop-tauri")]
pub(super) fn anatomical_cheek_path()->bool {
    anatomical_touch_live_path() && std::env::var("AQUA_ANATOMICAL_CHEEK_PATH").as_deref()==Ok("1")
        && ["AQUA_ANATOMICAL_PASSIVE_PATH","AQUA_ANATOMICAL_PASSIVE_DIAGNOSTIC","AQUA_ANATOMICAL_PASSIVE_BROWSER"]
            .iter().all(|key|std::env::var(key).as_deref()!=Ok("1"))
}
#[cfg(feature = "desktop-tauri")]
pub(super) fn anatomical_passive_browser_path()->bool {
    anatomical_touch_live_path()
        && std::env::var("AQUA_ANATOMICAL_PASSIVE_PATH").ok().as_deref()==Some("1")
        && std::env::var("AQUA_ANATOMICAL_PASSIVE_BROWSER").ok().as_deref()==Some("1")
}

#[cfg(all(feature = "desktop-tauri",test))]
#[test]
fn anatomical_touch_requires_exact_isolated_args() {
    let args=["--verify-actions","--require-isolated-preview","--with-reading-body-tap","--with-anatomical-touch"].map(str::to_owned).to_vec();
    assert!(anatomical_touch_args(&args));
    for i in 0..args.len(){let mut a=args.clone();a.remove(i);assert!(!anatomical_touch_args(&a));}
    for extra in ["--verify-toy-play","--with-air-ball","--with-anatomical-touch","--verify-model=r18_flow","--full-rate"]{
        let mut a=args.clone();a.push(extra.into());assert!(!anatomical_touch_args(&a));
    }
    let mut a=args.clone();a[0]=a[1].clone();assert!(!anatomical_touch_args(&a));
}

/// Input test, not an input permission. Sends bounded client messages to one
/// visible render-widget descendant of this process's own main HWND only.
/// The JS witness must independently receive coordinate-matched trusted events.
#[cfg(all(feature="desktop-tauri",target_os="windows"))]
pub(super) async fn anatomical_mouse(window:Window,state:State<'_,DesktopHostState>,action:String,point:[f64;2])->Result<serde_json::Value,String>{
    use windows_sys::Win32::{Foundation::{HWND,LPARAM,POINT,RECT,WPARAM},Graphics::Gdi::ScreenToClient,UI::WindowsAndMessaging::*};
    use std::sync::mpsc;
    if window.label()!="main" || !state.preview_air_ball || !(anatomical_touch_check() || direct_ball_pointer_check())
        || window.app_handle().config().identifier!=super::PREVIEW_ID
        || !point.iter().all(|v|v.is_finite()&&*v>=0.&&*v<1.)
        || !(matches!(action.as_str(),"move"|"down"|"up") || action=="browser-move"&&anatomical_passive_browser_path()) {return Err("private anatomical mouse fixture only".into());}
    if direct_ball_pointer_check(){
        use std::sync::atomic::{AtomicU32,Ordering};
        static BALL_MESSAGES:AtomicU32=AtomicU32::new(0);
        if !matches!(action.as_str(),"down"|"up") || BALL_MESSAGES.fetch_update(Ordering::AcqRel,Ordering::Acquire,|n|(n<6).then_some(n+1)).is_err(){return Err("bounded direct-ball fixture only".into());}
    }
    if action=="browser-move"{return anatomical_browser_move(window,point).await;}
    if anatomical_passive_browser_path(){
        use std::sync::atomic::{AtomicU32,Ordering};
        static DEPARTURES:AtomicU32=AtomicU32::new(0);
        if action!="move"||DEPARTURES.fetch_update(Ordering::AcqRel,Ordering::Acquire,|n|(n<8).then_some(n+1)).is_err(){
            return Err("passive browser review permits only bounded no-button departure moves".into());
        }
    }
    struct Search{root:HWND,screen:POINT,hits:Vec<(HWND,POINT)>}
    unsafe extern "system" fn child(hwnd:HWND,param:LPARAM)->i32{
        let s=&mut *(param as *mut Search);
        let mut buf=[0u16;96];let n=GetClassNameW(hwnd,buf.as_mut_ptr(),buf.len() as i32);
        if n<=0 || String::from_utf16_lossy(&buf[..n as usize])!="Chrome_RenderWidgetHostHWND"
          || IsWindowVisible(hwnd)==0 || IsChild(s.root,hwnd)==0 || GetAncestor(hwnd,GA_ROOT)!=s.root {return 1;}
        let mut p=s.screen;let mut client:RECT=std::mem::zeroed();
        if ScreenToClient(hwnd,&mut p)!=0 && GetClientRect(hwnd,&mut client)!=0 &&
            p.x>=0&&p.y>=0&&p.x<client.right&&p.y<client.bottom&&p.x<=32767&&p.y<=32767 {s.hits.push((hwnd,p));}
        1
    }
    let main=window.clone();let (tx,rx)=mpsc::sync_channel(1);
    window.run_on_main_thread(move||{
        let run=||->Result<serde_json::Value,String>{
            if !(anatomical_touch_check() || direct_ball_pointer_check()){return Err("private desktop no longer owned".into());}
            let root=main.hwnd().map_err(|e|e.to_string())?.0 as HWND;
            let origin=main.inner_position().map_err(|e|e.to_string())?;
            let size=main.inner_size().map_err(|e|e.to_string())?;
            let screen=POINT{x:origin.x+(point[0]*size.width as f64).floor() as i32,y:origin.y+(point[1]*size.height as f64).floor() as i32};
            unsafe {
                let mut pid=0;
                if root.is_null() || IsWindowVisible(root)==0 || GetWindowThreadProcessId(root,&mut pid)==0 || pid!=std::process::id(){return Err("owned visible main HWND required".into());}
                let mut search=Search{root,screen,hits:Vec::new()};
                EnumChildWindows(root,Some(child),(&mut search as *mut Search) as LPARAM);
                if search.hits.len()!=1{return Err(format!("expected one owned visible RenderWidget child, found {}",search.hits.len()));}
                let (target,p)=search.hits[0];
                if IsChild(root,target)==0 || GetAncestor(target,GA_ROOT)!=root{return Err("render widget ownership changed".into());}
                let (msg,w):(u32,WPARAM)=match action.as_str(){"move"=>(WM_MOUSEMOVE,0),"down"=>(WM_LBUTTONDOWN,1),"up"=>(WM_LBUTTONUP,0),_=>unreachable!()};
                let l=((p.x as u32 & 0xffff)|((p.y as u32 & 0xffff)<<16)) as LPARAM;
                if PostMessageW(target,msg,w,l)==0{return Err("owned client message rejected".into());}
                Ok(serde_json::json!({"posted":true,"class":"Chrome_RenderWidgetHostHWND","client":[p.x,p.y],"physical":[size.width,size.height],"action":action}))
            }
        };
        let _=tx.send(run());
    }).map_err(|e|e.to_string())?;
    tauri::async_runtime::spawn_blocking(move||rx.recv_timeout(std::time::Duration::from_secs(3)))
        .await.map_err(|e|e.to_string())?.map_err(|e|e.to_string())?
}
/// Complementary software browser input, never an OS cursor or generic
/// DevTools bridge. The previous owned HWND path remains the departure control.
#[cfg(all(feature="desktop-tauri",target_os="windows"))]
async fn anatomical_browser_move(window:Window,point:[f64;2])->Result<serde_json::Value,String>{
    use std::sync::{mpsc,atomic::{AtomicU32,Ordering}};
    use webview2_com::{CoTaskMemPWSTR,CallDevToolsProtocolMethodCompletedHandler};
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetWindowThreadProcessId,IsWindowVisible};
    use windows_sys::Win32::Foundation::HWND;
    static BROWSER_MOVES:AtomicU32=AtomicU32::new(0);
    if window.label()!="main" || window.app_handle().config().identifier!=super::PREVIEW_ID
        || !anatomical_passive_browser_path() || !window.app_handle().state::<DesktopHostState>().preview_air_ball
        || !point.iter().all(|v|v.is_finite()&&*v>=0.&&*v<1.){return Err("private passive browser move only".into());}
    BROWSER_MOVES.fetch_update(Ordering::AcqRel,Ordering::Acquire,|n|(n<512).then_some(n+1))
        .map_err(|_|"private browser move budget exhausted")?;
    let view=window.app_handle().get_webview_window("main").ok_or("owned main WebView unavailable")?;
    if view.label()!="main"||view.hwnd().map_err(|e|e.to_string())?!=window.hwnd().map_err(|e|e.to_string())?{
        return Err("owned main WebView HWND changed".into());
    }
    let main=window.clone();let (tx,rx)=mpsc::sync_channel(1);
    view.with_webview(move |webview|{
        let fail=tx.clone();
        let run=||->Result<(),String>{
            if !anatomical_passive_browser_path(){return Err("private desktop/browser admission changed".into());}
            let hwnd=main.hwnd().map_err(|e|e.to_string())?.0 as HWND;
            let size=main.inner_size().map_err(|e|e.to_string())?;
            let dpi=main.scale_factor().map_err(|e|e.to_string())?;
            let controller=webview.controller();
            unsafe {
                let mut pid=0;
                if hwnd.is_null()||IsWindowVisible(hwnd)==0||GetWindowThreadProcessId(hwnd,&mut pid)==0||pid!=std::process::id(){
                    return Err("owned visible main HWND required".into());
                }
                let mut bounds=Default::default();controller.Bounds(&mut bounds).map_err(|e|e.to_string())?;
                let mut zoom=0.;controller.ZoomFactor(&mut zoom).map_err(|e|e.to_string())?;
                if bounds.left!=0||bounds.top!=0||((bounds.right-bounds.left) as i64-size.width as i64).abs()>2
                    ||((bounds.bottom-bounds.top) as i64-size.height as i64).abs()>2
                    ||!(0.5..=4.).contains(&dpi)||!(0.5..=3.).contains(&zoom){return Err("main WebView CSS chart unavailable".into());}
                let css=[size.width as f64/(dpi*zoom),size.height as f64/(dpi*zoom)];
                if !css.iter().all(|v|v.is_finite()&&(60.0..=2000.0).contains(v)){return Err("private browser viewport outside review bounds".into());}
                let client=[point[0]*css[0],point[1]*css[1]];
                let payload=serde_json::json!({"type":"mouseMoved","x":client[0],"y":client[1],
                    "button":"none","buttons":0,"modifiers":0,"clickCount":0,"pointerType":"mouse"}).to_string();
                let method=CoTaskMemPWSTR::from("Input.dispatchMouseEvent");
                let args=CoTaskMemPWSTR::from(payload.as_str());
                let core=controller.CoreWebView2().map_err(|e|e.to_string())?;
                let handler=CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move|result,_|{
                    let receipt=result.map(|_|serde_json::json!({"completed":true,"class":"CoreWebView2.local",
                        "action":"browser-move","cssViewport":css,"cssClient":client})).map_err(|e|e.to_string());
                    let _=tx.try_send(receipt);Ok(())
                }));
                core.CallDevToolsProtocolMethod(*method.as_ref().as_pcwstr(),*args.as_ref().as_pcwstr(),&handler)
                    .map_err(|e|e.to_string())?;
            }
            Ok(())
        };
        if let Err(error)=run(){let _=fail.try_send(Err(error));}
    }).map_err(|e|e.to_string())?;
    tauri::async_runtime::spawn_blocking(move||rx.recv_timeout(std::time::Duration::from_secs(3)))
        .await.map_err(|e|e.to_string())?.map_err(|e|e.to_string())?
}
#[cfg(feature = "desktop-tauri")]
pub(crate) fn packaged_editor_routing_check()->bool{
    packaged_preview_check("--with-editor-routing") && !std::env::args().any(|a|matches!(a.as_str(),"--with-air-ball"|"--with-reading-body-tap"|"--verify-toy-play"))
        && crate::bubble_edge::host::on_named_non_input_scratch_desktop() && scratch_review_profile().is_some()
}
#[cfg(feature = "desktop-tauri")]
pub(super) fn held_drag_response_check()->bool{
    let args=std::env::args().skip(1).collect::<Vec<_>>();
    let exact=["--verify-actions","--require-isolated-preview","--with-editor-routing","--with-held-drag-response"];
    args.len()==exact.len() && exact.iter().all(|flag|args.iter().any(|arg|arg==flag)) && packaged_editor_routing_check()
}
#[cfg(feature = "desktop-tauri")]
pub(crate) fn packaged_own_desk_check()->bool{
    packaged_preview_check("--with-own-desk-check")&&packaged_editor_routing_check()&&scratch_review_profile().is_some()&&crate::bubble_edge::host::on_named_non_input_scratch_desktop()
}

// Combined Q must use its own fixed native trial; no alternative verification, model override,
// chat backend, reload, Mature trial, or unknown option is allowed.
#[cfg(feature = "desktop-tauri")]
fn combined_q_desk_trial_args(args:&[String])->bool{
    let required=["--verify-actions","--require-isolated-preview","--with-editor-routing","--with-own-desk-check","--with-combined-q-desk-trial"];
    args.len()==required.len() && required.iter().all(|flag|args.iter().any(|a|a==flag))
}
#[cfg(feature = "desktop-tauri")]
pub(super) fn combined_q_desk_trial_check()->bool{
    combined_q_desk_trial_args(&std::env::args().skip(1).collect::<Vec<_>>()) && packaged_own_desk_check()
}
#[cfg(all(feature = "desktop-tauri",test))]
#[test]
fn combined_q_desk_trial_rejects_mixed_or_incomplete_flags(){
    let args=["--verify-actions","--require-isolated-preview","--with-editor-routing","--with-own-desk-check","--with-combined-q-desk-trial"].map(str::to_owned).to_vec();
    assert!(combined_q_desk_trial_args(&args));
    for i in 0..args.len(){let mut missing=args.clone();missing.remove(i);assert!(!combined_q_desk_trial_args(&missing));}
    for extra in ["--with-mature-desk-trial","--with-own-desk-chat","--with-own-desk-reload","--verify-model=r18_flow","--legacy-model","--with-leaf-hold","--with-resource-check","--with-reading-body-tap","--verify-jetson","--with-combined-q-desk-trial"]{
        let mut mixed=args.clone();mixed.push(extra.to_owned());assert!(!combined_q_desk_trial_args(&mixed));
    }
    let mut duplicate=args.clone();duplicate[0]=args[1].clone();assert!(!combined_q_desk_trial_args(&duplicate));
}

// Fixed in-memory classifier/reply for the existing isolated packaged desk replay.
// No user text, network, model or filesystem is accessed by this fixture.
#[cfg(feature = "desktop-tauri")]
pub(super) fn desk_chat_check()->bool{packaged_own_desk_check()&&std::env::args().any(|a|a=="--with-own-desk-chat")}
#[cfg(feature = "desktop-tauri")]
pub(super) static DESK_CHAT_ENTER: std::sync::atomic::AtomicUsize=std::sync::atomic::AtomicUsize::new(0);
#[cfg(feature = "desktop-tauri")]
pub(super) static DESK_CHAT_RETURN: std::sync::atomic::AtomicUsize=std::sync::atomic::AtomicUsize::new(0);
#[cfg(feature = "desktop-tauri")]
pub(super) fn desk_chat_fixture()->crate::Chat{
    use aqua_companion::chat::{Backend,ChatDoneMeta,ChatRequest,CompactTurn,Failure,ProbeMeta};
    use std::sync::{Arc,atomic::{AtomicBool,Ordering}};
    struct Local;
    fn scenario(text:&str)->Option<(usize,&'static str,&'static str)>{match text{
        "小桌边歇会儿吧。"=>Some((1,"ready","desk_start")),
        "收起小桌吧。"=>Some((2,"active","desk_stop")),
        "再去小桌边歇一会儿吧。"=>Some((3,"ready","desk_start")),
        "现在可以再靠一下小桌吗？"=>Some((4,"ready","desk_start")),_=>None}}
    impl Backend for Local{
        fn accepts_desk_language(&self)->bool{true}
        fn probe(&self,_:&AtomicBool)->Result<ProbeMeta,Failure>{Ok(ProbeMeta{ctx_size:Some(4096),..Default::default()})}
        fn run(&self,req:&ChatRequest,_:&AtomicBool,emit:&mut dyn FnMut(&str))->Result<ChatDoneMeta,Failure>{
            // Real foreground requests prepend the current runtime directive to the user turn.
            // The fixture answers only one of its four exact synthetic utterances after that prefix.
            let message=req.messages.last().filter(|m|m.role=="user").ok_or(Failure::Reply("Missing fixture user turn"))?;
            let user=message.text.rsplit_once("\n\n").map_or(message.text.as_str(),|(_,text)|text);
            if scenario(user).is_none(){return Err(Failure::Reply("Unexpected fixture turn"));}
            emit("好呀。");Ok(ChatDoneMeta{life_invites:true,..Default::default()})
        }
        fn invite_with_desk_state(&self,text:&str,state:Option<&str>,_:&AtomicBool)->Option<String>{
            let (id,expected,action)=scenario(text)?;
            // Wrong native capability must fail the test, not generate a ticket.
            if state!=Some(expected){DESK_CHAT_ENTER.store(100+id,Ordering::Release);return None;}
            DESK_CHAT_ENTER.store(id,Ordering::Release);
            // A deliberately late classifier completion can survive caller-side cancellation.
            if id==3{std::thread::sleep(std::time::Duration::from_millis(1800));}
            DESK_CHAT_RETURN.store(id,Ordering::Release);Some(action.into())
        }
        fn compact(&self,_:&str,_:&[CompactTurn],_:&AtomicBool)->Result<String,Failure>{Err(Failure::Reply("not used"))}
    }
    crate::Chat::new(Some(Arc::new(Local)),crate::ChatStore::in_memory(),true,Arc::new(|_,_|{}))
}


// Only used by the already authorized in-memory two-HWND memory edit fixture.
// Reply describes the received ChatRequest cards, never guesses from user text.
#[cfg(feature = "desktop-tauri")]
pub(super) fn memory_budget_fixture()->crate::Chat {
    use aqua_companion::chat::{estimate_tokens, Backend, ChatDoneMeta, ChatRequest, CompactTurn, Failure, ProbeMeta};
    use std::sync::{Arc, atomic::{AtomicBool, Ordering}};
    struct Local;
    impl Backend for Local {
        fn probe(&self, _: &AtomicBool)->Result<ProbeMeta,Failure>{
            Ok(ProbeMeta{ctx_size:Some(4096),persona_tokens:Some(120),..Default::default()})
        }
        fn run(&self,req:&ChatRequest,cancel:&AtomicBool,emit:&mut dyn FnMut(&str))->Result<ChatDoneMeta,Failure>{
            if cancel.load(Ordering::Relaxed){return Err(Failure::Reply("隔离记忆验收已取消。"));}
            // Gate the four synthetic foreground turns. Their words do not
            // supply any reply identifiers or affect the receipt calculation.
            let message=req.messages.last().filter(|m|m.role=="user")
                .ok_or(Failure::Reply("隔离验收：缺少前台用户消息。"))?;
            let user=message.text.rsplit_once("\n\n").map_or(message.text.as_str(),|(_,text)|text);
            if !matches!(user,"琥珀天球 松木陀螺 绿色书签"|"早安呀"|"靛蓝纸鹤"|"绿色书签"){
                return Err(Failure::Reply("隔离验收：意外的前台请求。"));
            }
            let mem_tokens:usize=req.memories.iter().map(|s|estimate_tokens(s)+4).sum();
            // Use the same text estimator; this upper estimate includes scene and
            // six framing tokens for every individual message (conservative).
            let total=120+mem_tokens+estimate_tokens(&req.scene)
                +req.summary.as_deref().map_or(0,estimate_tokens)
                +req.messages.iter().map(|m|estimate_tokens(&m.text)+6).sum::<usize>()
                +req.max_tokens;
            if mem_tokens>1024||total>4096||req.max_tokens!=512{
                return Err(Failure::Reply("隔离验收：实际请求超出记忆或总窗口预算。"));
            }
            let mut ids=Vec::new();
            for text in &req.memories{
                let id=if text.starts_with("绿色书签，后来更喜欢在安静的下午阅读海洋故事。"){"GREEN"}
                    else{
                        let token=text.split_whitespace().next().unwrap_or("");
                        if token.len()!=5||!token.starts_with("MEM")||!token[3..].parse::<usize>().is_ok_and(|n|(1..=29).contains(&n)){
                            return Err(Failure::Reply("隔离验收：实际请求含意外记忆卡。"));
                        }
                        token
                    };
                ids.push(format!("{}:{}",id,text.chars().count()));
            }
            emit(&format!("记忆核对｜{}｜条数={}｜记忆估算={}｜总估算={}｜窗口=4096",
                if ids.is_empty(){"无".into()}else{ids.join(",")},req.memories.len(),mem_tokens,total));
            Ok(ChatDoneMeta::default())
        }
        fn compact(&self,_:&str,_:&[CompactTurn],_:&AtomicBool)->Result<String,Failure>{
            Err(Failure::Reply("隔离短对话验收不应压缩历史。"))
        }
    }
    crate::Chat::new(Some(Arc::new(Local)),crate::ChatStore::in_memory(),true,Arc::new(|_,_|{}))
}



#[cfg(feature = "desktop-tauri")]
pub(super) fn packaged_texture_pixel_check()->bool{
    packaged_preview_check("--with-texture-pixels")&&scratch_review_profile().is_some()&&crate::bubble_edge::host::on_named_non_input_scratch_desktop()&&
    !std::env::args().any(|a|matches!(a.as_str(),"--with-resource-check"|"--with-sampled-textures"|"--with-idle-30hz"|"--with-own-desk-check"|"--with-air-ball"|"--with-reading-body-tap"|"--with-editor-routing"))
}
#[cfg(feature = "desktop-tauri")]
pub(super) fn packaged_resource_check()->bool{
    packaged_preview_check("--with-resource-check")&&scratch_review_profile().is_some()&&crate::bubble_edge::host::on_named_non_input_scratch_desktop()&&
    !std::env::args().any(|a|matches!(a.as_str(),"--with-own-desk-check"|"--with-air-ball"|"--with-reading-body-tap"|"--with-editor-routing"))
}
#[cfg(feature = "desktop-tauri")]
pub(crate) fn idle_resource_trial()->bool {packaged_resource_check()&&std::env::args().any(|a|a=="--with-idle-30hz")}
#[cfg(feature = "desktop-tauri")]
pub(super) fn idle_lifecycle_trial()->bool{idle_resource_trial()&&std::env::args().any(|a|a=="--with-idle-lifecycle")}
#[cfg(feature = "desktop-tauri")]
pub(super) fn awake_sit_trial()->bool {
    let args=std::env::args().skip(1).collect::<Vec<_>>();
    let existing=packaged_resource_check() && args.len()==4 && ["--verify-actions","--require-isolated-preview","--with-resource-check","--with-awake-sit"].iter().all(|wanted|args.iter().filter(|a|a.as_str()==*wanted).count()==1);
    // Reuse the exact private ordinary marker/rollback observer, not a new
    // application flag or enabled resource-trial clock. Setup independently
    // requires PREVIEW_ID and the same non-input scratch profile.
    existing || (std::env::var("AQUA_VERIFY_AWAKE_SIT_CADENCE").as_deref()==Ok("1") &&
        std::env::var("AQUA_VERIFY_FLOOR_SIT").as_deref()==Ok("1") &&
        super::idle_profile::observer_admitted(super::PREVIEW_ID,&args))
}
#[cfg(feature = "desktop-tauri")]
pub(super) fn cranial_cost_trial()->bool {
    let args=std::env::args().skip(1).collect::<Vec<_>>();
    packaged_resource_check() && args.len()==5 && ["--verify-actions","--require-isolated-preview","--with-resource-check","--with-sampled-textures","--with-cranial-cost"].iter().all(|wanted|args.iter().filter(|a|a.as_str()==*wanted).count()==1)
}
#[cfg(feature = "desktop-tauri")]
pub(super) fn idle_activity_trial()->bool {
    // Same isolated preview/scratch/non-input gate; only the five exact QA flags.
    idle_resource_trial() && std::env::args().any(|a|a=="--with-idle-activity")
        && std::env::args().skip(1).all(|a|matches!(a.as_str(),
            "--verify-actions"|"--require-isolated-preview"|"--with-resource-check"|
            "--with-idle-30hz"|"--with-idle-activity"))
}
#[cfg(feature = "desktop-tauri")]
pub(crate) fn packaged_memory_edit_check()->bool{
    packaged_preview_check("--with-memory-edit")&&scratch_review_profile().is_some()
        && crate::bubble_edge::host::on_named_non_input_scratch_desktop()
        && std::env::args().skip(1).all(|a|matches!(a.as_str(),"--verify-actions"|"--require-isolated-preview"|"--with-memory-edit"))
}
#[cfg(feature = "desktop-tauri")]
pub(super) fn memory_edit_check()->bool{
    if packaged_memory_edit_check(){return true;}
    crate::bubble_edge::host::check()&&crate::bubble_edge::host::on_named_non_input_scratch_desktop()
        && std::env::args().any(|a|a=="--with-memory-edit")
        && !std::env::args().any(|a|a=="--with-home-entry"||a=="--with-bubble-lean"||a=="--with-short-recording"||a=="--verify-desktop"||a.starts_with("--verify-chat")||a=="--verify-toy-play"||a=="--verify-live"||a=="--with-resource-check")
        && !live_check()&&!voice_check()&&!image_check()&&!readback_check()
}
#[cfg(feature = "desktop-tauri")]
pub(super) fn desktop_resource_probe(app:tauri::AppHandle,window:Window,state:State<'_,DesktopHostState>,action:String)->Result<serde_json::Value,String>{
    if window.label()!="main"||!state.preview_air_ball||!(packaged_resource_check()||state.idle_package_observer){return Err("仅隔离桌面资源验收。".into());}
    let w=app.get_webview_window("main").ok_or("缺少主窗。")?;
    if (idle_lifecycle_trial()||state.idle_package_observer)&&matches!(action.as_str(),"bubble-state"|"bubble-escape"|"bubble-x"){
        use tauri::Emitter;
        let bubble=app.get_webview_window("bubble");
        if action!="bubble-state" {
            if bubble.as_ref().is_none_or(|b|!b.is_visible().unwrap_or(false)){return Err("隔离对话窗不可见。".into());}
            app.emit_to("bubble","aqua:idle-fixture-close",action.as_str()).map_err(|e|e.to_string())?;
            // The bubble may destroy itself before the emit returns. Dispatch is
            // not a visibility or destruction receipt; never query that handle again.
            return Ok(serde_json::json!({"dispatched":true,"action":action}));
        }
        let binding=crate::bubble_edge::host::idle_absence(&state);
        let (visible,minimized)=match bubble.as_ref(){
            Some(b)=>match (b.is_visible(),b.is_minimized()){
                (Ok(v),Ok(m))=>(v,m),
                _=>return Ok(serde_json::json!({"known":false,"busy":true})),
            },
            None=>(false,false),
        };
        let destroyed=matches!(binding,Some((true,true)));
        let known=bubble.is_some()||matches!(binding,Some((true,_)));
        return Ok(serde_json::json!({"known":known,"exists":bubble.is_some(),"visible":visible,"minimized":minimized,"destroyed":destroyed,"busy":crate::bubble::idle_interaction(&app)}));
    }
    match action.as_str(){
        "show"=>crate::tray::show(&app,&w)?,"hide"=>crate::tray::hide(&app,&w)?,
        "begin-qoff"|"end-qoff"|"begin-qon"|"end-qon"|"begin-mon"|"end-mon"|"begin-moff"|"end-moff" if cranial_cost_trial()=>{
            if !w.is_visible().map_err(|e|e.to_string())?||w.is_minimized().map_err(|e|e.to_string())?{return Err("cranial cost window must remain visible".into());}
            println!("AQUA_RESOURCE_MARKER {action}");
        },
        "begin-a"|"end-a"|"begin-b"|"end-b"|"begin-a2"|"end-a2"=>{
            let expected=action!="begin-b"&&action!="end-b";
            if w.is_visible().map_err(|e|e.to_string())?!=expected{return Err("实际窗口可见性不匹配。".into());}
            println!("AQUA_RESOURCE_MARKER {action}");
        },_=>return Err("无效验收阶段。".into())
    }
    Ok(serde_json::json!({"visible":w.is_visible().map_err(|e|e.to_string())?,"minimized":w.is_minimized().map_err(|e|e.to_string())?}))
}

#[cfg(feature = "desktop-tauri")]
pub(super) fn gesture_support_check()->bool{toy_check() && std::env::args().any(|a|a=="--with-gesture-check") && std::env::args().any(|a|a=="--with-established-gesture-support") && crate::bubble_edge::host::private_test_desktop() && packaged_models().is_none()}

// Only the release test runner owns this single-use profile. Nothing from a normal
// preview, the daily install, the model, or user-selected destinations can be saved here.
#[cfg(feature = "desktop-tauri")]
pub(super) fn packaged_review_profile()->Option<PathBuf>{
    if !(packaged_air_ball_check() || packaged_body_check()){return None;}
    scratch_review_profile()
}
#[cfg(feature = "desktop-tauri")]
pub(super) fn scratch_review_profile()->Option<PathBuf>{
    let root=local_dir().join("reviews/runtime").canonicalize().ok()?;
    let profile=PathBuf::from(std::env::var_os("WEBVIEW2_USER_DATA_FOLDER")?).canonicalize().ok()?;
    (profile.parent()==Some(root.as_path()) && profile.file_name()?.to_str()?.starts_with("bubble-edge-check-")).then_some(profile)
}

#[cfg(feature = "desktop-tauri")]
pub(super) fn natural_play_check()->bool{toy_check() && std::env::args().any(|a|a=="--with-autonomous-wake")}
#[cfg(feature = "desktop-tauri")]
pub(super) fn natural_play_touch()->Option<&'static str>{
    if !natural_play_check(){return None;}
    std::env::args().find_map(|a|match a.as_str(){"--touch-at-arrival"=>Some("arrival"),"--touch-at-flight"=>Some("flight"),_=>None})
}

#[cfg(feature = "desktop-tauri")]
pub(super) fn image_check() -> bool {
    cfg!(debug_assertions) && std::env::args().any(|a| a == "--verify-chat-image-live")
}

#[cfg(feature = "desktop-tauri")]
pub(crate) fn readback_check() -> bool {
    cfg!(debug_assertions) && std::env::args().any(|a|a=="--verify-chat-readback")
}

#[cfg(feature = "desktop-tauri")]
pub(crate) fn voice_check() -> bool {
    cfg!(debug_assertions) && std::env::args().any(|a|a=="--verify-chat-voice-live" || a=="--verify-chat-transcription-live")
}

#[cfg(feature = "desktop-tauri")]
pub(super) fn live_check() -> bool {
    std::env::args().any(|a| a == "--verify-jetson" || a == "--verify-roam")
}

#[cfg(feature = "desktop-tauri")]
pub(super) fn roam_check() -> bool {
    std::env::args().any(|a| a == "--verify-roam")
}

// A local development run can exercise candidate GLBs before art sign-off.
// Only a debug verification process can choose a milestone, never the WebView.
pub(super) fn verification_asset(form: &str, milestone: &str) -> Result<PathBuf, String> {
    model_path(form)?;
    if milestone.is_empty()
        || milestone.len() > 64
        || !milestone
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
    {
        return Err("无效的建模里程碑。".into());
    }
    Ok(PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../../.local/models")
        .join(format!("{form}_milestones"))
        .join(milestone)
        .join(format!("aqua_{form}_{milestone}.glb")))
}

// The repaired preview certificate is for one admitted local Q file only.
// The private Python launcher selects the matching worker; the normal WebView
// digest check still validates the actual bytes returned below.
#[cfg(feature = "desktop-tauri")]
pub(super) fn surface_preview_requested()->bool{std::env::args().any(|a|a=="--surface-preview-model")}
#[cfg(feature = "desktop-tauri")]
pub(super) fn preview_surface_asset(form:&str)->Result<PathBuf,String>{
    let args:Vec<String>=std::env::args().collect();
    let required=["--verify-toy-play","--with-ledge-support","--with-single-view-cadence","--with-rendered-surface-trace","--with-forearm-surface-pipe","--with-forearm-flow","--surface-preview-model"];
    let sha="6c7b0c0e6e1734377b569d24ccd01f36a27e5424ba38d0290bae2d7717488ab4";
    if !cfg!(debug_assertions)||form!="chibi"||packaged_models().is_some()||!crate::surface_fixture::ready()||
        !required.iter().all(|flag|args.iter().any(|a|a==flag))||args.iter().any(|arg|arg.starts_with("--verify-model=")||matches!(arg.as_str(),"--legacy-model"|"--with-leaf-hold"|"--with-air-ball"|"--with-gesture-check"|"--require-isolated-preview"))||
        std::env::var("AQUA_VERIFY_SURFACE_SOURCE_SHA").ok().as_deref()!=Some(sha){
        return Err("修复版形态仅用于指定的隔离窗沿证书验收。".into());
    }
    let root=local_dir().canonicalize().map_err(|_|"缺少本地验收目录。")?;
    let expected=root.join("reviews/chibi-expression-basis/chibi-r18.glb");
    let file=expected.canonicalize().map_err(|_|"缺少指定的修复版模型。")?;
    if file!=expected{return Err("验收模型不能指向其他路径。".into());}
    Ok(file)
}


#[cfg(feature = "desktop-tauri")]
pub(super) fn desktop_pose_sheet(window: Window, png: Vec<u8>, kind: Option<String>) -> Result<(), String> {
    let edge_check=crate::window_edge_fixture::enabled();
    let toys = toy_check() && crate::bubble_edge::host::private_test_desktop();
    if window.label() != "main"
        || (!edge_check && !toys && !std::env::args().any(|a| matches!(a.as_str(), "--verify-poses" | "--verify-actions" | "--observe-motion")))
        || !png.starts_with(b"\x89PNG\r\n\x1a\n")
        || png.len() > 8_000_000
    {
        return Err("无效的姿态核验。".into());
    }
    if kind.as_deref()==Some("held_drag_response"){
        if !held_drag_response_check() || !window.app_handle().state::<DesktopHostState>().preview_air_ball || window.app_handle().config().identifier!=super::PREVIEW_ID{return Err("仅隔离身体拖动验收。".into());}
        let dir=scratch_review_profile().ok_or("专用采集目录无效。")?;
        return std::fs::write(dir.join("held-drag-response.png"),png).map_err(|e|e.to_string());
    }
    if kind.as_deref()==Some("mature_floor_tail"){
        if !awake_sit_trial()||!window.app_handle().state::<DesktopHostState>().preview_air_ball||window.app_handle().config().identifier!=super::PREVIEW_ID{return Err("仅隔离成女地坐尾部核验。".into());}
        let dir=scratch_review_profile().ok_or("专用采集目录无效。")?;
        return std::fs::write(dir.join("mature-floor-tail.png"),png).map_err(|e|e.to_string());
    }
    if kind.as_deref()==Some("awake_sit"){
        if !awake_sit_trial()||!window.app_handle().state::<DesktopHostState>().preview_air_ball||window.app_handle().config().identifier!=super::PREVIEW_ID{return Err("仅隔离坐姿核验。".into());}
        let dir=scratch_review_profile().ok_or("专用采集目录无效。")?;
        return std::fs::write(dir.join("awake-sit-sheet.png"),png).map_err(|e|e.to_string());
    }
    if kind.as_deref()==Some("bubble_forearm"){
        let enabled=toys && crate::bubble_edge::host::lean_check() && surface_preview_requested() && std::env::args().any(|a|a=="--with-conversation-forearm-flow");
        if !enabled{return Err("仅限自有气泡非输入桌面验收。".into());}
        let dir=local_dir().join("reviews/runtime/ledge-support/preview/conversation");
        std::fs::create_dir_all(&dir).map_err(|e|e.to_string())?;
        return std::fs::write(dir.join("Aqua-bubble-forearm-witness.png"),png).map_err(|e|e.to_string());
    }
    if let Some(index)=kind.as_deref().and_then(|s|s.strip_prefix("own_desk_frame_")){
        if !packaged_own_desk_check()||index.len()!=3||!index.bytes().all(|c|c.is_ascii_digit())||index.parse::<usize>().ok().is_none_or(|i|i>=160){return Err("仅隔离桌面固定帧号核验。".into());}
        let dir=scratch_review_profile().ok_or("专用采集目录无效。")?;
        return std::fs::write(dir.join(format!("own-desk-frame-{index}.png")),png).map_err(|e|e.to_string());
    }
    if kind.as_deref()==Some("own_desk_side"){
        if !packaged_own_desk_check(){return Err("仅隔离桌面试用核验。".into());}
        let dir=scratch_review_profile().ok_or("专用采集目录无效。")?;
        return std::fs::write(dir.join("Aqua-own-desk-side.png"),png).map_err(|e|e.to_string());
    }
    if kind.as_deref()==Some("own_desk_sequence"){
        if !packaged_own_desk_check(){return Err("仅隔离桌面试用核验。".into());}
        let dir=scratch_review_profile().ok_or("专用采集目录无效。")?;
        return std::fs::write(dir.join("Aqua-own-desk-sequence.png"),png).map_err(|e|e.to_string());
    }
    if kind.as_deref()==Some("own_desk"){
        if !packaged_own_desk_check(){return Err("仅隔离桌面试用核验。".into());}
        let dir=scratch_review_profile().ok_or("专用采集目录无效。")?;
        return std::fs::write(dir.join("Aqua-own-desk-witness.png"),png).map_err(|e|e.to_string());
    }
    if kind.as_deref()==Some("air_ball_attention") {
        if !packaged_air_ball_check() || !std::env::args().any(|a|a=="--with-own-hand-journey"){return Err("仅隔离浮泡注意力验收。".into());}
        let dir=packaged_review_profile().ok_or("专用采集目录无效。")?;
        return std::fs::write(dir.join("air-ball-attention-witness.png"),png).map_err(|e|e.to_string());
    }
    if kind.as_deref()==Some("air_ball") && packaged_air_ball_check(){
        let dir=packaged_review_profile().ok_or("专用采集目录无效。")?;
        return std::fs::write(dir.join("air-ball-witness.png"),png).map_err(|e|e.to_string());
    }
    if matches!(kind.as_deref(),Some("anatomical_live_chibi"|"anatomical_live_mature")){
        if !anatomical_touch_live_path(){return Err("private live anatomical witness only".into());}
        let dir=scratch_review_profile().ok_or("invalid private review profile")?;
        let name=if kind.as_deref()==Some("anatomical_live_chibi"){"Aqua-anatomical-live-chibi.png"}else{"Aqua-anatomical-live-mature.png"};
        return std::fs::write(dir.join(name),png).map_err(|e|e.to_string());
    }
    if matches!(kind.as_deref(),Some("anatomical_touch_chibi"|"anatomical_touch_mature")){
        if !anatomical_touch_check(){return Err("private anatomical touch witness only".into());}
        let dir=scratch_review_profile().ok_or("invalid private review profile")?;
        let name=if kind.as_deref()==Some("anatomical_touch_chibi"){"Aqua-anatomical-chibi.png"}else{"Aqua-anatomical-mature.png"};
        return std::fs::write(dir.join(name),png).map_err(|e|e.to_string());
    }
    if kind.as_deref()==Some("body_attention"){
        let dir=if packaged_body_check(){
            packaged_review_profile().ok_or("专用采集目录无效。")?
        }else if toys && std::env::args().any(|a|a=="--with-gesture-check"){
            local_dir().join("reviews/runtime/body-directed-attention")
        }else{return Err("非独立轻触核验。".into());};
        std::fs::create_dir_all(&dir).map_err(|e|e.to_string())?;
        return std::fs::write(dir.join("Aqua-reading-touch-response.png"),png).map_err(|e|e.to_string());
    }
    let contact_check=toys && std::env::args().any(|a|a=="--with-contact-surface");
    if let Some(k)=kind.as_deref(){if !(contact_check && k=="physical_bubble" || leaf_hold_check() && k=="leaf_hold" || air_ball_check() && k=="air_ball") {return Err("未知的预览图类型。".into());}}
    let dir = local_dir().join("reviews/runtime");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    if toys {
        let name=if kind.as_deref()==Some("air_ball") {"air-ball.png"} else if kind.as_deref()==Some("leaf_hold") {"leaf-hold.png"} else if kind.as_deref()==Some("physical_bubble") {"fluke-bubble.png"} else if crate::ledge_fixture::enabled() {"ledge-support.png"} else if contact_check {"skinned-touch.png"} else if let Some(stage)=natural_play_touch() {if stage=="arrival" {"toy-play-after-touch.png"} else {"toy-play-interrupted-bubble.png"}} else if natural_play_check() {"toy-play-after-nap.png"} else {"toy-play.png"};
        return std::fs::write(dir.join(name),png).map_err(|e|e.to_string());
    }
    if edge_check { return std::fs::write(dir.join("window-edge-reading.png"),png).map_err(|e|e.to_string()); }
    let name = format!(
        "poses-{}-{}.png",
        aqua_companion::life::now_unix_secs(),
        std::process::id()
    );
    std::fs::write(dir.join(name), png).map_err(|e| e.to_string())
}

#[cfg(feature = "desktop-tauri")]
pub(super) fn verify_own_desk_menu(window:Window,state:State<'_,DesktopHostState>)->Result<[i32;2],String>{
    use windows_sys::Win32::{Graphics::Gdi::*,Storage::Xps::PrintWindow,UI::WindowsAndMessaging::{IsWindowVisible,IsIconic}};
    if window.label()!="main"||!state.preview_air_ball||!packaged_own_desk_check(){return Err("仅隔离桌面试用核验。".into());}
    let dir=scratch_review_profile().ok_or("专用采集目录无效。")?;
    let hwnd=window.hwnd().map_err(|e|e.to_string())?.0 as windows_sys::Win32::Foundation::HWND;
    let size=window.inner_size().map_err(|e|e.to_string())?;let (w,h)=(size.width as i32,size.height as i32);
    if !(40..=4096).contains(&w)||!(40..=4096).contains(&h){return Err("无效自有窗画幅。".into());}
    let pixels=unsafe{
        if IsWindowVisible(hwnd)==0||IsIconic(hwnd)!=0{return Err("自有窗不可见。".into());}
        let dc=GetDC(hwnd);if dc.is_null(){return Err("自有窗DC无效。".into());}
        let mem=CreateCompatibleDC(dc);if mem.is_null(){ReleaseDC(hwnd,dc);return Err("捕获DC无效。".into());}
        let bmp=CreateCompatibleBitmap(dc,w,h);if bmp.is_null(){DeleteDC(mem);ReleaseDC(hwnd,dc);return Err("捕获位图无效。".into());}
        let prev=SelectObject(mem,bmp);let ok=!prev.is_null()&&PrintWindow(hwnd,mem,3)!=0;SelectObject(mem,prev);
        let mut info:BITMAPINFO=std::mem::zeroed();info.bmiHeader.biSize=std::mem::size_of::<BITMAPINFOHEADER>() as u32;info.bmiHeader.biWidth=w;info.bmiHeader.biHeight=-h;info.bmiHeader.biPlanes=1;info.bmiHeader.biBitCount=32;info.bmiHeader.biCompression=BI_RGB;
        let mut bytes=vec![0u8;w as usize*h as usize*4];
        let n=if ok{GetDIBits(dc,bmp,0,h as u32,bytes.as_mut_ptr().cast(),&mut info,DIB_RGB_COLORS)}else{0};
        DeleteObject(bmp);DeleteDC(mem);ReleaseDC(hwnd,dc);
        if n!=h{return Err("自有WebView菜单未捕获。".into());}bytes
    };
    if !pixels.chunks_exact(4).any(|p|p[0].abs_diff(p[2])>20){return Err("自有窗捕获无可辨图像。".into());}
    // Only the owned client, never screen/desktop or another window. Uncompressed BMP, no dependency.
    let mut bmp=Vec::with_capacity(54+pixels.len());bmp.extend(b"BM");bmp.extend(((54+pixels.len())as u32).to_le_bytes());bmp.extend([0;4]);bmp.extend(54u32.to_le_bytes());bmp.extend(40u32.to_le_bytes());bmp.extend(w.to_le_bytes());bmp.extend((-h).to_le_bytes());bmp.extend(1u16.to_le_bytes());bmp.extend(32u16.to_le_bytes());bmp.extend([0;24]);bmp.extend(pixels);
    std::fs::write(dir.join("Aqua-own-desk-menu.bmp"),bmp).map_err(|e|e.to_string())?;Ok([w,h])
}
#[cfg(feature = "desktop-tauri")]
pub(super) fn desktop_verify(app: tauri::AppHandle, passed: bool, stage: String) {
    if verifying() {
        if std::env::args().any(|a|a=="--with-own-desk-check") {
            let valid=app.state::<DesktopHostState>().preview_air_ball&&packaged_own_desk_check();
            let receipt=valid.then(scratch_review_profile).flatten().filter(|_|stage.len()<=32768).and_then(|dir|std::fs::write(dir.join("own-desk-result.json"),serde_json::json!({"passed":passed,"report":stage}).to_string()).ok());
            println!("desktop verification {} packaged own desk",passed&&receipt.is_some());app.exit(if passed&&receipt.is_some(){0}else{1});return;
        }
        if std::env::args().any(|a|a=="--with-editor-routing") && !toy_check(){
            let valid=app.state::<DesktopHostState>().preview_air_ball && packaged_editor_routing_check();
            // The exact private drag replay includes four actual base joint palettes. Ordinary editor stays small.
            let limit=if valid&&held_drag_response_check(){192*1024}else{32768};
            let receipt=valid.then(scratch_review_profile).flatten().filter(|_|stage.len()<=limit).and_then(|dir|{
                std::fs::write(dir.join("editor-route-result.json"),serde_json::json!({"passed":passed,"report":stage}).to_string()).ok()
            });
            println!("desktop verification {} packaged editor routing",passed&&receipt.is_some());
            app.exit(if passed&&receipt.is_some(){0}else{1});return;
        }
        if std::env::args().any(|a|a=="--with-anatomical-touch") {
            let valid=app.state::<DesktopHostState>().preview_air_ball&&anatomical_touch_check();
            let name=if anatomical_touch_live_path(){"anatomical-live-result.json"}else{"anatomical-touch-result.json"};
            let receipt=valid.then(scratch_review_profile).flatten().filter(|_|stage.len()<=96000).and_then(|dir|std::fs::write(dir.join(name),serde_json::json!({"passed":passed,"report":stage}).to_string()).ok());
            println!("desktop verification {} packaged anatomical touch",passed&&receipt.is_some());
            app.exit(if passed&&receipt.is_some(){0}else{1});return;
        }
        if packaged_air_ball_check() || packaged_body_check(){
            let result=packaged_review_profile().filter(|_|stage.len()<=32768).and_then(|dir|{
                let json=serde_json::json!({"passed":passed,"report":stage});
                std::fs::write(dir.join(if packaged_body_check(){"body-touch-result.json"}else{"air-ball-result.json"}),json.to_string()).ok()
            });
            if result.is_none(){app.exit(1);return;}
        }
        println!("desktop verification {passed} {stage}");
        app.exit(if passed { 0 } else { 1 });
    }
}
