use std::{path::PathBuf,time::{Duration,Instant}};
use tauri::{DragDropEvent,Emitter,Manager,State,Window,WindowEvent};
use crate::{DesktopHostState,HostAvatarMode};

#[derive(Default)]
pub(crate) struct DropGate {
    next:u64,
    pending:Option<DropReceipt>,
    attempts:u64,
}
struct DropReceipt {id:u64,position:[f64;2],paths:Vec<PathBuf>,epoch:u64,created:Instant}
impl DropGate{
    fn clear(&mut self){self.pending=None;}
    fn record(&mut self,paths:Vec<PathBuf>,position:[f64;2],epoch:u64,now:Instant)->Option<u64>{
        self.clear();
        if paths.is_empty()||!position.iter().all(|x|x.is_finite()&&*x>=0.){return None}
        self.next=self.next.checked_add(1)?;
        self.pending=Some(DropReceipt{id:self.next,position,paths,epoch,created:now});
        Some(self.next)
    }
    fn consume(&mut self,id:u64,position:[f64;2],epoch:u64,now:Instant)->Result<Vec<PathBuf>,String>{
        if !self.pending.as_ref().is_some_and(|p|p.id==id){return Err("没有对应的系统投喂回执。".into());}
        let p=self.pending.take().ok_or("投喂回执已使用。")?;
        if p.position!=position||p.epoch!=epoch||now.saturating_duration_since(p.created)>Duration::from_secs(3){
            return Err("投喂目标已经失效。".into());
        }
        Ok(p.paths)
    }
}
fn available(window:&Window,state:&DesktopHostState)->bool{
    window.label()=="main"&&window.is_visible().unwrap_or(false)&&
        crate::desktop::edge_allowed(state)&&state.mode.lock().is_ok_and(|m|*m==HostAvatarMode::DesktopCutout)
}
// The sole production source of a receipt is the main native WindowContent drop.
fn native_event(window:&Window,event:&DragDropEvent){
    if window.label()!="main"{return}
    let Some(state)=window.try_state::<DesktopHostState>() else{return};
    let Ok(mut gate)=state.drop_gate.lock() else{return};
    match event{
        DragDropEvent::Drop{paths,position}=>{
            let pos=[position.x,position.y];
            // Never receive from an unready/hidden/blocked host.
            if !available(window,&state){gate.clear();return}
            if let Some(id)=gate.record(paths.clone(),pos,state.decision_epoch.load(std::sync::atomic::Ordering::Acquire),Instant::now()){
                drop(gate);
                // No file paths are supplied by the WebView request; only this native receipt.
                let _=window.emit_to("main","aqua:stomach-drop",serde_json::json!({
                    "dropId":id,"position":{"x":pos[0],"y":pos[1]}
                }));
            }
        }
        DragDropEvent::Enter{..}|DragDropEvent::Leave=>gate.clear(),
        _=>{}
    }
}
pub(crate) fn window_event(window:&Window,event:&WindowEvent){
    if let WindowEvent::DragDrop(event)=event{native_event(window,event);}
}
pub(crate) fn take(window:&Window,state:&DesktopHostState,id:u64,position:[f64;2])->Result<Vec<PathBuf>,String>{
    let mut gate=state.drop_gate.lock().map_err(|_|"投喂回执不可用。")?;
    gate.attempts=gate.attempts.saturating_add(1);
    if !available(window,state){gate.clear();return Err("当前不接受文件投喂。".into())}
    gate.consume(id,position,state.decision_epoch.load(std::sync::atomic::Ordering::Acquire),Instant::now())
}

// Test-only fixture: one synthetic file in the private WebView profile. It
// invokes exactly the native event handler, without pretending to be OS OLE.
#[tauri::command]
pub fn verify_stomach_drop(window:Window,state:State<'_,DesktopHostState>,action:String,position:Option<[f64;2]>)->Result<serde_json::Value,String>{
    if !cfg!(debug_assertions)||window.label()!="main"||!std::env::args().any(|arg|arg=="--with-stomach-drop")
        ||!crate::bubble_edge::host::private_test_desktop(){return Err("private stomach fixture only".into())}
    let dir=PathBuf::from(std::env::var("WEBVIEW2_USER_DATA_FOLDER").map_err(|_|"fixture profile missing")?);
    if !dir.file_name().and_then(|s|s.to_str()).is_some_and(|s|s.starts_with("bubble-edge-check-")){return Err("fixture profile mismatch".into())}
    let path=dir.join("aqua-drop-probe.txt");
    const CONTENT:&[u8]=b"Aqua disposable drag-drop fixture, original must remain unchanged.";
    if action=="drop"||action=="enter"{
        if !path.exists(){std::fs::write(&path,CONTENT).map_err(|e|e.to_string())?;}
        let [x,y]=position.ok_or("fixture position missing")?;
        if action=="drop"{
            native_event(&window,&DragDropEvent::Drop{paths:vec![path.clone()],position:tauri::PhysicalPosition::new(x,y)});
        }else{
            native_event(&window,&DragDropEvent::Enter{paths:vec![path.clone()],position:tauri::PhysicalPosition::new(x,y)});
            let _=window.emit_to("main","tauri://drag-enter",serde_json::json!({"paths":[path.clone()],"position":{"x":x,"y":y}}));
        }
    }else if action=="leave"{
        native_event(&window,&DragDropEvent::Leave);
    }else if action!="inspect"&&action!="finish"{return Err("unknown fixture action".into())}
    let attempts=state.drop_gate.lock().map_err(|_|"fixture gate unavailable")?.attempts;
    let items=state.stomach_items()?;
    let unchanged=path.exists()&&std::fs::read(&path).map_err(|e|e.to_string())?==CONTENT;
    if action=="finish"&&path.exists(){std::fs::remove_file(&path).map_err(|e|e.to_string())?;}
    Ok(serde_json::json!({"attempts":attempts,"items":items,"unchanged":unchanged}))
}
#[cfg(test)]
mod tests{
    use super::*;
    #[test]
    fn only_native_matching_fresh_receipt_can_supply_paths(){
        let mut gate=DropGate::default();let t=Instant::now();let p=PathBuf::from("fictional-no-read.txt");
        assert!(gate.consume(1,[1.,2.],0,t).is_err());
        let id=gate.record(vec![p.clone()],[1.,2.],0,t).unwrap();
        assert!(gate.consume(id,[2.,1.],0,t).is_err());
        assert!(gate.consume(id,[1.,2.],0,t).is_err());
        let id=gate.record(vec![p.clone()],[1.,2.],0,t).unwrap();gate.clear();
        assert!(gate.consume(id,[1.,2.],0,t).is_err());
        let id=gate.record(vec![p.clone()],[1.,2.],0,t).unwrap();
        assert!(gate.consume(id,[1.,2.],0,t+Duration::from_secs(4)).is_err());
        let id=gate.record(vec![p.clone()],[1.,2.],0,t).unwrap();
        assert!(gate.consume(id,[1.,2.],1,t).is_err());
        let id=gate.record(vec![p.clone()],[1.,2.],1,t).unwrap();
        assert_eq!(gate.consume(id,[1.,2.],1,t).unwrap(),vec![p]);
        assert!(gate.consume(id,[1.,2.],0,t).is_err());
    }
}
