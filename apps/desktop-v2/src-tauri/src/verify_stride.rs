//! Exercise the same WebView controls and native window as a regular walk.
//! No pointer input is injected. The verification profile is in memory.
use super::*;

fn invoke(pet: &WebviewWindow, command: &str, args: Value, accepted: bool) -> Result {
    // A refused stride resolves to zero. A permissions or transport error
    // must not be counted as a successful stale-revision check.
    let expected = if accepted {
        "ok"
    } else if command == "pet_stride" {
        "zero"
    } else {
        "error"
    };
    pet.eval(format!(
        "window.aquaStrideResult=null;
         window.__TAURI__.core.invoke('{command}',{args})
          .then(v=>window.aquaStrideResult=v===0?'zero':'ok',()=>window.aquaStrideResult='error')"
    ))
    .map_err(message)?;
    wait(&format!("{command} {args}"), 3, || {
        eval(pet, "window.aquaStrideResult").ok() == Some(json!(expected))
    })
}

fn pref(pet: &WebviewWindow, key: &str, value: &str) -> Result {
    invoke(
        pet,
        "pet_set_pref",
        json!({ "key":key,"value":value }),
        true,
    )
}

fn rejected_stroll(pet: &WebviewWindow) -> Result {
    let start = pet.outer_position().map_err(message)?;
    let revision = pet.state::<chat::Chat>().life_snapshot(1).revision;
    invoke(
        pet,
        "pet_set_pref",
        json!({"key":"action","value":"stroll"}),
        false,
    )?;
    check(
        "blocked walk did not change pose or position",
        pet.outer_position().map_err(message)? == start
            && pet.state::<chat::Chat>().life_snapshot(1).revision == revision,
    )
}

fn walk_menu(pet: &WebviewWindow) -> Result {
    pet.eval("document.querySelector('canvas').dispatchEvent(new PointerEvent('pointermove',{bubbles:true}))")
        .map_err(message)?;
    for selector in ["[data-action=actions]", "[data-posture=stroll]"] {
        wait(selector, 3, || {
            eval(
                pet,
                &format!("!!document.querySelector('{selector}:enabled')"),
            )
            .ok()
                == Some(json!(true))
        })?;
        pet.eval(format!("document.querySelector('{selector}').click()"))
            .map_err(message)?;
    }
    Ok(())
}

fn native_actor(pet: &WebviewWindow) -> Result<bool> {
    let view = pet.clone();
    let (tx, rx) = mpsc::channel();
    pet.app_handle()
        .run_on_main_thread(move || {
            let result = (|| -> Result<bool> {
                let owner = view.hwnd().map_err(message)?.0 as HWND;
                let Some((layer, point)) = room::walk_probe(owner)? else {
                    return Ok(false);
                };
                verify_room::check_layer(owner, layer)?;
                // SAFETY: compare the root at this frame's opaque body to
                // our pet, without targeting input or reading screen contents.
                check("walker still receives pointer input", unsafe {
                    GetAncestor(WindowFromPoint(point), GA_ROOT) == owner
                })?;
                Ok(true)
            })();
            let _ = tx.send(result);
        })
        .map_err(message)?;
    rx.recv_timeout(Duration::from_secs(2)).map_err(message)?
}

// Require an actual painted, displayed motion layer, not just a scheduled clip.
pub(super) fn moving(pet: &WebviewWindow, step: &str) -> Result<i32> {
    let probe = format!(
        r#"(()=>{{
      const s=document.documentElement.dataset,c=document.querySelector('canvas[data-motion]')
      if(s.step!=='{step}'||s.stride!=='moving'||s.motion!==s.clip||s.clip!=='walk'||
        !c?.getBoundingClientRect().width || getComputedStyle(c).opacity!=='0' ||
        getComputedStyle(document.querySelector('canvas')).opacity!=='0' || s.room!=='off') return 0
      const tiny=document.createElement('canvas')
      tiny.width=48; tiny.height=63
      const ctx=tiny.getContext('2d')
      ctx.drawImage(c,0,0,48,63)
      const rgba=ctx.getImageData(0,0,48,63).data
      let opaque=0
      for(let i=3;i<rgba.length;i+=4) if(rgba[i]>96) opaque++
      return opaque>35 && opaque<2900 ? Number(s.direction) : 0
    }})()"#
    );
    let mut direction = 0;
    wait(
        &format!("visible {step} overlay and native stride"),
        5,
        || {
            direction = eval(pet, &probe).ok().and_then(|v| v.as_i64()).unwrap_or(0);
            matches!(direction, -1 | 1) && native_actor(pet).unwrap_or(false)
        },
    )?;
    Ok(direction as i32)
}

// A window move, a canvas repaint and a new pose are three different things.
// Probe only this verification WebView. Collect timing, never pixel data or URLs.
const START_CADENCE: &str = r#"(()=>{
  const ctx=document.querySelector('canvas[data-motion]').getContext('2d')
  const draw=ctx.drawImage, read=ctx.getImageData, times=[], poses=[], commits=[], samples=[], trips=[], raf=[], seen=new Set()
  let sent, frameId
  const frame=t=>{raf.push(t);frameId=requestAnimationFrame(frame)}
  frameId=requestAnimationFrame(frame)
  // The bridge updates data-stride once after each acknowledged native
  // presentation, including repeated values. Begin and end have no pixels.
  const observer=new MutationObserver(()=>{
    if(sent===undefined||document.documentElement.dataset.stride!=='moving')return
    const now=performance.now()
    commits.push(now); trips.push(now-sent); sent=undefined
  })
  observer.observe(document.documentElement,{attributes:true,attributeFilter:['data-stride']})
  ctx.getImageData=function(...args){
    const result=read.call(this,...args)
    sent=performance.now()
    samples.push(sent-times.at(-1))
    return result
  }
  let previous, image
  ctx.drawImage=function(source,...args){
    draw.call(this,source,...args)
    const now=performance.now()
    const crop=args.length===8?args.slice(0,4).join(','):''
    times.push(now)
    if(image!==source||previous!==crop){
      image=source;previous=crop;poses.push(now)
      seen.add(source.src+'#'+crop)
    }
  }
  window.endCadence=()=>{
    ctx.drawImage=draw;ctx.getImageData=read;observer.disconnect();cancelAnimationFrame(frameId)
    const quantiles=data=>{
      const a=data.sort((x,y)=>x-y), p=t=>Math.round((a[Math.floor(t*a.length)]??0)*10)/10
      return {p50_ms:p(.5),p95_ms:p(.95)}
    }
    const stats=stamps=>{
      const gaps=stamps.slice(1).map((t,i)=>t-stamps[i]).sort((a,b)=>a-b)
      const round=v=>Math.round(v*10)/10
      return {count:stamps.length,hz:stamps.length>1?round(1000*gaps.length/(stamps.at(-1)-stamps[0])):0,
        p95_ms:round(gaps[Math.floor(gaps.length*.95)]??0)}
    }
    return {paints:stats(times),changes:stats(poses),unique:seen.size,ack:stats(commits),
      display:stats(raf),readback:quantiles(samples),roundtrip:quantiles(trips)}
  }
})()"#;

fn stroll(pet: &WebviewWindow, expected: i32, cadence: &mut Value) -> Result<i32> {
    let chat = pet.state::<chat::Chat>();
    let bubble = pet
        .get_webview_window("bubble-1")
        .ok_or("missing stationary chat")?;
    let fixed = bubble.outer_position().map_err(message)?;
    let mut shifted = false;
    let start = pet.outer_position().map_err(message)?;
    let size = pet.outer_size().map_err(message)?;
    pet.eval(START_CADENCE).map_err(message)?;
    walk_menu(pet)?;
    let direction = moving(pet, "stroll")?;
    check(
        "walk faces free space or returns to anchor",
        direction == expected,
    )?;
    let active = chat.life_snapshot(1);
    check(
        "manual stroll",
        active.step == "stroll" && active.pending.is_none(),
    )?;
    let mut positions = vec![start.x];
    let mut unexpected = false;
    let area = pet.current_monitor().map_err(message)?.ok_or("monitor")?;
    let left = area.work_area().position.x;
    let right = left + area.work_area().size.width as i32 - size.width as i32;
    wait("stroll completion", 10, || {
        shifted |= bubble.outer_position().ok() != Some(fixed);
        let Ok(pos) = pet.outer_position() else {
            return false;
        };
        if let Some(&prev) = positions.last() {
            if prev != pos.x {
                unexpected |= (pos.x - prev).signum() != direction;
                positions.push(pos.x);
            }
        }
        unexpected |= pos.y != start.y || !(left..=right).contains(&pos.x);
        eval(pet, "(s=>s.stride==='idle'&&s.step==='stable'&&s.posture==='idle')(document.documentElement.dataset)").ok() == Some(json!(true))
    })?;
    *cadence = eval(pet, "window.endCadence()")?;
    check("stride surface released on landing", !native_actor(pet)?)?;
    check(
        "moving overlay actually changed pose",
        cadence["unique"].as_u64().is_some_and(|n| n > 1)
            && cadence["ack"]["count"] == cadence["paints"]["count"],
    )?;
    let finished = chat.life_snapshot(1);
    check(
        "one completion, no extra life transitions",
        finished.revision == active.revision + 1
            && finished.outcome == "completed"
            && finished.pending.is_none(),
    )?;
    let dx = positions.last().ok_or("missing endpoint")? - start.x;
    let ratio = f64::from(dx.abs()) / f64::from(size.height);
    check(
        "multiple forward steps inside work area",
        !unexpected
            && positions.len() >= 3
            && (0.05..=0.57).contains(&ratio)
            && pet.outer_size().map_err(message)? == size,
    )?;
    wait("silhouette follows walker", 3, || {
        hit_test(pet).unwrap_or(false)
    })?;
    check(
        "chat stayed fixed through steps and landing",
        !shifted && bubble.outer_position().map_err(message)? == fixed,
    )?;
    invoke(
        pet,
        "pet_stride",
        json!({"action":"begin","travel":0.2,"revision":active.revision}),
        false,
    )?;
    check(
        "stale movement rejected",
        pet.outer_position().map_err(message)?.x == start.x + dx,
    )?;
    Ok(dx)
}

pub fn run(pet: &WebviewWindow, report: &mut Value) -> Result {
    pet.eval("window.aquaDrops=0; window.addEventListener('aqua:drop',()=>window.aquaDrops++)")
        .map_err(message)?;
    invoke(
        pet,
        "pet_open_panel",
        json!({"expanded":false,"tab":"chat"}),
        true,
    )?;
    let host = pet.state::<Host>();
    wait("quick chat ready", 8, || host.is_ready("bubble-1"))?;
    let bubble = pet
        .get_webview_window("bubble-1")
        .ok_or("missing quick chat")?;
    if let Some(pack) = &host.character {
        wait("external character in pet and local chat", 3, || {
            eval(pet, "document.querySelector('.pet')?.getAttribute('aria-label')").ok() == Some(json!(pack.name))
                && eval(&bubble, "document.querySelector('[data-connection=local] .identity strong')?.textContent").ok() == Some(json!(pack.name))
        })?;
        invoke(&bubble, "pet_pack", json!({"file":"manifest.json"}), false)?;
        invoke(pet, "pet_pack", json!({"file":"../manifest.json"}), false)?;
        invoke(
            pet,
            "pet_set_pref",
            json!({"key":"form","value":"mature"}),
            false,
        )?;
        report["isolated_character"] = json!(true);
    }
    // The first desktop window starts at the right edge. A second excursion
    // with the same step plan should approach the user's original placement.
    let first = stroll(pet, -1, &mut report["outbound"])?;
    report["compact_fixed"] = json!(true);
    invoke(
        &bubble,
        "pet_open_panel",
        json!({"expanded":true,"tab":"chat"}),
        true,
    )?;
    wait("expanded chat before return", 3, || {
        eval(
            &bubble,
            "!!document.querySelector('article[data-mode=expanded]')",
        )
        .ok()
            == Some(json!(true))
    })?;
    let second = stroll(pet, 1, &mut report["return"])?;
    report["expanded_fixed"] = json!(true);
    bubble
        .eval("window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))")
        .map_err(message)?;
    wait("release quick chat", 3, || {
        pet.get_webview_window("bubble-1").is_none()
    })?;
    check("return near origin", (first + second).abs() < first.abs())?;
    report["q_displacement_px"] = json!([first, second]);
    if host.character.is_some() {
        invoke(
            pet,
            "pet_open_panel",
            json!({"expanded":true,"tab":"settings"}),
            true,
        )?;
        wait("single form settings", 8, || {
            pet.get_webview_window("bubble-1").is_some_and(|window|
                eval(&window, "!!document.querySelector('[data-pref=gaze]') && !document.querySelector('[data-pref=form-mature],[data-pref=fullRoom]')").ok() == Some(json!(true)))
        })?;
        return Ok(());
    }

    pref(pet, "form", "mature")?;
    wait("mature ready", 5, || form(pet) == Some(json!("mature")))?;
    invoke(pet, "pet_action", json!({"action":"edit","value":1}), true)?;
    rejected_stroll(pet)?;
    invoke(
        pet,
        "pet_action",
        json!({"action":"scale","value":80}),
        true,
    )?;
    let area = pet.current_monitor().map_err(message)?.ok_or("monitor")?;
    let x = area.work_area().position.x;
    let y = pet.outer_position().map_err(message)?.y;
    invoke(
        pet,
        "pet_open_panel",
        json!({"expanded":false,"tab":"chat"}),
        true,
    )?;
    wait("compact chat before manual placement", 8, || {
        host.is_ready("bubble-1")
    })?;
    let bubble = pet
        .get_webview_window("bubble-1")
        .ok_or("missing compact chat")?;
    let before = bubble.outer_position().map_err(message)?;
    // Reproduce the native placement callbacks without starting an interactive
    // drag, which would capture the user's cursor.
    host.strides.drag(1, true);
    pet.set_position(PhysicalPosition::new(x, y))
        .map_err(message)?;
    wait("place at left boundary", 3, || {
        pet.outer_position().is_ok_and(|p| p.x == x)
    })?;
    host.strides.drag(1, false);
    wait("manual placement moves chat", 3, || {
        bubble.outer_position().is_ok_and(|p| p != before)
    })?;
    report["drag_reanchors"] = json!(true);
    invoke(pet, "pet_action", json!({"action":"edit","value":0}), true)?;
    wait("editing ended", 3, || editing(pet, false))?;
    report["mature_displacement_px"] = json!(stroll(pet, 1, &mut report["mature_stride"])?);
    report["mature_fixed"] = json!(true);

    let fixed = bubble.outer_position().map_err(message)?;
    pref(pet, "action", "stroll")?;
    check("returning mature step", moving(pet, "stroll")? == -1)?;
    pref(pet, "locked", "true")?;
    wait("interrupt on lock", 3, || {
        eval(
            pet,
            "(s=>s.step==='stable'&&s.stride==='idle')(document.documentElement.dataset)",
        )
        .ok()
            == Some(json!(true))
    })?;
    check(
        "interrupted walk leaves chat in place",
        bubble.outer_position().map_err(message)? == fixed,
    )?;
    check("no stale layer after interruption", !native_actor(pet)?)?;
    rejected_stroll(pet)?;
    pref(pet, "locked", "false")?;
    pref(pet, "visibility", "false")?;
    rejected_stroll(pet)?;
    pref(pet, "visibility", "true")?;
    wait("restored after hidden", 3, || {
        playing(pet) && hit_test(pet).unwrap_or(false)
    })?;
    check(
        "no synthetic drops",
        eval(pet, "window.aquaDrops===0")? == true,
    )?;
    report["locked_edit_hidden"] = json!(true);
    report["native_layer_and_pointer"] = json!(true);
    report["manual_stroll"] = json!(true);
    report["no_drag"] = json!(true);
    Ok(())
}
