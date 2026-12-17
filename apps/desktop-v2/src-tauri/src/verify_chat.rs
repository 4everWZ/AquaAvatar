//! Explicit --verify-jetson only. Exercise real IPC and rendering with
//! synthetic text, retaining timings and booleans only.
use super::*;

fn matches(win: &WebviewWindow, script: &str) -> bool {
    eval(win, script).ok() == Some(json!(true))
}

fn send(bubble: &WebviewWindow, prompt: &str) -> Result {
    bubble
        .eval(format!(
            r#"(()=>{{
        const t=document.querySelector('textarea');
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(t,{});
        t.dispatchEvent(new Event('input',{{bubbles:true}}));
    }})()"#,
            json!(prompt)
        ))
        .map_err(message)?;
    wait("send enabled", 3, || {
        matches(
            bubble,
            "document.querySelector('[data-action=send]')?.disabled===false",
        )
    })?;
    bubble
        .eval("document.querySelector('[data-action=send]').click()")
        .map_err(message)
}

pub(super) fn run(pets: &[WebviewWindow], bubble: &WebviewWindow, report: &mut Value) -> Result {
    let pet = &pets[0];
    let app = pet.app_handle();
    let start = Instant::now();
    let ready = "!!document.querySelector('article[data-connection=ready]')";
    wait("device probe", 15, || matches(bubble, ready))?;
    check(
        "formal name",
        matches(
            bubble,
            "document.querySelector('.identity strong')?.textContent==='Aqua'",
        ),
    )?;
    report["probe_ms"] = json!(start.elapsed().as_millis());
    pet.eval(
        r#"window.activities=[];
        window.addEventListener('aqua:activity',e=>window.activities.push(e.detail));
        window.__TAURI__.core.invoke('chat_action',{action:'state',text:''})
            .then(()=>window.chatDenied=false,()=>window.chatDenied=true)"#,
    )
    .map_err(message)?;
    wait("pet cannot call chat directly", 3, || {
        matches(pet, "window.chatDenied===true")
    })?;
    report["pet_denied"] = json!(true);
    let start = Instant::now();
    send(
        bubble,
        "请只回答这道题的阿拉伯数字结果：17 加 25 等于多少？",
    )?;
    wait("visible response or error", 152, || {
        matches(
            bubble,
            "!!document.querySelector('[data-role=assistant],[role=alert]')",
        )
    })?;
    report["first_visible_ms"] = json!(start.elapsed().as_millis());
    let answered = "document.querySelector('[data-role=assistant]')?.textContent.includes('42')===true && !document.querySelector('[data-action=stop],[role=alert]')";
    if wait("complete arithmetic answer", 8, || matches(bubble, answered)).is_err() {
        report["chat_diag"] = eval(
            bubble,
            "({conn:document.querySelector('article')?.dataset.connection,busy:document.querySelector('article')?.dataset.busy,msgs:[...document.querySelectorAll('[data-role]')].map(e=>e.dataset.role+':'+e.textContent),alerts:[...document.querySelectorAll('[role=alert]')].map(e=>e.textContent),stop:!!document.querySelector('[data-action=stop]')})",
        )
        .unwrap_or(json!("eval_failed"));
        return Err("timeout: complete arithmetic answer".into());
    }
    report["answer_ms"] = json!(start.elapsed().as_millis());
    wait("response motion", 3, || {
        matches(pet, "window.activities.join(',')==='thinking,speaking,idle'")
    })?;
    report["activity"] = json!(true);
    bubble.eval(r#"(()=>{const t=document.querySelector('textarea');
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(t,'未发送草稿');
        t.dispatchEvent(new Event('input',{bubbles:true}));})()"#).map_err(message)?;
    wait("draft saved", 2, || {
        app.state::<chat::Chat>().draft(1, None).as_deref() == Ok("未发送草稿")
    })?;
    bubble
        .eval("window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))")
        .map_err(message)?;
    wait("bubble closed", 3, || {
        app.get_webview_window("bubble-1").is_none()
    })?;
    pet.eval(OPEN).map_err(message)?;
    wait("history restored", 8, || {
        app.get_webview_window("bubble-1")
            .is_some_and(|b| matches(&b, answered))
    })?;
    let reopened = app.get_webview_window("bubble-1").ok_or("reopen")?;
    report["history"] = json!(true);
    wait("draft restored", 3, || {
        matches(
            &reopened,
            "document.querySelector('textarea').value==='未发送草稿'",
        )
    })?;
    report["draft"] = json!(true);
    if let Some(other) = pets.get(1) {
        other.eval(OPEN).map_err(message)?;
        wait("other pet has an empty conversation", 8, || {
            app.get_webview_window("bubble-2").is_some_and(|b| {
                matches(&b, ready) && matches(&b, "!document.querySelector('[data-role]') && document.querySelector('textarea').value===''")
            })
        })?;
        report["isolated"] = json!(true);
    }
    reopened
        .eval("document.querySelector('[data-action=expand]').click()")
        .map_err(message)?;
    wait("complete history in expanded view", 3, || {
        matches(&reopened,
        "document.querySelectorAll('#messages [data-role=assistant]').length===1 && document.querySelector('textarea').value==='未发送草稿'")
    })?;
    send(&reopened, "请分十段讲一个关于鲸鱼和灯塔的长故事。")?;
    wait("live second reply", 30, || {
        matches(&reopened,"document.querySelectorAll('[data-role=assistant]').length===2 && !!document.querySelector('[data-action=stop]')")
    })?;
    reopened
        .eval("document.querySelector('[data-action=stop]').click()")
        .map_err(message)?;
    wait("generation stopped", 3, || {
        matches(
            &reopened,
            "!document.querySelector('[data-action=stop],[role=alert]')",
        )
    })?;
    wait("activity released", 3, || {
        matches(
            pet,
            "window.activities.join(',')==='thinking,speaking,idle,thinking,speaking,idle'",
        )
    })?;
    report["stop"] = json!(true);
    reopened
        .eval("document.querySelector('[data-action=clear]').click()")
        .map_err(message)?;
    wait("confirm clear", 3, || {
        matches(
            &reopened,
            "!!document.querySelector('[data-action=confirm-clear]')",
        )
    })?;
    reopened
        .eval("document.querySelector('[data-action=confirm-clear]').click()")
        .map_err(message)?;
    wait("empty after clear", 3, || {
        matches(&reopened, "!document.querySelector('[data-role]')")
    })?;
    thread::sleep(Duration::from_millis(400));
    check(
        "no late reply",
        matches(&reopened, "!document.querySelector('[data-role]')"),
    )?;
    report["cleared"] = json!(true);
    Ok(())
}
