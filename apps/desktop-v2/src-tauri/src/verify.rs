//! Opt-in smoke checks against actual Windows WebView2 instances. The probe
//! uses only test controls and geometry, never sends input to external apps.
use super::*;
use serde_json::{json, Value};
use std::{
    env, fs,
    path::PathBuf,
    sync::mpsc,
    thread,
    time::{Duration, Instant},
};
use windows_sys::Win32::{
    Foundation::{HWND, POINT},
    UI::WindowsAndMessaging::{GetAncestor, WindowFromPoint, GA_ROOT},
};
#[path = "memory.rs"]
mod memory;

pub fn folder() -> Result<PathBuf> {
    Ok(env::current_exe()
        .map_err(message)?
        .parent()
        .ok_or("missing program folder")?
        .join("verification"))
}

fn wait(name: &str, limit: u64, mut condition: impl FnMut() -> bool) -> Result {
    let end = Instant::now() + Duration::from_secs(limit);
    while !condition() {
        if Instant::now() >= end {
            return Err(format!("timeout: {name}"));
        }
        thread::sleep(Duration::from_millis(50));
    }
    Ok(())
}

fn eval(win: &WebviewWindow, script: &str) -> Result<Value> {
    let (tx, rx) = mpsc::channel();
    win.eval_with_callback(script, move |s| {
        let _ = tx.send(s);
    })
    .map_err(message)?;
    let result = rx.recv_timeout(Duration::from_secs(3)).map_err(message)?;
    serde_json::from_str(&result).map_err(message)
}

fn check(name: &str, pass: bool) -> Result {
    if !pass {
        return Err(format!("failed: {name}"));
    }
    Ok(())
}

fn playing(win: &WebviewWindow) -> bool {
    eval(win, "document.documentElement.dataset.playing==='true'").ok() == Some(json!(true))
}

fn form(win: &WebviewWindow) -> Option<Value> {
    eval(win, "document.documentElement.dataset.form").ok()
}

fn hit_test(win: &WebviewWindow) -> Result<bool> {
    let pos = win.outer_position().map_err(message)?;
    let size = win.outer_size().map_err(message)?;
    let hwnd = win.hwnd().map_err(message)?.0 as HWND;
    let hits = |x: i32, y: i32| {
        let point = POINT {
            x: pos.x + x,
            y: pos.y + y,
        };
        // SAFETY: only compare the hit-tested root to our own window. No input
        // is injected and the other window, if any, is never queried for content.
        unsafe { GetAncestor(WindowFromPoint(point), GA_ROOT) == hwnd }
    };
    Ok(!hits(2, 2) && hits(size.width as i32 / 2, size.height as i32 / 3))
}

fn overlap(first: &WebviewWindow, second: &WebviewWindow) -> Result {
    use windows_sys::Win32::UI::WindowsAndMessaging::{SetWindowPos, SWP_NOACTIVATE, SWP_NOSIZE};
    let upper = first.hwnd().map_err(message)?.0 as HWND;
    let lower = second.hwnd().map_err(message)?.0 as HWND;
    let origin = first.outer_position().map_err(message)?;
    let previous = second.outer_position().map_err(message)?;
    let size = second.outer_size().map_err(message)?;
    let point = POINT {
        x: origin.x + 2,
        y: origin.y + 2,
    };
    // SAFETY: move just our second pet. Its face should be directly below the
    // top-left transparent corner of the first pet, ordered immediately behind.
    let moved = unsafe {
        SetWindowPos(
            lower,
            upper,
            point.x - size.width as i32 / 2,
            point.y - size.height as i32 / 3,
            0,
            0,
            SWP_NOACTIVATE | SWP_NOSIZE,
        )
    };
    check("place overlapping windows", moved != 0)?;
    let result = wait("pass through to second pet", 3, || unsafe {
        GetAncestor(WindowFromPoint(point), GA_ROOT) == lower && hit_test(first).unwrap_or(false)
    });
    second.set_position(previous).map_err(message)?;
    result
}

fn sample_set() -> Result<Vec<memory::Sample>> {
    (0..4)
        .map(|_| {
            thread::sleep(Duration::from_secs(1));
            memory::sample()
        })
        .collect()
}

const TAP: &str = r#"(()=>{
  const c=document.querySelector('canvas'), b=c.getBoundingClientRect()
  for (const type of ['pointerdown','pointerup'])
    c.dispatchEvent(new PointerEvent(type, {pointerType:'mouse', pointerId:1, isPrimary:true,
      button:0, bubbles:true, clientX:b.x+b.width/2, clientY:b.y+b.height/3}))
})()"#;

const OPEN: &str = r#"(()=>{
  const c=document.querySelector('canvas'), b=c.getBoundingClientRect()
  c.dispatchEvent(new MouseEvent('dblclick', {button:0, bubbles:true, clientX:b.x+b.width/2, clientY:b.y+b.height/3}))
})()"#;

fn editing(win: &WebviewWindow, on: bool) -> bool {
    eval(win, "document.documentElement.dataset.editing").ok() == Some(json!(on.to_string()))
}

fn require_denied(win: &WebviewWindow, actions: &str) -> Result {
    win.eval(format!(
        r#"(()=>{{
      document.body.dataset.denied='pending'
      Promise.all([{actions}].map(action=>
        window.__TAURI__.core.invoke('pet_action',{{action,value:150}}).then(()=>false,()=>true)
      )).then(rejected=>document.body.dataset.denied=rejected.every(Boolean)?'yes':'no')
    }})()"#
    ))
    .map_err(message)?;
    wait("restricted actions rejected", 3, || {
        eval(win, "document.body.dataset.denied").ok() == Some(json!("yes"))
    })
}

fn follow_check(pet: &WebviewWindow) -> Result {
    let app = pet.app_handle();
    check(
        "native cursor timer",
        app.state::<Host>().interaction.probe_ticks() > 0,
    )?;
    let pos = pet.outer_position().map_err(message)?;
    let size = pet.outer_size().map_err(message)?;
    // Never read or change the user's pointer. Only pass synthetic points.
    let point = POINT {
        x: pos.x - 100,
        y: pos.y + size.height as i32 + 40,
    };
    pet.eval(
        r#"window.aquaSamples=0; window.aquaOutside=false; window.aquaLookDetail=undefined;
      window.addEventListener('aqua:look',e=>{
        window.aquaLookDetail=e.detail;
        if (e.detail) ++window.aquaSamples
        window.aquaOutside=!!e.detail && e.detail.x<0 && e.detail.y>1
      })"#,
    )
    .map_err(message)?;
    follow::sample(app, Some(point))?;
    follow::sample(app, Some(point))?;
    wait("deduplicated outside gaze", 2, || {
        eval(pet, "window.aquaSamples===1 && window.aquaOutside").ok() == Some(json!(true))
    })?;
    let far = POINT {
        x: pos.x + size.width as i32 + 1600,
        y: pos.y,
    };
    follow::sample(app, Some(far))?;
    wait("far outside gaze emits null", 2, || {
        eval(pet, "window.aquaLookDetail===null").ok() == Some(json!(true))
    })?;
    follow::sample(app, Some(point))?;
    wait("near outside gaze restored", 2, || {
        eval(pet, "window.aquaSamples===2 && window.aquaOutside").ok() == Some(json!(true))
    })?;
    follow::set_pause(app, follow::LOCKED, true);
    follow::sample(app, Some(point))?;
    check(
        "session lock",
        eval(pet, "window.aquaSamples===2 && !window.aquaOutside")? == true,
    )?;
    follow::set_pause(app, follow::LOCKED, false);
    follow::toggle(app);
    follow::sample(app, Some(point))?;
    check("opt out", eval(pet, "window.aquaSamples===2")? == true)?;
    follow::toggle(app);
    follow::sample(app, Some(point))?;
    check(
        "gaze resumed",
        eval(pet, "window.aquaSamples===3 && window.aquaOutside")? == true,
    )
}

fn edit_check(pet: &WebviewWindow, report: &mut Value) -> Result {
    let initial = pet.outer_position().map_err(message)?;
    let old = pet.inner_size().map_err(message)?;
    report["initial_size"] = json!(old);
    require_denied(pet, "'scale'")?;
    pet.eval("window.__TAURI__.core.invoke('pet_set_pref',{key:'locked',value:'true'})")
        .map_err(message)?;
    wait("locked state synced", 2, || {
        pet.app_handle().state::<Host>().is_locked(1)
    })?;
    require_denied(pet, "'drag'")?;
    pet.eval("window.__TAURI__.core.invoke('pet_set_pref',{key:'locked',value:'false'})")
        .map_err(message)?;
    wait("unlocked state synced", 2, || {
        !pet.app_handle().state::<Host>().is_locked(1)
    })?;
    pet.eval("document.querySelector('canvas').dispatchEvent(new WheelEvent('wheel',{deltaY:168,bubbles:true,cancelable:true}))").map_err(message)?;
    pet.eval("document.querySelector('canvas').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}))").map_err(message)?;
    wait("enter editing", 3, || editing(pet, true))?;
    check("wheel disabled", pet.inner_size().map_err(message)? == old)?;
    follow::sample(
        pet.app_handle(),
        Some(POINT {
            x: initial.x - 200,
            y: initial.y - 100,
        }),
    )?;
    check(
        "gaze paused in editor",
        eval(pet, "window.aquaSamples===3 && !window.aquaOutside")? == true,
    )?;
    let hwnd = pet.hwnd().map_err(message)?.0 as HWND;
    // SAFETY: test our own window's corner without injecting OS input.
    check("handles not clipped", unsafe {
        GetAncestor(
            WindowFromPoint(POINT {
                x: initial.x + 2,
                y: initial.y + 2,
            }),
            GA_ROOT,
        ) == hwnd
    })?;
    pet.set_position(PhysicalPosition::new(initial.x - 13, initial.y - 17))
        .map_err(message)?;
    wait("native move", 2, || {
        pet.outer_position().is_ok_and(|pos| pos != initial)
    })?;
    pet.eval(
        r#"(()=>{
      const h=document.querySelector('[data-action=scale]')
      for(const [type,y] of [['pointerdown',400],['pointermove',336],['pointerup',336]]) {
        h.dispatchEvent(new PointerEvent(type,{pointerType:'mouse',pointerId:1,isPrimary:true,
          button:0,buttons:type==='pointerup'?0:1,bubbles:true,cancelable:true,
          screenX:400,screenY:y,clientX:300,clientY:y-320}))
      }
    })()"#,
    )
    .map_err(message)?;
    wait("handle resize", 3, || {
        pet.inner_size()
            .is_ok_and(|s| s.width > old.width && s.height > old.height)
    })?;
    report["scaled_size"] = json!(pet.inner_size().map_err(message)?);
    pet.eval("document.querySelector('[data-action=form]').click()")
        .map_err(message)?;
    wait("Q to mature", 5, || form(pet) == Some(json!("mature")))?;
    if env::var_os("AQUA_VERIFY_PORTRAIT").is_some() {
        // Read the character canvas during its draw frame. No desktop pixels.
        pet.eval(
            r#"requestAnimationFrame(() => requestAnimationFrame(() => {
                window.portraitProof = document.querySelector('canvas').toDataURL('image/png')
            }))"#,
        )
        .map_err(message)?;
        wait("standing portrait drawn", 3, || {
            eval(pet, "!!window.portraitProof").ok() == Some(json!(true))
        })?;
        report["portrait"] = eval(pet, "window.portraitProof")?;
        pet.eval("delete window.portraitProof").map_err(message)?;
    }
    pet.eval("document.querySelector('[data-action=form]').click()")
        .map_err(message)?;
    wait("mature to Q", 5, || form(pet) == Some(json!("q")))?;
    report["switch"] = json!(true);
    pet.eval("document.querySelector('[data-action=done]').click()")
        .map_err(message)?;
    wait("restore scaled silhouette", 3, || {
        !pet.state::<Host>().interaction.editing(1)
            && editing(pet, false)
            && hit_test(pet).unwrap_or(false)
    })?;
    report["edit_mode"] = json!(true);
    Ok(())
}

#[path = "verify_chat.rs"]
mod verify_chat;
#[path = "verify_room.rs"]
mod verify_room;
#[path = "verify_stride.rs"]
mod verify_stride;
#[path = "verify_voice.rs"]
mod verify_voice;

// Only the transparent native layer contains the table. Inspect the support
// and the area above it separately so DOM book state alone cannot pass.
fn check_table(pet: &WebviewWindow, expected: &str) -> Result {
    wait("committed book prop", 2, || {
        eval(pet, "document.documentElement.dataset.bookProp").ok() == Some(json!(expected))
    })?;
    let view = pet.clone();
    let (tx, rx) = mpsc::channel();
    pet.app_handle()
        .run_on_main_thread(move || {
            let result = (|| -> Result<_> {
                let owner = view.hwnd().map_err(message)?.0 as HWND;
                Ok((
                    room::base(&view)?,
                    room::backdrop_alpha(owner, 114, 377),
                    room::backdrop_alpha(owner, 114, 345),
                ))
            })();
            let _ = tx.send(result);
        })
        .map_err(message)?;
    let (base, support, book) = rx.recv_timeout(Duration::from_secs(3)).map_err(message)??;
    check("prop keeps the compact stage", base == BASE)?;
    check(
        "support and book match actual handoff",
        match expected {
            "stand" => support.is_some_and(|a| a > 200) && book == Some(0),
            "rest" => support.is_some_and(|a| a > 200) && book.is_some_and(|a| a > 200),
            _ => support.is_none() && book.is_none(),
        },
    )
}

fn bedtime_check(pet: &WebviewWindow, report: &mut Value) -> Result {
    let chat = pet.state::<chat::Chat>();
    let read = "document.documentElement.dataset.clip==='read'";
    let invoke = |key: &str, value: &str| {
        pet.eval(format!(
            "window.__TAURI__.core.invoke('pet_set_pref',{{key:'{key}',value:'{value}'}})"
        ))
        .map_err(message)
    };
    let (seed, chosen) = chat.verify_daytime_draw(1)?;
    check(
        "idle daytime choice",
        chosen.posture == "read" && chosen.outcome == "idle" && chosen.book == "hand",
    )?;
    report["daytime_draw_seed"] = json!(seed);
    display_life(pet, chosen)?;
    wait("full Chibi read clip", 5, || {
        eval(pet, read).ok() == Some(json!(true))
    })?;
    let reading = chat.life_snapshot(1);
    let props = pet.state::<Host>().character.is_none()
        && pet
            .app_handle()
            .asset_resolver()
            .iter()
            .any(|(path, _)| path == "/rig-assets/q/props/book-stand.png");
    if props {
        check_table(pet, "stand")?;
        report["table_ready"] = json!(true);
    }
    for activity in ["thinking", "speaking", "idle"] {
        pet.eval(format!(
            "window.dispatchEvent(new CustomEvent('aqua:activity',{{detail:'{activity}'}}))"
        ))
        .map_err(message)?;
        thread::sleep(Duration::from_millis(300));
        check("read while responding", eval(pet, read)? == true)?;
    }
    if pet.state::<Host>().character.is_some() {
        return bedtime_sequence(pet, "q", report);
    }
    for target in ["mature", "q"] {
        invoke("form", target)?;
        wait("switch while reading", 5, || {
            form(pet) == Some(json!(target))
        })?;
        let snapshot = chat.action(1, "state", "")?;
        check(
            "chat agrees with rendered form",
            json!(snapshot)["world_state"]["form"] == target,
        )?;
        check("shared activity", chat.life_snapshot(1) == reading)?;
        if target == "mature" {
            let expected = if chat.has_reading {
                "s.room==='compact' && s.clip==='read'"
            } else {
                "s.room==='off' && s.posture==='read' && s.clip!=='read'"
            };
            wait("display matches Mature reading capability", 6, || {
                eval(
                    pet,
                    &format!("(s=>{expected})(document.documentElement.dataset)"),
                )
                .ok()
                    == Some(json!(true))
            })?;
        }
    }
    wait("resume read", 5, || {
        eval(pet, read).ok() == Some(json!(true))
    })?;
    report["read_across_forms"] = json!(true);
    report["mature_reading_available"] = json!(chat.has_reading);
    bedtime_sequence(pet, "q", report)?;
    let mature_motion = pet
        .app_handle()
        .asset_resolver()
        .iter()
        .any(|(path, _)| path == "/rig-assets/mature/motion/nap.png");
    if mature_motion {
        invoke("form", "mature")?;
        wait("mature ready for bedtime", 5, || {
            form(pet) == Some(json!("mature"))
                && eval(pet, "document.documentElement.dataset.clip==='nap'").ok()
                    == Some(json!(true))
        })?;
        invoke("action", "idle")?;
        wait("mature standing", 5, || {
            eval(
                pet,
                "(s=>s.room==='off' && s.posture==='idle' && s.step==='stable')(document.documentElement.dataset)",
            )
            .ok()
                == Some(json!(true))
        })?;
        bedtime_sequence(pet, "mature", report)?;
    }
    let asleep = chat.life_snapshot(1);
    let targets = if mature_motion {
        ["q", "mature"]
    } else {
        ["mature", "q"]
    };
    for target in targets {
        invoke("form", target)?;
        wait("switch while sleeping", 5, || {
            form(pet) == Some(json!(target))
        })?;
        check(
            "shared sleep",
            chat.life_snapshot(1).revision == asleep.revision,
        )?;
        if target == "q" || mature_motion {
            wait("resume nap", 5, || {
                eval(pet, "document.documentElement.dataset.clip==='nap'").ok() == Some(json!(true))
            })?;
        }
    }
    report["nap_across_forms"] = json!(true);
    check("sleep confirmed", chat.life_snapshot(1).pending.is_none())
}

fn bedtime_sequence(pet: &WebviewWindow, target: &str, report: &mut Value) -> Result {
    let chat = pet.state::<chat::Chat>();
    let mature = target == "mature";
    let revision = chat.life_snapshot(1).revision;
    let mut walk_start = if mature {
        Some(pet.outer_position().map_err(message)?)
    } else {
        None
    };
    pet.eval("document.querySelector('canvas').dispatchEvent(new PointerEvent('pointermove',{bubbles:true}))").map_err(message)?;
    wait("toolbar", 3, || {
        eval(pet, "!!document.querySelector('[data-action=actions]')").ok() == Some(json!(true))
    })?;
    pet.eval("document.querySelector('[data-action=actions]').click()")
        .map_err(message)?;
    wait("invite button", 3, || {
        eval(pet, "!!document.querySelector('[data-action=invite]')").ok() == Some(json!(true))
    })?;
    check(
        "read menu reflects available artwork",
        eval(
            pet,
            "!!document.querySelector('button[data-posture=read]:enabled')",
        )? == json!(!mature || chat.has_reading),
    )?;
    check(
        "sit and eat menu reflect current form",
        eval(
            pet,
            "document.querySelectorAll('button[data-posture=sit],button[data-posture=eat]').length",
        )? == json!(if mature { 0 } else { 2 }),
    )?;
    pet.eval("document.querySelector('[data-action=invite]').click()")
        .map_err(message)?;
    let fixture: Value =
        serde_json::from_str(include_str!("../../../../packages/contracts/bedtime.json"))
            .map_err(message)?;
    let mut clips = vec![];
    let mut direction = 0;
    let mut handoff = false;
    for step in fixture["steps"]
        .as_array()
        .ok_or("missing bedtime steps")?
        .iter()
        .skip(1)
        .filter(|step| !mature || matches!(step["id"].as_str(), Some("walk" | "nap")))
    {
        let clip = &step["clip"];
        if step["id"] == "put_book" && step["optional"] == true {
            wait("full or short book sequence", 5, || {
                matches!(chat.life_snapshot(1).step.as_str(), "put_book" | "stand")
            })?;
            handoff = chat.life_snapshot(1).step == "put_book";
            report["book_handoff_available"] = json!(handoff);
            if report["table_ready"] == true {
                check("full pack requires a visible handoff", handoff)?;
            }
            if !handoff {
                continue;
            }
        }
        // A daytime invitation waits for the local reading grace period.
        let timeout = if clip == "read_out" { 24 } else { 5 };
        let phase = if clip == "nap" {
            json!("stable")
        } else {
            step["id"].clone()
        };
        wait(&format!("render {target} {clip}"), timeout, || {
            eval(pet, &format!("(s=>s.form==='{target}'&&s.step==={phase}&&s.clip==={clip}&&s.room==='off')(document.documentElement.dataset)"))
                .ok() == Some(json!(true))
        })?;
        let state = chat.life_snapshot(1);
        if mature {
            check(
                "Mature advances only through walk and nap",
                state.revision == revision + clips.len() as u64 + 1,
            )?;
        }
        check(
            "clip agrees with local life",
            step["posture"] == state.posture && step["location"] == state.location,
        )?;
        let book = match step["id"].as_str() {
            Some("close_book" | "put_book") => "hand",
            _ if handoff || mature && report["book_handoff_available"] == true => "sofa",
            _ => "unknown",
        };
        check(
            "book agrees with renderer and chat",
            state.book == book
                && eval(pet, "document.documentElement.dataset.book")? == book
                && json!(chat.action(1, "state", "")?)["world_state"]["life"]["book"] == book,
        )?;
        if !mature && report["table_ready"] == true {
            if let Some(phase) = match clip.as_str() {
                Some("put_book") => Some("stand"),
                Some("idle") => Some("rest"),
                Some("walk") => Some("none"),
                _ => None,
            } {
                check_table(pet, phase)?;
                report[format!("prop_{phase}")] = json!(true);
            }
        }
        match clip.as_str() {
            Some("idle") => walk_start = Some(pet.outer_position().map_err(message)?),
            Some("walk") => direction = verify_stride::moving(pet, "walk")?,
            Some("sit_in") | Some("nap") if walk_start.is_some() => {
                let start = walk_start.take().ok_or("missing standing pose")?;
                let end = pet.outer_position().map_err(message)?;
                let dx = end.x - start.x;
                check(
                    "walk to bed moved in the rendered direction",
                    start.y == end.y && dx != 0 && dx.signum() == direction,
                )?;
                report[format!("{target}_bed_walk_px")] = json!(dx);
            }
            _ => {}
        }
        clips.push(clip);
    }
    report[if target == "q" {
        "rendered"
    } else {
        "mature_rendered"
    }] = json!(clips);
    check("sleep confirmed", chat.life_snapshot(1).pending.is_none())
}

fn run(app: &AppHandle, count: usize, report: &mut Value) -> Result {
    let started = Instant::now();
    let host = app.state::<Host>();
    wait("all ready", 20, || {
        (1..=count).all(|id| host.is_ready(&format!("pet-{id}")))
    })?;
    report["ready_ms"] = json!(started.elapsed().as_millis());
    let pets = (1..=count)
        .map(|id| {
            app.get_webview_window(&format!("pet-{id}"))
                .ok_or("missing pet".into())
        })
        .collect::<Result<Vec<_>>>()?;
    let pet = &pets[0];
    let mut canvas = vec![];
    for (index, win) in pets.iter().enumerate() {
        wait("visible canvas playback", 3, || playing(win))?;
        let info=eval(win,"(()=>{const c=document.querySelector('canvas'); const gl=c?.getContext('webgl2'); return {webgl2:!!gl&&!gl.isContextLost(), width:c?.width, height:c?.height, form:document.documentElement.dataset.form, playing:document.documentElement.dataset.playing}})()")?;
        check(
            "WebGL2",
            info["webgl2"] == true && info["playing"] == "true",
        )?;
        check(
            "form binding",
            info["form"] == if index == 0 { "q" } else { "mature" },
        )?;
        canvas.push(info);
    }
    report["canvases"] = json!(canvas);
    if host.verify_voice {
        return verify_voice::run(pet, report);
    }
    if host.verify_room {
        return verify_room::run(pet, report);
    }
    if host.verify_stride || (host.character.is_some() && !host.verify_life) {
        return verify_stride::run(pet, report);
    }
    if host.verify_life {
        return bedtime_check(pet, report);
    }
    thread::sleep(Duration::from_secs(3));
    report["visible"] = json!(sample_set()?);
    wait("native silhouette before resize", 3, || {
        hit_test(pet).unwrap_or(false)
    })?;
    report["silhouette"] = json!(true);
    if pets.len() > 1 {
        overlap(pet, &pets[1])?;
        report["overlap"] = json!(true);
    }

    follow_check(pet)?;
    report["outside_gaze"] = json!(true);
    edit_check(pet, report)?;

    // Single click does NOT open bubble-1; hover toolbar [data-action=chat] opens compact bubble.
    pet.eval(TAP).map_err(message)?;
    thread::sleep(Duration::from_millis(300));
    check(
        "single click does not open bubble",
        app.get_webview_window("bubble-1").is_none(),
    )?;

    let start = Instant::now();
    pet.eval("document.querySelector('canvas').dispatchEvent(new PointerEvent('pointermove',{bubbles:true}))").map_err(message)?;
    wait("hover toolbar opens", 3, || {
        eval(pet, "document.documentElement.dataset.toolbar==='open' && !!document.querySelector('[data-action=chat]')").ok() == Some(json!(true))
    })?;
    pet.eval("document.querySelector('[data-action=chat]').click()")
        .map_err(message)?;
    wait("bubble ready", 8, || host.is_ready("bubble-1"))?;
    let bubble = app.get_webview_window("bubble-1").ok_or("missing bubble")?;
    report["bubble_ready_ms"] = json!(start.elapsed().as_millis());
    check(
        "compact bubble mode",
        eval(
            &bubble,
            "document.querySelector('[data-mode]')?.dataset.mode==='compact'",
        )? == true,
    )?;
    if host.verify_jetson {
        return verify_chat::run(&pets, &bubble, report);
    }
    bubble
        .eval("document.querySelector('[data-action=expand]').click()")
        .map_err(message)?;
    wait("expanded panel mode", 3, || {
        eval(&bubble, "document.querySelector('[data-mode]')?.dataset.mode==='expanded' && !!document.querySelector('[data-tab=memory]')").ok() == Some(json!(true))
    })?;
    check("bubble controls",eval(&bubble,"Boolean(document.querySelector('form textarea') && document.querySelector('#messages'))")?==true)?;
    bubble.eval("(()=>{const t=document.querySelector('textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(t,'测试消息'); t.dispatchEvent(new Event('input',{bubbles:true}));})()").map_err(message)?;
    wait("bubble draft", 2, || {
        eval(
            &bubble,
            "document.querySelector('textarea').value==='测试消息'",
        )
        .ok()
            == Some(json!(true))
    })?;
    bubble.eval("document.querySelector('textarea').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,isComposing:true}))").map_err(message)?;
    check("composition retained",eval(&bubble,"document.querySelector('textarea').value==='测试消息'&&!document.querySelector('#messages').innerText.includes('测试消息')")?==true)?;
    bubble.eval("document.querySelector('textarea').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}))").map_err(message)?;
    wait("local message", 2, || {
        eval(
            &bubble,
            "document.querySelector('#messages').innerText.includes('测试消息')",
        )
        .ok()
            == Some(json!(true))
    })?;
    report["local_message"] = json!(true);
    require_denied(&bubble, "'scale','drag','quit'")?;
    report["isolation"] = json!(true);
    report["bubble"] = json!(memory::sample()?);
    if !app.state::<chat::Chat>().has_reading {
        bubble
            .eval("document.querySelector('[data-tab=settings]').click()")
            .map_err(message)?;
        wait("settings hide unavailable reading controls", 3, || {
            eval(&bubble, "!!document.querySelector('[data-pref=form-q]') && !document.querySelector('[data-pref=fullRoom]')")
                .ok() == Some(json!(true))
        })?;
        report["room_preference_hidden"] = json!(true);
    } else if let Some(other) = pets.get(1) {
        verify_room::settings_isolation(&bubble, other)?;
        report["room_preference_isolation"] = json!(true);
    }
    bubble
        .eval("window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))")
        .map_err(message)?;
    wait("bubble released", 3, || {
        app.get_webview_window("bubble-1").is_none()
    })?;
    pet.eval(OPEN).map_err(message)?;
    wait("reopen bubble", 8, || {
        host.is_ready("bubble-1") && app.get_webview_window("bubble-1").is_some()
    })?;
    let bubble = app
        .get_webview_window("bubble-1")
        .ok_or("missing reopened bubble")?;
    wait(
        "restore only the latest local note in compact mode",
        3,
        || {
            eval(&bubble,
        "document.querySelector('.speech-line [data-role=user]')?.textContent.includes('测试消息')===true && !document.querySelector('#messages,[data-action=clear],[data-action=edit]')"
    ).ok()==Some(json!(true))
        },
    )?;
    bubble
        .eval("document.querySelector('[data-action=expand]').click()")
        .map_err(message)?;
    wait("edit is available in expanded panel", 3, || {
        eval(
            &bubble,
            "!!document.querySelector('article[data-mode=expanded] [data-action=edit]')",
        )
        .ok()
            == Some(json!(true))
    })?;
    bubble
        .eval("document.querySelector('[data-action=edit]').click()")
        .map_err(message)?;
    wait("edit from bubble", 3, || {
        app.get_webview_window("bubble-1").is_none() && editing(pet, true)
    })?;
    check(
        "owner isolation",
        (2..=count).all(|id| !host.interaction.editing(id)),
    )?;
    pet.eval("window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))")
        .map_err(message)?;
    wait("escape editor", 3, || editing(pet, false))?;
    report["bubble_edit"] = json!(true);

    for win in &pets {
        win.close().map_err(message)?;
    }
    wait("hidden paused", 4, || {
        pets.iter().all(|w| {
            w.is_visible().ok() == Some(false)
                && eval(w, "document.documentElement.dataset.playing==='false'").ok()
                    == Some(json!(true))
        })
    })?;
    report["hidden"] = json!(sample_set()?);
    follow::sample(app, Some(POINT { x: 1, y: 1 }))?;
    check(
        "hidden gaze paused",
        eval(pet, "window.aquaSamples===3")? == true,
    )?;
    use windows_sys::Win32::UI::WindowsAndMessaging::{PostMessageW, WM_LBUTTONUP};
    let hwnd = pet.hwnd().map_err(message)?.0 as HWND;
    // SAFETY: address our registered tray callback on our first pet only.
    check("tray restore command", unsafe {
        PostMessageW(hwnd, tray::CALLBACK, 1, WM_LBUTTONUP as isize) != 0
    })?;
    wait("all restored", 4, || {
        pets.iter()
            .all(|w| w.is_visible().unwrap_or(false) && playing(w))
    })?;
    report["restored"] = json!(true);
    Ok(())
}

pub fn start(app: AppHandle) {
    thread::spawn(move || {
        let count = app.state::<Host>().count;
        let mut report = json!({"pets":count,"ok":false});
        if let Err(reason) = run(&app, count, &mut report) {
            report["error"] = json!(reason);
            if let Some(win) = app.get_webview_window("pet-1") {
                if let Ok(diagnostic)=eval(&win,"({ready:document.readyState,app:!!window.__TAURI__,scripts:document.scripts.length,canvas:!!document.querySelector('canvas'),form:document.documentElement.dataset.form,playing:document.documentElement.dataset.playing,children:document.body.childElementCount})") {
                    report["diagnostic"]=diagnostic;
                }
            }
        } else {
            report["ok"] = json!(true);
        }
        let written = folder().is_ok_and(|path| {
            fs::create_dir_all(&path)
                .and_then(|_| {
                    let host = app.state::<Host>();
                    let kind = if host.verify_voice {
                        "voice"
                    } else if host.character.is_some() && host.verify_life {
                        "character-life"
                    } else if host.character.is_some() {
                        "character"
                    } else if app.state::<Host>().verify_jetson {
                        "jetson"
                    } else if app.state::<Host>().verify_life {
                        "life"
                    } else if app.state::<Host>().verify_room {
                        "room"
                    } else if app.state::<Host>().verify_stride {
                        "stride"
                    } else {
                        "probe"
                    };
                    fs::write(
                        path.join(format!("{kind}-{count}.json")),
                        report.to_string(),
                    )
                })
                .is_ok()
        });
        app.exit(if written && report["ok"] == true {
            0
        } else {
            1
        });
    });
}
