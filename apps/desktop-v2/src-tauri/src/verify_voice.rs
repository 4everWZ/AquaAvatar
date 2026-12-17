//! Explicit --verify-voice only. Observe both WebViews while the packaged
//! worker uses synthetic input. Never inject audio, activity or mouth events.
use super::*;

const OBSERVE: &str = r#"(()=>{
  const d=document.documentElement.dataset
  const p=window.aquaCall={states:[],reading:true,interrupted:false,resumed:false}
  const frame=()=>({
    voice:d.voice, speech:Number(d.speech), clip:d.clip, book:d.book,
    viseme:d.viseme??null, eye:d.eye??null, gaze_y:d.gazeY??null
  })
  window.aquaVoiceFrame=frame
  window.addEventListener('aqua:voice',({detail:e})=>{
    if(e.state) p.states.push(e.state)
    if(e.interrupted) p.interrupted=true
    if(p.interrupted && e.state==='listening') p.resumed=true
  })
  function sample(){
    const f=frame()
    if(f.clip!=='read'||f.book!=='hand') p.reading=false
    if(f.voice==='speaking'&&f.speech>0.08&&f.clip==='read'&&f.book==='hand'&&
        f.viseme&&f.viseme!=='closed'&&f.eye&&f.eye!=='closed'&&Number(f.gaze_y)<-0.1)
      p.speaking=f
    if(!p.states.includes('ended')&&!p.states.includes('error')) requestAnimationFrame(sample)
  }
  sample()
})()"#;

fn matches(win: &WebviewWindow, script: &str) -> bool {
    eval(win, script).ok() == Some(json!(true))
}

fn click(win: &WebviewWindow, action: &str) -> Result {
    let selector = format!("document.querySelector('button[data-action={action}]:enabled')");
    // Rust registers the window before React receives the host capabilities.
    // Wait for actual layout, then dispatch a single click without retrying it.
    wait(&format!("layout for {action} control"), 3, || {
        matches(win, &format!("{selector}?.getClientRects().length>0"))
    })?;
    check(
        &format!("enabled {action} control"),
        eval(
            win,
            &format!("(()=>{{const b={selector}; b?.click(); return !!b}})()"),
        )? == true,
    )
}

pub(super) fn run(pet: &WebviewWindow, report: &mut Value) -> Result {
    let app = pet.app_handle();
    let host = app.state::<Host>();
    let calls = app.state::<voice::Calls>();
    check(
        "single synthetic voice fixture",
        host.verify && host.verify_voice && calls.available(),
    )?;
    let chat = app.state::<chat::Chat>();
    let (seed, chosen) = chat.verify_daytime_draw(1)?;
    check(
        "daytime reading",
        chosen.posture == "read" && chosen.book == "hand",
    )?;
    report["daytime_draw_seed"] = json!(seed);
    display_life(pet, chosen)?;
    wait("Chibi reading with book", 5, || {
        matches(
            pet,
            "(d=>d.clip==='read'&&d.book==='hand')(document.documentElement.dataset)",
        )
    })?;
    wait("looking at page with table", 3, || {
        matches(pet,
        "(d=>Number(d.gazeY)>0.5&&d.bookProp==='stand'&&d.viseme==='closed')(document.documentElement.dataset)")
    })?;
    pet.eval(OPEN).map_err(message)?;
    wait("visible voice bubble", 8, || {
        host.is_ready("bubble-1")
            && app
                .get_webview_window("bubble-1")
                .is_some_and(|b| b.is_visible().unwrap_or(false))
    })?;
    let bubble = app.get_webview_window("bubble-1").ok_or("missing bubble")?;
    let before = json!(chat.action(1, "state", "")?);
    pet.eval(OBSERVE).map_err(message)?;
    let result = exercise(pet, &bubble, &calls, report);
    report["trace"] = eval(pet, "window.aquaCall").unwrap_or(Value::Null);
    if result.is_err() {
        report["bubble_phase"] = eval(
            &bubble,
            "document.querySelector('article')?.dataset.voice??null",
        )
        .unwrap_or(Value::Null);
        voice::revoke(app);
    }
    result?;
    let after = json!(chat.action(1, "state", "")?);
    check(
        "voice leaves the text session unchanged",
        ["messages", "summary", "memories", "archived_count", "epoch"]
            .iter()
            .all(|key| before.get(*key).is_some() && before.get(*key) == after.get(*key))
            && matches(&bubble, "!document.querySelector('[data-role]')"),
    )?;
    report["history_unchanged"] = json!(true);
    // Esc also has to revoke a call during startup, before ASR is ready.
    click(&bubble, "call")?;
    click(&bubble, "consent")?;
    wait("second fixture active", 3, || calls.active(1))?;
    bubble
        .eval("window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))")
        .map_err(message)?;
    wait("Esc releases owner and closes bubble", 3, || {
        !calls.active(1) && app.get_webview_window("bubble-1").is_none()
    })?;
    report["esc_releases_call"] = json!(true);
    check(
        "reading preserved throughout voice",
        report["trace"]["reading"] == true
            && chat.life_snapshot(1).posture == "read"
            && chat.life_snapshot(1).book == "hand",
    )
}

fn exercise(
    pet: &WebviewWindow,
    bubble: &WebviewWindow,
    calls: &voice::Calls,
    report: &mut Value,
) -> Result {
    click(bubble, "call")?;
    wait("explicit voice consent", 3, || {
        matches(
            bubble,
            "!!document.querySelector('article[data-voice=ask] [data-action=consent]')",
        )
    })?;
    bubble
        .eval(
            r#"window.__TAURI__.core.invoke('voice_action',{action:'start',approved:false})
        .then(()=>window.denied=false,()=>window.denied=true)"#,
        )
        .map_err(message)?;
    wait("reject unapproved start", 3, || {
        matches(bubble, "window.denied===true")
    })?;
    check(
        "no call before consent",
        !calls.active(1) && matches(pet, "window.aquaCall.states.length===0"),
    )?;
    report["consent_required"] = json!(true);
    let start = Instant::now();
    click(bubble, "consent")?;
    wait("fixture activation", 3, || calls.active(1))?;
    wait("voiced reading frame or device error", 30, || {
        !calls.active(1)
            || matches(pet, "!!window.aquaCall.speaking")
            && matches(bubble, "!!document.querySelector('article[data-voice=speaking] [data-action=interrupt]:enabled')")
    })?;
    check("active voice output", calls.active(1))?;
    report["consent_to_frame_ms"] = json!(start.elapsed().as_millis());
    let interrupt = Instant::now();
    click(bubble, "interrupt")?;
    wait("interrupt acknowledged and listening restored", 4, || {
        matches(pet, "window.aquaCall.resumed&&document.documentElement.dataset.voice==='listening'&&document.documentElement.dataset.speech==='0'")
        && matches(bubble, "document.querySelector('article[data-voice=listening] p')?.textContent.includes('已打断')===true")
    })?;
    report["interrupt_to_ui_ms"] = json!(interrupt.elapsed().as_millis());
    wait("closed viseme and return to page", 2, || {
        matches(
            pet,
            "(d=>d.viseme==='closed'&&Number(d.gazeY)>0.5)(document.documentElement.dataset)",
        )
    })?;
    report["resumed"] = eval(pet, "window.aquaVoiceFrame()")?;
    check(
        "silent reading after interruption",
        calls.active(1)
            && report["resumed"]["clip"] == "read"
            && report["resumed"]["book"] == "hand"
            && report["resumed"]["speech"] == 0,
    )?;
    click(bubble, "hangup")?;
    wait("voice released and text controls restored", 3, || {
        !calls.active(1)
        && matches(pet, "window.aquaCall.states.at(-1)==='ended'&&document.documentElement.dataset.voice==='ended'&&document.documentElement.dataset.speech==='0'")
        && matches(bubble, "!!document.querySelector('article[data-mode] button[data-action=call]:enabled')")
    })?;
    report["active_after_hangup"] = json!(calls.active(1));
    Ok(())
}
