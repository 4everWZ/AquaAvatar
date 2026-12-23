use super::*;
use std::time::Duration;

const LIMIT: Duration = Duration::from_secs(3);

struct Model {
    admits_desk_language: bool,
    proposals: Mutex<mpsc::Receiver<String>>,
    requested: Sender<String>,
    desk_state:Sender<Option<String>>,
    messages: Sender<Vec<Message>>,
}

impl Backend for Model {
    fn accepts_desk_language(&self) -> bool { self.admits_desk_language }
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

    fn invite(&self,text:&str,cancel:&AtomicBool)->Option<String>{self.invite_with_desk_state(text,None,cancel)}
    fn invite_with_desk_state(&self,text:&str,state:Option<&str>,_:&AtomicBool)->Option<String>{
        self.desk_state.send(state.map(str::to_owned)).unwrap();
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
    desk_state:mpsc::Receiver<Option<String>>,
    messages: mpsc::Receiver<Vec<Message>>,
    updates: mpsc::Receiver<(usize, LifeSnapshot)>,
}

impl Harness {
    fn new(store: ChatStore) -> Self { Self::admitting_desk(store, true) }

    fn admitting_desk(store: ChatStore, admits_desk_language: bool) -> Self {
        let (tx, requested) = mpsc::channel();
        let (outbound, messages) = mpsc::channel();
        let (proposals, rx) = mpsc::channel();
        let (notify, updates) = mpsc::channel();
        let (state_tx,desk_state)=mpsc::channel();
        let model = Model {
            admits_desk_language,
            proposals: Mutex::new(rx),
            requested: tx,
            desk_state:state_tx,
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
            desk_state,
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

#[test]
fn desk_menu_and_completed_chat_share_one_ephemeral_offer(){
    use crate::desk_lease::{Action,DrawState,Outcome,Phase,Registration};
    let dir=std::env::temp_dir().join(format!("aqua-desk-domain-{}-{}",std::process::id(),now_unix_secs()));
    let h=Harness::new(ChatStore::at_root(dir.clone()));
    h.chat.enable_desktop_actions(1).unwrap();
    let r=Registration{epoch:1,model_epoch:1,profile:Some(crate::desk_lease::DeskProfile::QRepairedDualArm),visible:true,grounded_idle:true,conflict:false,enabled:true};
    h.chat.desktop_desk_register(1,r).unwrap();
    assert_eq!(h.chat.desktop_desk_request(1,Action::Invite).unwrap(),Outcome::Pending);
    let t=h.chat.desktop_desk_view(1).unwrap().unwrap();
    assert_eq!(t.phase,Phase::Offered);
    assert!(h.chat.desktop_desk_claim(1,t.id).unwrap());
    assert!(h.chat.desktop_desk_receipt(1,t.id,1,DrawState::Started).unwrap());
    assert!(h.chat.desktop_desk_receipt(1,t.id,2,DrawState::SampledHeld).unwrap());
    let _=h.send("收起小桌吧");
    assert_eq!(h.desk_state.recv_timeout(LIMIT).unwrap().as_deref(),Some("active"));
    h.proposals.send("desk_stop".into()).unwrap();
    h.updates.recv_timeout(LIMIT).unwrap();
    assert_eq!(h.chat.desktop_desk_view(1).unwrap().unwrap().phase,Phase::Retreating);
    assert!(h.chat.desktop_desk_receipt(1,t.id,3,DrawState::Retired).unwrap());
    let _=h.send("去小桌边歇会儿吧");
    assert_eq!(h.desk_state.recv_timeout(LIMIT).unwrap().as_deref(),Some("ready"));
    h.proposals.send("desk_start".into()).unwrap();h.updates.recv_timeout(LIMIT).unwrap();
    let t2=h.chat.desktop_desk_view(1).unwrap().unwrap();
    assert!(t2.id>t.id);assert_eq!(t2.phase,Phase::Offered);
    h.chat.set_form(1,"mature");assert!(h.chat.desktop_desk_view(1).unwrap().is_none());
    let _=std::fs::remove_dir_all(dir);
}

#[test]
fn unqualified_classifier_cannot_start_or_withdraw_an_available_manual_desk() {
    use crate::desk_lease::{Action, DrawState, Outcome, Phase, Registration};
    let h = Harness::admitting_desk(ChatStore::in_memory(), false);
    h.chat.enable_desktop_actions(1).unwrap();
    let reg = Registration { epoch: 1, model_epoch: 1, profile: Some(crate::desk_lease::DeskProfile::QRepairedDualArm), visible: true, grounded_idle: true, conflict: false, enabled: true };
    h.chat.desktop_desk_register(1, reg).unwrap();
    let prompt = h.send("我去小桌旁歇会儿。");
    assert!(!prompt.iter().any(|m| m.text.contains("可邀请：小桌")));
    assert_eq!(h.desk_state.recv_timeout(LIMIT).unwrap(), None);
    h.proposals.send("desk_start".into()).unwrap();
    assert!(h.updates.recv_timeout(Duration::from_millis(150)).is_err());
    assert!(h.chat.desktop_desk_view(1).unwrap().is_none());

    assert_eq!(h.chat.desktop_desk_request(1, Action::Invite).unwrap(), Outcome::Pending);
    let manual = h.chat.desktop_desk_view(1).unwrap().unwrap();
    assert!(h.chat.desktop_desk_claim(1, manual.id).unwrap());
    assert!(h.chat.desktop_desk_receipt(1, manual.id, 1, DrawState::Started).unwrap());
    assert!(h.chat.desktop_desk_receipt(1, manual.id, 2, DrawState::SampledHeld).unwrap());
    let prompt = h.send("我在说小桌。");
    assert!(prompt.iter().any(|m| m.text.contains("已显示袖面采样轻搭")));
    assert!(!prompt.iter().any(|m| m.text.contains("可邀请：小桌")));
    assert_eq!(h.desk_state.recv_timeout(LIMIT).unwrap(), None);
    h.proposals.send("desk_stop".into()).unwrap();
    assert!(h.updates.recv_timeout(Duration::from_millis(150)).is_err());
    let kept = h.chat.desktop_desk_view(1).unwrap().unwrap();
    assert_eq!((kept.id, kept.phase), (manual.id, Phase::Held));
}

#[test]
fn desk_language_snapshot_rejects_slow_revoked_or_newer_ticket(){
 use crate::desk_lease::{Action,Outcome,Phase,Registration,DrawState};
 let dir=std::env::temp_dir().join(format!("aqua-desk-race-{}-{}",std::process::id(),now_unix_secs()));
 let h=Harness::new(ChatStore::at_root(dir.clone()));h.chat.enable_desktop_actions(1).unwrap();
 let r=Registration{epoch:1,model_epoch:1,profile:Some(crate::desk_lease::DeskProfile::QRepairedDualArm),visible:true,grounded_idle:true,conflict:false,enabled:true};
 h.chat.desktop_desk_register(1,r).unwrap();
 let _=h.send("去靠小桌吧");assert_eq!(h.desk_state.recv_timeout(LIMIT).unwrap().as_deref(),Some("ready"));
 // Loss and restoration in the same host generation is still a new capability registration.
 h.chat.desktop_desk_register(1,Registration{visible:false,..r}).unwrap();h.chat.desktop_desk_register(1,r).unwrap();
 h.proposals.send("desk_start".into()).unwrap();assert!(h.updates.recv_timeout(Duration::from_millis(150)).is_err());
 assert!(h.chat.desktop_desk_view(1).unwrap().is_none());
 let _=h.send("去靠小桌吧");assert_eq!(h.desk_state.recv_timeout(LIMIT).unwrap().as_deref(),Some("ready"));
 std::thread::sleep(Duration::from_millis(2600));
 h.chat.desktop_desk_register(1,r).unwrap();
 h.proposals.send("desk_start".into()).unwrap();assert!(h.updates.recv_timeout(Duration::from_millis(150)).is_err());
 assert!(h.chat.desktop_desk_view(1).unwrap().is_none());
 assert_eq!(h.chat.desktop_desk_request(1,Action::Invite).unwrap(),Outcome::Pending);
 let t=h.chat.desktop_desk_view(1).unwrap().unwrap();assert!(h.chat.desktop_desk_claim(1,t.id).unwrap());
 let _=h.send("收起小桌");assert_eq!(h.desk_state.recv_timeout(LIMIT).unwrap().as_deref(),Some("active"));
 assert_eq!(h.chat.desktop_desk_request(1,Action::Stop).unwrap(),Outcome::StopRequested);
 assert!(h.chat.desktop_desk_receipt(1,t.id,1,DrawState::Retired).unwrap());
 assert_eq!(h.chat.desktop_desk_request(1,Action::Invite).unwrap(),Outcome::Pending);
 let n=h.chat.desktop_desk_view(1).unwrap().unwrap();assert!(n.id>t.id);
 h.proposals.send("desk_stop".into()).unwrap();assert!(h.updates.recv_timeout(Duration::from_millis(150)).is_err());
 assert_eq!(h.chat.desktop_desk_view(1).unwrap().unwrap().phase,Phase::Offered);
 h.chat.set_form(1,"mature");
 let _=h.send("桌边歇歇");assert_eq!(h.desk_state.recv_timeout(LIMIT).unwrap(),None);
 h.proposals.send("desk_start".into()).unwrap();assert!(h.updates.recv_timeout(Duration::from_millis(150)).is_err());
 assert!(h.chat.desktop_desk_view(1).unwrap().is_none());
 let _=std::fs::remove_dir_all(dir);
}
