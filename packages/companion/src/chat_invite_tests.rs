use super::*;
use std::time::Duration;

const LIMIT: Duration = Duration::from_secs(3);

struct Model {
    proposals: Mutex<mpsc::Receiver<String>>,
    requested: Sender<String>,
    messages: Sender<Vec<Message>>,
}

impl Backend for Model {
    fn probe(&self, _: &AtomicBool) -> Result<ProbeMeta, Failure> {
        Ok(ProbeMeta { ctx_size: Some(32_768), persona_tokens: Some(120), ..Default::default() })
    }

    fn run(
        &self,
        req: &ChatRequest,
        _: &AtomicBool,
        emit: &mut dyn FnMut(&str),
    ) -> Result<ChatDoneMeta, Failure> {
        self.messages.send(req.messages.clone()).unwrap();
        emit("我已经睡着了。");
        Ok(ChatDoneMeta {
            life_invites: true,
            ..Default::default()
        })
    }

    fn invite(&self, text: &str, _: &AtomicBool) -> Option<String> {
        self.requested.send(text.into()).unwrap();
        self.proposals.lock().unwrap().recv_timeout(LIMIT).ok()
    }

    fn compact(&self, _: &str, _: &[CompactTurn], _: &AtomicBool) -> Result<String, Failure> {
        unreachable!()
    }
}

struct Harness {
    chat: Chat,
    proposals: Sender<String>,
    requested: mpsc::Receiver<String>,
    messages: mpsc::Receiver<Vec<Message>>,
    updates: mpsc::Receiver<(usize, LifeSnapshot)>,
}

impl Harness {
    fn new(store: ChatStore) -> Self {
        let (tx, requested) = mpsc::channel();
        let (outbound, messages) = mpsc::channel();
        let (proposals, rx) = mpsc::channel();
        let (notify, updates) = mpsc::channel();
        let model = Model {
            proposals: Mutex::new(rx),
            requested: tx,
            messages: outbound,
        };
        let chat = Chat::new(Some(Arc::new(model)), store, false, Arc::new(|_, _| {}))
            .with_life_updates(Arc::new(move |id, state| {
                let _ = notify.send((id, state));
            }));
        Self {
            chat,
            proposals,
            requested,
            messages,
            updates,
        }
    }

    fn send(&self, text: &str) -> Vec<Message> {
        self.chat.action(1, "send", text).unwrap();
        assert_eq!(self.requested.recv_timeout(LIMIT).unwrap(), text);
        // A slow classifier cannot hold the turn open, invent a sleep event,
        // or see a prompt assembled from secret memories or prior chat.
        let state = self.chat.action(1, "state", "").unwrap();
        assert!(!state.busy);
        assert_eq!(state.messages.last().unwrap().text, "我已经睡着了。");
        assert_ne!(state.world_state.life.posture, "nap");
        self.messages.recv_timeout(LIMIT).unwrap()
    }
}

#[test]
fn chat_invitation_matches_furniture_and_only_the_confirmed_book_reaches_the_next_turn() {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../../tmp")
        .join(format!(
            "aqua-invite-{}-{}",
            std::process::id(),
            now_unix_secs()
        ));
    let store = ChatStore::at_root(dir.clone());
    let h = Harness::new(store.clone());
    let (seed, reading) = h.chat.verify_daytime_draw(1).unwrap();
    assert!(seed > 0);
    assert_eq!(reading.outcome, "idle");
    let sibling = h.chat.life_snapshot(2);
    let input = h.send("早点睡吧");
    assert!(input[0].text.contains("书还在手里"));
    assert_eq!(store.load_life(1).unwrap().life.snapshot(), reading);
    let mut furniture = store.load_life(1).unwrap().life;
    let clock = h.chat.state.lock().unwrap().sessions[0].world.clock(false);
    furniture
        .act("invite", "nap", reading.revision, clock)
        .unwrap();
    h.proposals.send("nap".into()).unwrap();
    let (owner, invited) = h.updates.recv_timeout(LIMIT).unwrap();
    assert_eq!(owner, 1);
    assert_eq!(invited.outcome, furniture.snapshot().outcome);
    assert_eq!(invited.step, furniture.snapshot().step);
    assert_eq!(invited.book, "hand");
    assert_eq!(h.chat.life_snapshot(2), sibling);
    let mut current = invited;
    if current.step == "deferred" {
        let mut state = h.chat.state.lock().unwrap();
        let session = &mut state.sessions[0];
        let due = Clock {
            now: current.next_at,
            ..clock
        };
        session.sync_life(&store, 1, due, None).unwrap();
        current = session.world.life_snapshot();
    }
    assert_eq!(current.step, "close_book");
    let putting = h
        .chat
        .renderer_action(1, "complete", "close_book", current.revision, true)
        .unwrap();
    assert_eq!(putting.book, "hand");
    let placed = h
        .chat
        .renderer_action(1, "complete", "put_book", putting.revision, true)
        .unwrap();
    assert_eq!(placed.book, "sofa");
    let stopped = h
        .chat
        .life_action(1, "cancel", "", placed.revision)
        .unwrap();
    assert_eq!(stopped.book, "sofa");
    assert_eq!(stopped, store.load_life(1).unwrap().life.snapshot());
    let resumed = Harness::new(store.clone());
    assert_eq!(resumed.chat.life_snapshot(1), stopped);
    let next = resumed.send("书呢？");
    let input = &next.last().unwrap().text;
    assert!(input.contains("书在沙发边"));
    assert!(!input.contains("睡着了"));
    assert_eq!(store.load_state(1).unwrap().turns.len(), 2);
    resumed.chat.action(1, "stop", "").unwrap();
    resumed.proposals.send("nap".into()).unwrap();
    assert!(store.load_state(2).is_none());
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn desktop_text_and_menu_rest_invitation_share_the_same_without_furniture_state() {
    use crate::autonomy::{Attention, AutonomyContext};
    let observed = AutonomyContext { point: [0.5, 1.0], visible: true, allow_motion: true,
        attention: Attention::Free, fullscreen: false, category: None, pointer: None };
    let h = Harness::new(ChatStore::in_memory());
    h.chat.enable_desktop_actions(1).unwrap();
    h.chat.desktop_action(1, "sit", observed).unwrap();
    h.send("休息一会儿吧");
    h.proposals.send("nap".into()).unwrap();
    let (_, text_invite) = h.updates.recv_timeout(LIMIT).unwrap();
    let local = Chat::new(None, ChatStore::in_memory(), true, Arc::new(|_, _| {}));
    local.enable_desktop_actions(1).unwrap();
    local.desktop_action(1, "sit", observed).unwrap();
    let menu_invite = local.desktop_action(1, "invite", observed).unwrap();
    assert_eq!(text_invite.posture, menu_invite.posture);
    assert_eq!(text_invite.outcome, menu_invite.outcome);
    assert_eq!(text_invite.posture, "nap");
    assert_eq!(text_invite.location, "room");
    assert!(text_invite.pending.is_none() && text_invite.motion.is_none());
    assert!(text_invite.recent_events.iter().all(|event| !event.contains("床")));
}

#[test]
fn delayed_invites_cannot_cross_a_cancel_clear_override_deadline_or_unsupported_action() {
    for action in ["stop", "clear", "menu", "expired", "unknown"] {
        let h = Harness::new(ChatStore::in_memory());
        h.send("来休息吧");
        let token = h
            .chat
            .state
            .lock()
            .unwrap()
            .invitation
            .as_ref()
            .unwrap()
            .cancel
            .clone();
        {
            let mut state = h.chat.state.lock().unwrap();
            let invitation = state.invitation.as_mut().unwrap();
            assert!(!invitation.belongs_to(2, &token));
            assert!(!invitation.belongs_to(1, &Arc::new(AtomicBool::new(false))));
            if action == "expired" {
                invitation.expires_at = Instant::now();
            }
        }
        match action {
            "stop" | "clear" => {
                h.chat.action(1, action, "").unwrap();
            }
            "menu" => {
                h.chat.life_action(1, "menu", "read", 0).unwrap();
            }
            _ => {}
        }
        let before = h.chat.life_snapshot(1);
        h.proposals
            .send(if action == "unknown" { "walk" } else { "nap" }.into())
            .unwrap();
        let until = Instant::now() + LIMIT;
        while h.chat.state.lock().unwrap().invitation.is_some() {
            assert!(Instant::now() < until);
            thread::sleep(Duration::from_millis(1));
        }
        assert_eq!(h.chat.life_snapshot(1), before);
        assert!(h.updates.try_recv().is_err());
    }
}
