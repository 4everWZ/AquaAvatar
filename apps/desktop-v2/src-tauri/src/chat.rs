use serde::Serialize;
use std::{
    collections::VecDeque,
    panic::{catch_unwind, AssertUnwindSafe},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc::{self, Sender},
        Arc, Mutex,
    },
    thread,
};

const PET_COUNT: usize = 4;
const MAX_INPUT: usize = 1_200;
const MAX_REPLY: usize = 8_000;
const MAX_TURNS: usize = 30;
const MAX_CONTEXT: usize = 2_000;

#[derive(Clone, Debug, Serialize)]
pub struct Message {
    pub role: String,
    pub text: String,
}

// Only fixed, locally authored messages may reach the WebView.
#[derive(Debug, PartialEq)]
pub enum Failure {
    Offline(&'static str),
    Reply(&'static str),
}

impl From<&'static str> for Failure {
    fn from(value: &'static str) -> Self {
        Self::Offline(value)
    }
}

pub trait Backend: Send + Sync {
    fn run(
        &self,
        messages: &[Message],
        cancel: &AtomicBool,
        emit: &mut dyn FnMut(&str),
    ) -> Result<(), Failure>;
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
enum Connection {
    Local,
    Unknown,
    Connecting,
    Ready,
    Offline,
}

#[derive(Serialize)]
pub struct Snapshot {
    revision: u64,
    connection: Connection,
    busy: bool,
    messages: Vec<Message>,
    error: Option<String>,
}

struct Turn {
    user: String,
    assistant: String,
    reply_chars: usize,
    truncated: bool,
    completed: bool,
}

impl Turn {
    fn messages(&self) -> impl Iterator<Item = Message> + '_ {
        std::iter::once(Message {
            role: "user".into(),
            text: self.user.clone(),
        })
        .chain((!self.assistant.is_empty()).then(|| Message {
            role: "assistant".into(),
            text: self.assistant.clone(),
        }))
    }
}

#[derive(Default)]
struct Session {
    // Kept outside turns: neither a probe nor a model request can carry it.
    draft: String,
    revision: u64,
    turns: VecDeque<Turn>,
    error: Option<String>,
}

impl Session {
    fn push(&mut self, user: String) {
        if self.turns.len() == MAX_TURNS {
            self.turns.pop_front();
        }
        self.turns.push_back(Turn {
            user,
            assistant: String::new(),
            reply_chars: 0,
            truncated: false,
            completed: false,
        });
    }

    fn context(&self) -> Vec<Message> {
        let mut turns = self.turns.iter().rev();
        let Some(current) = turns.next() else {
            return Vec::new();
        };
        let mut used = "user".len() + current.user.chars().count();
        let mut kept = vec![current];
        for turn in turns.filter(|turn| turn.completed) {
            used += "user".len() + turn.user.chars().count() + "assistant".len() + turn.reply_chars;
            if used > MAX_CONTEXT {
                break;
            }
            kept.push(turn);
        }
        kept.into_iter().rev().flat_map(Turn::messages).collect()
    }
}

#[derive(Clone, Copy, PartialEq)]
enum Kind {
    Probe,
    Send,
}

struct Active {
    owner: usize,
    kind: Kind,
    cancel: Arc<AtomicBool>,
    speaking: bool,
}

struct State {
    sessions: [Session; PET_COUNT],
    // Last observed health is shared by all pets. An active request can display
    // Connecting while it waits for evidence without losing the previous health.
    health: Connection,
    active: Option<Active>,
}

impl State {
    fn live(&self) -> Option<&Active> {
        self.active
            .as_ref()
            .filter(|run| !run.cancel.load(Ordering::Acquire))
    }

    fn connection(&self) -> Connection {
        match self.live() {
            Some(run) if run.kind == Kind::Probe || self.health != Connection::Ready => {
                Connection::Connecting
            }
            _ => self.health,
        }
    }

    fn changed(&mut self, owner: usize, previous: Connection) {
        if self.connection() == previous {
            self.sessions[owner - 1].revision += 1;
        } else {
            for session in &mut self.sessions {
                session.revision += 1;
            }
        }
    }

    fn snapshot(&self, id: usize) -> Snapshot {
        let session = &self.sessions[id - 1];
        Snapshot {
            revision: session.revision,
            connection: self.connection(),
            busy: self
                .live()
                .is_some_and(|run| run.owner == id && run.kind == Kind::Send),
            messages: session.turns.iter().flat_map(Turn::messages).collect(),
            error: session.error.clone(),
        }
    }
}

type Activity = Sender<(usize, bool)>;

pub struct Chat {
    backend: Option<Arc<dyn Backend>>,
    state: Arc<Mutex<State>>,
    activity: Activity,
}

impl Chat {
    pub fn new(
        backend: Option<Arc<dyn Backend>>,
        activity: Arc<dyn Fn(usize, bool) + Send + Sync>,
    ) -> Self {
        let (sender, receiver) = mpsc::channel();
        if backend.is_some() {
            // Publish in state order and invoke the callback outside the state
            // lock, even when a stop races a streaming delta.
            thread::spawn(move || {
                for (id, speaking) in receiver {
                    let _ = catch_unwind(AssertUnwindSafe(|| activity(id, speaking)));
                }
            });
        }
        let health = if backend.is_some() {
            Connection::Unknown
        } else {
            Connection::Local
        };
        Self {
            backend,
            state: Arc::new(Mutex::new(State {
                sessions: Default::default(),
                health,
                active: None,
            })),
            activity: sender,
        }
    }

    pub fn draft(&self, id: usize, text: Option<String>) -> Result<String, String> {
        let mut state = self.state.lock().map_err(|_| "无法读取草稿。")?;
        let session = state
            .sessions
            .get_mut(id.checked_sub(1).ok_or("无效的桌宠编号。")?)
            .ok_or("无效的桌宠编号。")?;
        if let Some(text) = text {
            if text.chars().take(MAX_INPUT + 1).count() > MAX_INPUT {
                return Err("草稿过长。".into());
            }
            session.draft = text;
            return Ok(String::new());
        }
        Ok(session.draft.clone())
    }

    pub fn action(&self, id: usize, action: &str, text: &str) -> Result<Snapshot, String> {
        if !(1..=PET_COUNT).contains(&id) {
            return Err("无效的桌宠编号。".into());
        }
        let mut state = self.state.lock().map_err(|_| "无法读取聊天状态。")?;
        let before = state.connection();

        match action {
            "state" => return Ok(state.snapshot(id)),
            "stop" | "clear" => {
                let mut changed = false;
                if let Some(run) = state.live().filter(|run| run.owner == id) {
                    run.cancel.store(true, Ordering::Release);
                    if run.speaking {
                        let _ = self.activity.send((id, false));
                    }
                    changed = true;
                }
                let session = &mut state.sessions[id - 1];
                changed |= session.error.take().is_some();
                if action == "clear" {
                    session.draft.clear();
                    changed |= !session.turns.is_empty();
                    session.turns.clear();
                }
                if changed {
                    state.changed(id, before);
                }
                return Ok(state.snapshot(id));
            }
            "probe" if self.backend.is_none() || state.active.is_some() => {
                return Ok(state.snapshot(id));
            }
            "probe" | "send" => {}
            _ => return Err("未知的聊天动作。".into()),
        }

        let kind = if action == "probe" {
            Kind::Probe
        } else {
            Kind::Send
        };
        if state.active.is_some() {
            return Err("Jetson 正在处理另一项请求，请稍后重试。".into());
        }

        let session = &mut state.sessions[id - 1];
        if kind == Kind::Send {
            let text = text.trim();
            if text.is_empty() || text.chars().take(MAX_INPUT + 1).count() > MAX_INPUT {
                return Err("请输入 1 到 1200 字。".into());
            }
            session.push(text.into());
            session.draft.clear();
        }
        session.error = None;

        let Some(backend) = self.backend.clone() else {
            state.changed(id, before);
            return Ok(state.snapshot(id));
        };
        let messages = if kind == Kind::Send {
            session.context()
        } else {
            Vec::new()
        };
        let cancel = Arc::new(AtomicBool::new(false));
        state.active = Some(Active {
            owner: id,
            kind,
            cancel: Arc::clone(&cancel),
            speaking: false,
        });
        state.changed(id, before);
        let snapshot = state.snapshot(id);
        drop(state);

        let worker = Worker {
            state: Arc::clone(&self.state),
            cancel,
            activity: self.activity.clone(),
        };
        let task = worker.clone();
        if thread::Builder::new()
            .name("aqua-chat".into())
            .spawn(move || task.run(backend, messages))
            .is_err()
        {
            worker.finish(Err("无法启动 Jetson 聊天。".into()));
            return self.action(id, "state", "");
        }
        Ok(snapshot)
    }
}

#[derive(Clone)]
struct Worker {
    state: Arc<Mutex<State>>,
    cancel: Arc<AtomicBool>,
    activity: Activity,
}

impl Worker {
    fn run(&self, backend: Arc<dyn Backend>, messages: Vec<Message>) {
        let result = catch_unwind(AssertUnwindSafe(|| {
            if self.cancel.load(Ordering::Acquire) {
                return Ok(());
            }
            backend.run(&messages, &self.cancel, &mut |delta| self.emit(delta))
        }))
        .unwrap_or_else(|_| Err("Jetson 聊天发生异常。".into()));
        self.finish(result);
    }

    fn emit(&self, delta: &str) {
        if delta.is_empty() {
            return;
        }
        let Ok(mut state) = self.state.lock() else {
            return;
        };
        let before = state.connection();
        let Some(active) = state
            .live()
            .filter(|run| run.kind == Kind::Send && Arc::ptr_eq(&self.cancel, &run.cancel))
        else {
            return;
        };
        let id = active.owner;
        let speaking = active.speaking;
        let Some(turn) = state.sessions[id - 1].turns.back_mut() else {
            return;
        };
        let room = MAX_REPLY - turn.reply_chars;
        let mut chars = delta.chars();
        for ch in chars.by_ref().take(room) {
            turn.assistant.push(ch);
            turn.reply_chars += 1;
        }
        turn.truncated |= chars.next().is_some();
        if room == 0 {
            return;
        }

        state.health = Connection::Ready;
        if !speaking {
            if let Some(active) = &mut state.active {
                active.speaking = true;
            }
            let _ = self.activity.send((id, true));
        }
        state.changed(id, before);
    }

    fn finish(&self, result: Result<(), Failure>) {
        let Ok(mut state) = self.state.lock() else {
            return;
        };
        let before = state.connection();
        if !state
            .active
            .as_ref()
            .is_some_and(|run| Arc::ptr_eq(&self.cancel, &run.cancel))
        {
            return;
        }
        let Some(active) = state.active.take() else {
            return;
        };
        // Keep the slot reserved until run exits. Its late events are already
        // invisible after stop/clear, so releasing it changes no snapshot.
        if active.cancel.load(Ordering::Acquire) {
            return;
        }
        let id = active.owner;
        if active.speaking {
            let _ = self.activity.send((id, false));
        }

        let error = match result {
            Ok(()) => {
                state.health = Connection::Ready;
                let turn = state.sessions[id - 1].turns.back_mut();
                match turn.filter(|_| active.kind == Kind::Send) {
                    Some(turn) if turn.truncated => Some("回复过长，已保留前 8000 字。".into()),
                    Some(turn) if turn.assistant.trim().is_empty() => {
                        Some("Jetson 未返回回复正文。".into())
                    }
                    Some(turn) => {
                        turn.completed = true;
                        None
                    }
                    None => None,
                }
            }
            Err(Failure::Offline(message)) => {
                state.health = Connection::Offline;
                Some(message.to_owned())
            }
            Err(Failure::Reply(message)) => {
                state.health = Connection::Ready;
                Some(message.to_owned())
            }
        };
        state.sessions[id - 1].error = error;
        state.changed(id, before);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{Duration, Instant};

    const TIMEOUT: Duration = Duration::from_secs(3);

    struct Script<F>(F);
    impl<F> Backend for Script<F>
    where
        F: Fn(&[Message], &AtomicBool, &mut dyn FnMut(&str)) -> Result<(), Failure> + Send + Sync,
    {
        fn run(
            &self,
            messages: &[Message],
            cancel: &AtomicBool,
            emit: &mut dyn FnMut(&str),
        ) -> Result<(), Failure> {
            (self.0)(messages, cancel, emit)
        }
    }

    fn script<F>(f: F) -> Arc<dyn Backend>
    where
        F: Fn(&[Message], &AtomicBool, &mut dyn FnMut(&str)) -> Result<(), Failure>
            + Send
            + Sync
            + 'static,
    {
        Arc::new(Script(f))
    }

    fn action(chat: &Chat, id: usize, command: &str, text: &str) -> Snapshot {
        chat.action(id, command, text).unwrap()
    }

    fn wait_for_slot(chat: &Chat) {
        let end = Instant::now() + TIMEOUT;
        while chat.state.lock().unwrap().active.is_some() {
            assert!(Instant::now() < end, "backend slot was not released");
            thread::sleep(Duration::from_millis(1));
        }
    }

    fn transcript(snapshot: &Snapshot) -> Vec<(&str, &str)> {
        snapshot
            .messages
            .iter()
            .map(|message| (message.role.as_str(), message.text.as_str()))
            .collect()
    }

    #[test]
    fn unsent_draft_is_private_and_never_becomes_a_turn() {
        let chat = Chat::new(None, Arc::new(|_, _| {}));
        assert!(chat.draft(0, None).is_err());
        chat.draft(1, Some("unsubmitted".into())).unwrap();
        assert_eq!(chat.draft(1, None).unwrap(), "unsubmitted");
        assert_eq!(chat.draft(2, None).unwrap(), "");
        assert!(chat.state.lock().unwrap().sessions[0].context().is_empty());
        action(&chat, 1, "send", "sent");
        assert_eq!(chat.draft(1, None).unwrap(), "");
        chat.draft(1, Some("again".into())).unwrap();
        action(&chat, 1, "clear", "");
        assert_eq!(chat.draft(1, None).unwrap(), "");
    }

    #[test]
    fn local_drafts_stay_with_their_pet_and_limit_unicode_input() {
        let chat = Chat::new(None, Arc::new(|_, _| {}));
        let initial = action(&chat, 1, "state", "");
        assert_eq!(initial.connection, Connection::Local);
        assert_eq!(action(&chat, 1, "probe", "").revision, initial.revision);
        assert!(chat.action(0, "state", "").is_err());
        assert!(chat.action(5, "state", "").is_err());
        assert!(chat.action(1, "send", " \n ").is_err());
        assert!(chat.action(1, "send", &"鱼".repeat(1_201)).is_err());
        let accepted = action(&chat, 1, "send", &"鱼".repeat(1_200));
        assert!(accepted.revision > initial.revision && !accepted.busy);
        assert_eq!(accepted.messages[0].text.chars().count(), MAX_INPUT);
        assert!(action(&chat, 2, "state", "").messages.is_empty());

        for n in 0..MAX_TURNS {
            action(&chat, 1, "send", &n.to_string());
        }
        let reopened = action(&chat, 1, "state", "");
        assert_eq!(reopened.messages.len(), MAX_TURNS);
        assert_eq!(reopened.messages[0].text, "0");
        assert!(action(&chat, 1, "clear", "").messages.is_empty());
    }

    #[test]
    fn concurrent_probes_share_connection_and_backend_slot() {
        let (started_tx, started_rx) = mpsc::channel();
        let (release_tx, release_rx) = mpsc::channel();
        let release = Mutex::new(release_rx);
        let backend = script(move |messages, _, _| {
            started_tx.send(messages.is_empty()).unwrap();
            release.lock().unwrap().recv_timeout(TIMEOUT).unwrap();
            Ok(())
        });
        let chat = Chat::new(Some(backend), Arc::new(|_, _| {}));
        let before = action(&chat, 2, "state", "");
        assert_eq!(before.connection, Connection::Unknown);
        let probe = action(&chat, 1, "probe", "");
        assert_eq!(probe.connection, Connection::Connecting);
        assert!(started_rx.recv_timeout(TIMEOUT).unwrap());
        let coalesced = action(&chat, 2, "probe", "");
        assert_eq!(coalesced.connection, Connection::Connecting);
        assert!(coalesced.revision > before.revision && !coalesced.busy);
        assert!(chat.action(2, "send", "这条仍在草稿").is_err());
        assert!(action(&chat, 2, "state", "").messages.is_empty());
        release_tx.send(()).unwrap();
        wait_for_slot(&chat);
        let next = action(&chat, 2, "state", "");
        assert_eq!(next.connection, Connection::Ready);
        assert!(next.revision > coalesced.revision);
        assert!(matches!(
            started_rx.try_recv(),
            Err(mpsc::TryRecvError::Empty)
        ));
    }

    #[test]
    fn streamed_chunks_and_activity_are_visible_before_completion() {
        let (command_tx, command_rx) = mpsc::channel();
        let commands = Mutex::new(command_rx);
        let (stream_tx, stream_rx) = mpsc::channel();
        let backend = script(move |_, _, emit| {
            emit("前");
            stream_tx.send(()).unwrap();
            commands.lock().unwrap().recv_timeout(TIMEOUT).unwrap();
            emit("后");
            Ok(())
        });
        let (notify_tx, notify_rx) = mpsc::channel();
        let callback_chat = Arc::new(Mutex::new(None::<std::sync::Weak<Chat>>));
        let for_callback = Arc::clone(&callback_chat);
        let activity = Arc::new(move |id, speaking| {
            let chat = for_callback
                .lock()
                .unwrap()
                .as_ref()
                .unwrap()
                .upgrade()
                .unwrap();
            assert!(chat.action(id, "state", "").is_ok());
            notify_tx.send((id, speaking)).unwrap();
        });
        let chat = Arc::new(Chat::new(Some(backend), activity));
        *callback_chat.lock().unwrap() = Some(Arc::downgrade(&chat));

        let sent = action(&chat, 3, "send", "问");
        assert!(sent.busy && sent.connection == Connection::Connecting);
        stream_rx.recv_timeout(TIMEOUT).unwrap();
        assert_eq!(notify_rx.recv_timeout(TIMEOUT).unwrap(), (3, true));
        let partial = action(&chat, 3, "state", "");
        assert!(partial.busy && partial.connection == Connection::Ready);
        assert!(partial.revision > sent.revision);
        assert_eq!(transcript(&partial), [("user", "问"), ("assistant", "前")]);
        command_tx.send(()).unwrap();
        assert_eq!(notify_rx.recv_timeout(TIMEOUT).unwrap(), (3, false));
        wait_for_slot(&chat);
        let complete = action(&chat, 3, "state", "");
        assert!(!complete.busy && complete.revision > partial.revision);
        assert_eq!(
            transcript(&complete),
            [("user", "问"), ("assistant", "前后")]
        );
    }

    #[test]
    fn stop_and_clear_reject_late_parts_and_discard_cancelled_context() {
        for reason in ["stop", "clear"] {
            let (release_tx, release_rx) = mpsc::channel();
            let release = Mutex::new(release_rx);
            let (captured_tx, captured_rx) = mpsc::channel();
            let backend = script(move |messages, cancel, emit| {
                captured_tx.send(messages.to_vec()).unwrap();
                if messages.last().unwrap().text == "第一条" {
                    emit("已收");
                    release.lock().unwrap().recv_timeout(TIMEOUT).unwrap();
                    assert!(cancel.load(Ordering::Acquire));
                    emit("迟到");
                    return Err("已取消后才返回".into());
                }
                emit("新回复");
                Ok(())
            });
            let (activity_tx, activity_rx) = mpsc::channel();
            let chat = Chat::new(
                Some(backend),
                Arc::new(move |_, speaking| {
                    activity_tx.send(speaking).unwrap();
                }),
            );
            action(&chat, 1, "send", "第一条");
            captured_rx.recv_timeout(TIMEOUT).unwrap();
            assert!(activity_rx.recv_timeout(TIMEOUT).unwrap());

            let stopped = action(&chat, 1, reason, "");
            assert!(!stopped.busy);
            assert!(!activity_rx.recv_timeout(TIMEOUT).unwrap());
            assert!(chat.action(2, "send", "另一只").is_err());
            release_tx.send(()).unwrap();
            wait_for_slot(&chat);
            let after = action(&chat, 1, "state", "");
            assert!(after.error.is_none());
            assert_eq!(after.revision, stopped.revision);
            if reason == "clear" {
                assert!(after.messages.is_empty());
            } else {
                assert_eq!(
                    transcript(&after),
                    [("user", "第一条"), ("assistant", "已收")]
                );
            }

            action(&chat, 1, "send", "下一条");
            let next = captured_rx.recv_timeout(TIMEOUT).unwrap();
            assert_eq!(next.len(), 1);
            assert_eq!(next[0].text, "下一条");
            wait_for_slot(&chat);
            assert_eq!(
                action(&chat, 1, "state", "").messages.last().unwrap().text,
                "新回复"
            );
        }
    }

    #[test]
    fn disconnect_keeps_user_text_and_does_not_replay_the_failed_turn() {
        let (captured_tx, captured_rx) = mpsc::channel();
        let backend = script(move |messages, _, emit| {
            captured_tx.send(messages.to_vec()).unwrap();
            if messages.last().unwrap().text == "断线" {
                emit("半句");
                Err("连接中断".into())
            } else {
                emit("答");
                Ok(())
            }
        });
        let chat = Chat::new(Some(backend), Arc::new(|_, _| {}));
        for input in ["原问题", "断线", "用户再次发送"] {
            action(&chat, 4, "send", input);
            wait_for_slot(&chat);
            if input == "断线" {
                let failed = action(&chat, 4, "state", "");
                assert_eq!(failed.connection, Connection::Offline);
                assert_eq!(failed.error.as_deref(), Some("连接中断"));
                assert_eq!(
                    transcript(&failed)[2..],
                    [("user", "断线"), ("assistant", "半句")]
                );
                assert!(action(&chat, 2, "state", "").messages.is_empty());
            }
        }
        let calls: Vec<_> = captured_rx.try_iter().collect();
        assert_eq!(calls.len(), 3);
        assert_eq!(
            calls[2]
                .iter()
                .map(|message| message.text.as_str())
                .collect::<Vec<_>>(),
            ["原问题", "答", "用户再次发送"]
        );
        assert_eq!(action(&chat, 2, "state", "").connection, Connection::Ready);
        assert!(action(&chat, 4, "state", "").error.is_none());
    }

    #[test]
    fn a_length_limit_does_not_disconnect_other_pets_or_pollute_context() {
        let backend = script(|_, _, emit| {
            emit("片段");
            Err(Failure::Reply("长度上限"))
        });
        let chat = Chat::new(Some(backend), Arc::new(|_, _| {}));
        action(&chat, 1, "send", "长故事");
        wait_for_slot(&chat);
        assert_eq!(
            action(&chat, 1, "state", "").error.as_deref(),
            Some("长度上限")
        );
        assert_eq!(action(&chat, 2, "state", "").connection, Connection::Ready);
        let mut state = chat.state.lock().unwrap();
        state.sessions[0].push("新问题".into());
        assert_eq!(state.sessions[0].context().len(), 1);
    }

    #[test]
    fn snapshots_preserve_the_frontend_wire_contract() {
        let chat = Chat::new(None, Arc::new(|_, _| {}));
        let snapshot = action(&chat, 1, "send", "试写");
        assert_eq!(
            serde_json::to_value(snapshot).unwrap(),
            serde_json::json!({
                "revision": 1,
                "connection": "local",
                "busy": false,
                "messages": [{ "role": "user", "text": "试写" }],
                "error": null
            })
        );
    }

    #[test]
    fn a_backend_panic_releases_the_slot_and_an_oversized_reply_stays_bounded() {
        let backend = script(|messages, _, emit| {
            let text = &messages.last().unwrap().text;
            if text == "panic" {
                panic!("simulated backend failure");
            }
            assert_eq!(messages.len(), 1);
            emit(&"长".repeat(MAX_REPLY));
            emit("末");
            Ok(())
        });
        let chat = Chat::new(Some(backend), Arc::new(|_, _| {}));
        action(&chat, 1, "send", "panic");
        wait_for_slot(&chat);
        let failed = action(&chat, 1, "state", "");
        assert_eq!(failed.connection, Connection::Offline);
        assert!(failed.error.is_some());
        assert_eq!(transcript(&failed), [("user", "panic")]);
        action(&chat, 1, "send", "length");
        wait_for_slot(&chat);
        let capped = action(&chat, 1, "state", "");
        assert_eq!(capped.connection, Connection::Ready);
        assert!(capped.error.is_some());
        assert_eq!(
            capped.messages.last().unwrap().text.chars().count(),
            MAX_REPLY
        );
    }

    #[test]
    fn outbound_context_budget_counts_roles_without_splitting_turns() {
        let mut session = Session::default();
        for (user, reply) in [(100, 100), (390, 390)] {
            session.push("问".repeat(user));
            let turn = session.turns.back_mut().unwrap();
            turn.assistant = "答".repeat(reply);
            turn.reply_chars = reply;
            turn.completed = true;
        }
        session.push("新".repeat(MAX_INPUT));
        let context = session.context();
        let total: usize = context
            .iter()
            .map(|m| m.role.len() + m.text.chars().count())
            .sum();
        assert_eq!(total, 1_997);
        assert_eq!(
            context.iter().map(|m| m.role.as_str()).collect::<Vec<_>>(),
            ["user", "assistant", "user"]
        );
        assert_eq!(context[0].text.chars().count(), 390);
        assert_eq!(context[2].text.chars().count(), MAX_INPUT);
    }
}
