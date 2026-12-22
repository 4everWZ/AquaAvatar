//! Opt-in regression of the desktop chat entry point using synthetic inputs.
use aqua_companion::{
    chat::{Backend, Chat, ChatDoneMeta, ChatRequest, CompactTurn, Failure, ProbeMeta},
    chat_store::ChatStore,
    jetson,
};
use std::{path::Path, sync::{Arc, atomic::{AtomicBool, AtomicUsize, Ordering}}, thread, time::{Duration, Instant}};

struct ObserveDirective {
    backend: Arc<dyn Backend>,
    directives: AtomicUsize,
}

impl Backend for ObserveDirective {
    fn probe(&self, cancel: &AtomicBool) -> Result<ProbeMeta, Failure> { self.backend.probe(cancel) }
    fn run(&self, request: &ChatRequest, cancel: &AtomicBool, emit: &mut dyn FnMut(&str)) -> Result<ChatDoneMeta, Failure> {
        if request.messages.len() == 1 && request.messages[0].text.starts_with("<runtime_directive>\n")
            && request.messages[0].text.contains("</runtime_directive>\n\n") {
            self.directives.fetch_add(1, Ordering::Relaxed);
        }
        self.backend.run(request, cancel, emit)
    }
    fn invite(&self, text: &str, cancel: &AtomicBool) -> Option<String> { self.backend.invite(text, cancel) }
    fn compact(&self, summary: &str, turns: &[CompactTurn], cancel: &AtomicBool) -> Result<String, Failure> {
        self.backend.compact(summary, turns, cancel)
    }
}

#[test]
#[ignore = "requires the authorized local Jetson and its deployed model"]
fn desktop_chat_against_local_jetson() {
    let config = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../.local/jetson/aqua-jetson.json");
    let backend = Arc::new(ObserveDirective { backend: jetson::configured_at(&config).expect("local Jetson configuration unavailable"), directives: AtomicUsize::new(0) });
    let chat = Chat::new(Some(backend.clone()), ChatStore::in_memory(), true, Arc::new(|_, _| {}));
    let cases = [
        ("identity", "你在哪里运行？"),
        ("perception", "你听见我的电脑风扇了吗？"),
        ("arithmetic", "2+3 等于几？"),
    ];
    let mut failed = Vec::new();
    for (index, (label, question)) in cases.into_iter().enumerate() {
        let id = index + 1;
        chat.enable_desktop_actions(id).unwrap();
        chat.set_form(id, "q");
        chat.verify_autonomy_daytime(id).unwrap();
        let started = Instant::now();
        chat.action(id, "send", question).unwrap();
        let snapshot = loop {
            let snapshot = serde_json::to_value(chat.action(id, "state", "").unwrap()).unwrap();
            if snapshot["busy"] == false { break snapshot; }
            if started.elapsed() >= Duration::from_secs(165) {
                chat.action(id, "stop", "").unwrap();
                panic!("synthetic {label} did not finish within the backend deadline");
            }
            thread::sleep(Duration::from_millis(100));
        };
        // Synthetic in-memory sessions only. Diagnostics stay off by default.
        let reply = snapshot["messages"].as_array().and_then(|messages| messages.last())
            .filter(|message| message["role"] == "assistant")
            .and_then(|message| message["text"].as_str()).unwrap_or_default();
        let text = reply.to_lowercase().replace(char::is_whitespace, "");
        if std::env::var_os("AQUA_INSPECT_SYNTHETIC").is_some() { eprintln!("{label} {reply:?}"); }
        let correct = match label {
            "identity" => text.contains("jetson"),
            // A subjective response has no prescribed wording or polarity.
            "perception" => !text.contains("<runtime_directive>"),
            "arithmetic" => {
                let answer = text.split(['。','！','!','，',',']).next().unwrap_or_default().trim_end_matches('.');
                matches!(answer, "5" | "五") || ["等于5", "等于五", "=5", "＝5", "是5", "是五"]
                    .iter().any(|needle| answer.ends_with(needle))
            }
            _ => unreachable!(),
        };
        let ready = snapshot["connection"] == "ready" && snapshot["error"].is_null() && !reply.trim().is_empty();
        let directive = backend.directives.load(Ordering::Relaxed) == index + 1;
        let ok = ready && directive && correct;
        eprintln!("case={label} elapsed_ms={} connection={} directive={} answer_ok={} reply_chars={}", started.elapsed().as_millis(), snapshot["connection"], directive, correct, reply.chars().count());
        if !ok { failed.push(label); }
        chat.action(id, "stop", "").unwrap();
    }
    assert!(failed.is_empty(), "synthetic chat checks failed: {failed:?}");
}
