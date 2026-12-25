use super::*;
use crate::autonomy::{Attention, DecisionSource};
use crate::care_perception::AppCategory;

#[test]
fn private_tail_dwell_resets_on_motion_gap_new_activity_or_lost_consent() {
    let mut s=AutonomySession::new();
    let start=Instant::now();
    let pt=[0.4,0.8];
    for sec in 0..=24 { assert_eq!(s.observe_tail(start+Duration::from_secs(sec),3,pt,true),sec); }
    assert_eq!(s.observe_tail(start+Duration::from_secs(25),3,[0.45,0.8],true),0);
    assert_eq!(s.observe_tail(start+Duration::from_secs(29),3,[0.45,0.8],true),0);
    assert_eq!(s.observe_tail(start+Duration::from_secs(30),4,[0.45,0.8],true),0);
    assert_eq!(s.observe_tail(start+Duration::from_secs(31),4,[0.45,0.8],false),0);
    assert_eq!(s.observe_tail(start+Duration::from_secs(32),4,[0.45,0.8],true),0);
}

fn context() -> AutonomyContext {
    AutonomyContext {
        point: [0.4, 1.0], visible: true, allow_motion: true, attention: Attention::Free,
        fullscreen: false, category: None, pointer: None,
    }
}

struct Model {
    replies: Mutex<VecDeque<&'static str>>,
    requests: Mutex<Vec<String>>,
}
impl Backend for Model {
    fn probe(&self, _: &AtomicBool) -> Result<ProbeMeta, Failure> { Ok(ProbeMeta::default()) }
    fn compact(&self, _: &str, _: &[CompactTurn], _: &AtomicBool) -> Result<String, Failure> { unreachable!() }
    fn run(&self, req: &ChatRequest, _: &AtomicBool, emit: &mut dyn FnMut(&str)) -> Result<ChatDoneMeta, Failure> {
        self.requests.lock().unwrap().push(req.messages[0].text.clone());
        emit(self.replies.lock().unwrap().pop_front().unwrap());
        Ok(ChatDoneMeta::default())
    }
}

#[test]
fn foreground_voice_context_drops_private_play_even_between_two_desktop_polls() {
    use crate::life::toys::BubbleOpportunity;
    let chat = Chat::new(None, ChatStore::in_memory(), true, Arc::new(|_, _| {}));
    chat.enable_desktop_actions(1).unwrap();
    chat.set_autonomy(1, "lively");
    let rev = chat.verify_autonomy_daytime(1).unwrap().revision;
    let arrived = Instant::now() - Duration::from_secs(4);
    let arm = |walking| {
        let mut s = chat.state.lock().unwrap();
        s.sessions[0].autonomy.bubble = if walking {
            BubbleOpportunity::Walking(rev)
        } else {
            BubbleOpportunity::Resting { revision: rev, arrived }
        };
    };
    let take = || chat.take_play_bubble_if(1, rev, context(), || true).unwrap();
    arm(false);
    assert!(take(), "matched uninterrupted visit must still have its one play opportunity");
    arm(false);
    assert!(chat.action(1, "send", "  ").is_err());
    assert!(chat.voice_context(99).is_none());
    assert!(chat.voice_context(2).is_some());
    assert!(take(), "rejected input or another pet cannot consume this private opportunity");
    for walking in [false, true] {
        arm(walking);
        assert!(chat.voice_context(1).is_some());
        if walking {
            let mut s=chat.state.lock().unwrap();
            s.sessions[0].autonomy.bubble.arrive(rev,rev,true,arrived);
        }
        assert!(!take(), "a completed foreground interruption must not replay the pending gesture");
        assert_eq!(chat.state.lock().unwrap().sessions[0].turns.len(), 0);
    }
    arm(false);
    chat.action(1, "send", "一会儿再玩").unwrap();
    assert!(!take(), "an accepted offline text turn still interrupts the same pet");
    arm(false);
    {
        let mut s=chat.state.lock().unwrap();
        s.health=Connection::Ready;
        s.voice_cap=true;
    }
    chat.open_voice().unwrap();
    chat.revoke_voice();
    assert!(!take(), "an opened and closed voice clip must not replay the old cue");
}

#[test]
fn explicit_air_ball_keeps_same_life_and_chat_and_is_revoked(){
    use crate::air_ball::AirBallRequest;
    let chat=Chat::new(None,ChatStore::in_memory(),true,Arc::new(|_,_|{}));
    chat.enable_desktop_actions(1).unwrap();
    let initial=chat.verify_autonomy_daytime(1).unwrap();
    assert_eq!(initial.posture,"idle");
    let turns=chat.state.lock().unwrap().sessions[0].turns.len();
    let g=context();let epoch=11;
    let b=chat.air_ball(1,g,epoch,AirBallRequest::Offer{life:initial.revision,center:[-0.25,0.32,0.12],radius:0.026}).unwrap().unwrap();
    assert_eq!(chat.autonomy_tick(1,g,false).unwrap().revision,initial.revision);
    assert_eq!(chat.air_ball(1,g,epoch,AirBallRequest::Inspect).unwrap(),Some(b));
    let n=chat.air_ball(1,g,epoch,AirBallRequest::Nudge{lease:b.lease,revision:b.revision}).unwrap().unwrap();
    assert!(n.spent&&n.revision==2);
    assert!(chat.air_ball(1,g,epoch,AirBallRequest::Nudge{lease:b.lease,revision:b.revision}).is_err());
    let state=chat.state.lock().unwrap();
    assert_eq!(state.sessions[0].turns.len(),turns);
    assert_eq!(state.sessions[0].world.life.revision(),initial.revision);
    assert!(state.sessions[0].world.life_snapshot().toys.is_none());
    drop(state);
    chat.cancel_air_ball(1);
    assert!(chat.air_ball(1,g,epoch,AirBallRequest::Inspect).unwrap().is_none());
}
#[test]
fn own_air_ball_needs_a_real_nonmanual_arrival_and_cannot_repeat(){
    use crate::air_ball::{AirBall,AirBallRequest,Witness};
    use crate::autonomy::{Decision,StrollGoal,PointerCue};
    fn contact(b:AirBall)->Witness{
        Witness{lease:b.lease,revision:b.revision,point:[b.center[0]+0.025,b.center[1],b.center[2]],
            previous:[b.center[0]+0.029,b.center[1],b.center[2]],mesh:66,primitive:16,triangle:4822,clearance:0.031}
    }
    let chat=Chat::new(None,ChatStore::in_memory(),true,Arc::new(|_,_|{}));
    chat.enable_desktop_actions(1).unwrap();chat.verify_autonomy_daytime(1).unwrap();
    chat.set_autonomy(1,"lively");
    let c=context();let epoch=10;let before=chat.state.lock().unwrap().sessions[0].turns.len();
    let initial=chat.state.lock().unwrap().sessions[0].world.life_snapshot();
    assert!(chat.take_own_air_ball_if(1,initial.revision,c,epoch,||true).unwrap().is_none());
    let b=chat.air_ball(1,c,epoch,AirBallRequest::Offer{life:initial.revision,center:[-0.25,0.32,0.12],radius:0.026}).unwrap().unwrap();
    std::thread::sleep(Duration::from_millis(125));
    assert!(chat.air_ball(1,c,epoch,AirBallRequest::Contact(contact(b))).unwrap().unwrap().spent);
    std::thread::sleep(Duration::from_millis(1150));
    assert!(chat.air_ball(1,c,epoch,AirBallRequest::Inspect).unwrap().is_none());
    assert!(chat.take_own_air_ball_if(1,initial.revision,AutonomyContext{pointer:Some(PointerCue::Passing),..c},epoch,||true).unwrap().is_none());
    assert!(chat.take_own_air_ball_if(1,initial.revision,c,epoch,||true).unwrap().is_none(),"idle cannot trigger");
    let target=[0.64,1.0];
    let move_rev={
        let mut state=chat.state.lock().unwrap();let s=&mut state.sessions[0];
        let clock=s.autonomy.clock(&s.world,false);
        let mut life=s.world.life.clone();
        life.apply_autonomy(Decision::Move(StrollGoal{point:target,prompt:"探索角落".into(),urgency:0.3,gaze:None,mood:None}),DecisionSource::Offline,c,clock).unwrap();
        s.commit_life(&chat.store,1,clock,life).unwrap();s.autonomy.context=Some(c);
        s.world.life.revision()
    };
    assert!(chat.motion_receipt(1,move_rev,c.point,MotionOutcome::Arrived).is_err());
    assert!(chat.take_own_air_ball_if(1,move_rev,c,epoch,||true).unwrap().is_none(),"request is not arrival");
    let reached=chat.motion_receipt(1,move_rev,target,MotionOutcome::Arrived).unwrap();
    let at=AutonomyContext{point:target,..c};let epoch=epoch+1;
    assert!(chat.take_own_air_ball_if(1,reached.revision,at,epoch,||true).unwrap().is_none());
    // Polling in the reserved, witnessed arrival must not launch inference or replace Life.
    assert_eq!(chat.autonomy_tick(1,at,true).unwrap().revision,reached.revision);
    std::thread::sleep(Duration::from_millis(1050));
    let ticket=chat.take_own_air_ball_if(1,reached.revision,at,epoch,||true).unwrap().unwrap();
    assert_eq!(ticket,b.lease);
    assert!(chat.take_own_air_ball_if(1,reached.revision,at,epoch,||true).unwrap().is_none());
    let req=||AirBallRequest::SelfOffer{life:reached.revision,ticket,center:[-0.25,0.32,0.12],radius:0.026};
    let ball=chat.air_ball(1,at,epoch,req()).unwrap().unwrap();
    assert!(ball.lease>ticket);
    std::thread::sleep(Duration::from_millis(125));
    assert!(chat.air_ball(1,at,epoch,AirBallRequest::Contact(contact(ball))).unwrap().unwrap().spent);
    assert!(chat.air_ball(1,at,epoch,req()).is_err());
    let state=chat.state.lock().unwrap();let s=&state.sessions[0];
    assert_eq!(s.turns.len(),before);assert_eq!(s.world.life.revision(),reached.revision);
    assert!(s.world.life_snapshot().toys.is_none());
}

#[test]
fn only_contiguous_authorized_own_window_nap_samples_count(){
    let mut session=AutonomySession::new();let t=Instant::now();
    for s in 0..=45{
        assert_eq!(session.observe_rest(t+Duration::from_secs(s),Some(7),true),s);
    }
    assert_eq!(session.observe_rest(t+Duration::from_secs(53),Some(7),true),0,"unobserved sample gap");
    assert_eq!(session.observe_rest(t+Duration::from_secs(54),Some(7),false),0,"grant withdrawn");
    assert_eq!(session.observe_rest(t+Duration::from_secs(55),Some(7),true),0,"no recovered credit");
    assert_eq!(session.observe_rest(t+Duration::from_secs(56),Some(8),true),0,"different sleep episode");
    assert_eq!(session.observe_rest(t+Duration::from_secs(57),None,true),0,"switching task clears samples");
}
#[test]
fn due_real_dispatch_can_self_start_without_an_omni_request_or_extra_chat_turns(){
    fn prepared(touch:bool)->(Chat,Arc<Model>){
        let backend=Arc::new(Model{replies:Mutex::new(VecDeque::from([r#"{"action":"keep"}"#])),requests:Mutex::new(Vec::new())});
        let chat=Chat::new(Some(backend.clone()),ChatStore::in_memory(),true,Arc::new(|_,_|{}));
        chat.enable_desktop_actions(1).unwrap();chat.verify_autonomy_daytime(1).unwrap();
        chat.set_autonomy(1,"lively");
        let wall=now_unix_secs();let now=Instant::now();
        {let mut state=chat.state.lock().unwrap();let s=&mut state.sessions[0];
         let clock=Clock { now:wall-245, ..s.autonomy.clock(&s.world,false) };
         let mut resting=Life::new(clock.now);
         resting.desktop_menu("nap",None,context(),clock).unwrap();
         let rest=resting.watched_nap().unwrap();
         s.commit_life(&chat.store,1,clock,resting).unwrap();
         for t in 0..=46 {
            s.autonomy.observe_rest(now-Duration::from_secs(46-t),Some(rest),true);
         }
        }
        if touch {chat.record_touch(1,"pet");}
        (chat,backend)
    }
    let c=context();let (chat,model)=prepared(false);
    let before=chat.state.lock().unwrap().sessions[0].turns.len();
    let l=chat.autonomy_in_view_if(1,c,true,Some(3.),||true).unwrap();
    assert_eq!(l.toys.as_ref().unwrap().initiator,crate::life::toys::PlayInitiator::Aqua);
    for _ in 0..5{assert_eq!(chat.autonomy_tick(1,c,true).unwrap().revision,l.revision);}
    assert_eq!(model.requests.lock().unwrap().len(),0);
    let overridden=chat.desktop_action(1,"sit",c).unwrap();
    assert_eq!(overridden.posture,"sit");assert!(overridden.toys.is_none());
    assert!(chat.motion_receipt(1,l.revision,l.motion.unwrap().point,MotionOutcome::Arrived).is_err());
    assert_eq!(chat.state.lock().unwrap().sessions[0].turns.len(),before);
    let (recent,other_model)=prepared(true);
    assert!(recent.autonomy_in_view_if(1,c,true,Some(3.),||true).unwrap().toys.is_none(),"accepted recent touch takes priority");
    assert_eq!(other_model.requests.lock().unwrap().len(),1,"normal decision remains available");
}

#[test]
fn desktop_menu_persists_actual_activity_without_fabricating_prop_or_arrival_receipts() {
    use crate::reading::{ReadingAction, ReadingPhase};
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../tmp")
        .join(format!("aqua-desktop-menu-{}-{}", std::process::id(), now_unix_secs()));
    let store = ChatStore::at_root(dir.clone());
    let chat = Chat::new(None, store.clone(), true, Arc::new(|_, _| {}));
    chat.enable_desktop_actions(1).unwrap();
    chat.verify_autonomy_daytime(1).unwrap();
    let observed = context();
    for form in ["q", "mature"] {
        chat.set_form(1, form);
        for action in ["eat", "sit", "nap", "idle"] {
            let life = chat.desktop_action(1, action, observed).unwrap();
            assert_eq!(life.posture, action);
            assert_eq!(life.display_posture, action);
            assert_eq!(life.location, "room");
            assert!(life.pending.is_none() && life.motion.is_none());
            assert_eq!(chat.action(1, "state", "").unwrap().world_state.life, life);
            assert_eq!(store.load_life(1).unwrap().life.snapshot(), life);
        }
    }
    let requested = chat.desktop_action(1, "read", observed).unwrap();
    assert_eq!(requested.posture, "sit");
    assert_eq!(requested.display_posture, "read");
    assert_eq!(requested.book, "unknown");
    assert_eq!(requested.reading.as_ref().unwrap().phase, ReadingPhase::AwaitingBook);
    assert!(chat.read_evidence(1).unwrap().is_empty());
    assert!(chat.reading_action(1, &ReadingAction::Progress { unit: 0, offset: 1 }, requested.revision).is_err());
    chat.reading_action(1, &ReadingAction::Interrupt, requested.revision).unwrap();
    let retried = chat.desktop_action(1, "read", observed).unwrap();
    assert_eq!(retried.display_posture, "read");
    assert_eq!(retried.reading.as_ref().unwrap().book.bookmark, requested.reading.unwrap().book.bookmark);

    let denied = AutonomyContext { allow_motion: false, ..observed };
    assert!(chat.desktop_action(1, "stroll", denied).is_err());
    let movement = chat.desktop_action(1, "stroll", observed).unwrap();
    assert_eq!(movement.motion_source, Some(DecisionSource::Manual));
    let goal = movement.motion.as_ref().unwrap().point;
    assert!(autonomy::distance(goal, observed.point) > autonomy::MOTION_ARRIVAL_TOLERANCE);
    assert_eq!(chat.autonomy_tick(1, observed, false).unwrap().motion, movement.motion);
    assert!(chat.motion_receipt(1, movement.revision, observed.point, MotionOutcome::Arrived).is_err());
    let completed = chat.motion_receipt(1, movement.revision, goal, MotionOutcome::Arrived).unwrap();
    assert!(completed.motion.is_none());
    assert_eq!(completed.recent_motion.last().unwrap().outcome, MotionOutcome::Arrived);
    let interrupted = chat.desktop_action(1, "stroll", observed).unwrap();
    let stopped = chat.desktop_action(1, "sit", observed).unwrap();
    assert_eq!(stopped.posture, "sit");
    assert_eq!(stopped.recent_motion.last().unwrap().outcome, MotionOutcome::Cancelled);
    assert!(chat.motion_receipt(1, interrupted.revision, interrupted.motion.unwrap().point, MotionOutcome::Arrived).is_err());
    let persisted = store.load_life(1).unwrap().life.snapshot();
    assert_eq!(persisted.revision, stopped.revision);
    assert_eq!(persisted.posture, stopped.posture);
    assert_eq!(persisted.reading, stopped.reading);
    assert_eq!(persisted.recent_motion.len(), stopped.recent_motion.len());
    for (saved, live) in persisted.recent_motion.iter().zip(&stopped.recent_motion) {
        assert_eq!(saved.outcome, live.outcome);
        assert!(autonomy::distance(saved.point, live.point) < 1e-10);
        assert!(autonomy::distance(saved.target, live.target) < 1e-10);
    }
    drop(chat);
    let restarted = Chat::new(None, store, true, Arc::new(|_, _| {}));
    restarted.enable_desktop_actions(1).unwrap();
    assert_eq!(restarted.action(1, "state", "").unwrap().world_state.life, persisted);
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn explicit_ground_stroll_retains_manual_permission_and_receipt_lifecycle() {
    let backend=Arc::new(Model{replies:Mutex::new(VecDeque::new()),requests:Mutex::new(Vec::new())});
    let chat=Chat::new(Some(backend.clone()),ChatStore::in_memory(),true,Arc::new(|_,_|{}));
    chat.enable_desktop_actions(1).unwrap();
    chat.verify_autonomy_daytime(1).unwrap();
    let turns=chat.state.lock().unwrap().sessions[0].turns.len();
    for (form,point) in [("q",[0.02,1.0]),("mature",[0.98,0.43])] {
        chat.set_form(1,form);
        let observed=AutonomyContext{point,..context()};
        let first=chat.desktop_action(1,"stroll",observed).unwrap();
        let goal=first.motion.as_ref().unwrap();
        assert_eq!(first.motion_source,Some(DecisionSource::Manual));
        assert_eq!(goal.point[1],point[1]);
        assert!((goal.point[0]-point[0]).abs()>=0.07);
        assert!(chat.motion_receipt(1,first.revision,point,MotionOutcome::Arrived).is_err());
        for denied in [AutonomyContext{allow_motion:false,..observed},
            AutonomyContext{visible:false,..observed},AutonomyContext{attention:Attention::Engaged,..observed}] {
            assert!(chat.desktop_action(1,"stroll",denied).is_err());
            let unchanged=chat.state.lock().unwrap().sessions[0].world.life_snapshot();
            assert_eq!(unchanged.revision,first.revision);
            assert_eq!(unchanged.motion,first.motion);
        }
        let second=chat.desktop_action(1,"stroll",observed).unwrap();
        let next=second.motion.as_ref().unwrap().point;
        assert_eq!(next[1],point[1]);
        assert!(autonomy::distance(goal.point,next)>0.035);
        assert_eq!(second.motion_source,Some(DecisionSource::Manual));
        assert!(chat.motion_receipt(1,first.revision,goal.point,MotionOutcome::Arrived).is_err());
        assert_eq!(chat.autonomy_tick(1,observed,true).unwrap().motion,second.motion);
        let locked=AutonomyContext{allow_motion:false,..observed};
        let stopped=chat.autonomy_tick(1,locked,true).unwrap();
        assert!(stopped.motion.is_none());
        let ended=stopped.recent_motion.last().unwrap();
        assert_eq!(ended.outcome,MotionOutcome::Cancelled);
        assert_eq!(ended.target,next);
        assert!(chat.motion_receipt(1,second.revision,next,MotionOutcome::Arrived).is_err());
    }
    assert!(backend.requests.lock().unwrap().is_empty());
    assert_eq!(chat.state.lock().unwrap().sessions[0].turns.len(),turns);
}

#[test]
fn isolated_native_walk_seed_is_selector_only_and_has_ordinary_receipts(){
    let chat=Chat::new(None,ChatStore::in_memory(),true,Arc::new(|_,_|{}));
    chat.enable_desktop_actions(1).unwrap();
    chat.set_autonomy(1,"quiet");
    let observation=AutonomyContext{point:[0.4,1.0],..context()};
    assert!(chat.verify_desktop_stroll_with_seed(1,observation,0).is_err());
    for form in ["chibi","mature"]{
        chat.verify_autonomy_daytime(1).unwrap();
        chat.set_form(1,form);
        chat.desktop_action(1,"idle",observation).unwrap();
        let denied=AutonomyContext{allow_motion:false,..observation};
        assert!(chat.verify_desktop_stroll_with_seed(1,denied,0).is_err());
        let before=chat.world_context(1).unwrap().0;
        assert!(before.life.motion.is_none()&&before.life.recent_motion.is_empty());
        let expected=autonomy::manual_stroll_goal(&before,observation,0).unwrap();
        let first=chat.verify_desktop_stroll_with_seed(1,observation,0).unwrap();
        assert_eq!(first.motion_source,Some(DecisionSource::Manual));
        assert_eq!(first.motion.as_ref(),Some(&expected));
        assert!((expected.point[0]-0.6).abs()<1e-12&&expected.point[1]==1.0);
        assert!(chat.motion_receipt(1,first.revision,observation.point,MotionOutcome::Arrived).is_err());
        let arrived=chat.motion_receipt(1,first.revision,expected.point,MotionOutcome::Arrived).unwrap();
        assert!(arrived.motion.is_none());assert_eq!(arrived.recent_motion.len(),1);
        assert_eq!(arrived.recent_motion[0].target,expected.point);
        assert_eq!(arrived.recent_motion[0].outcome,MotionOutcome::Arrived);
    }
}

#[test]
fn passing_visits_do_not_advance_the_normal_model_cycle() {
    use crate::autonomy::PointerCue::{Passing, Nearby, AtReach};
    fn prepared() -> (Chat, Arc<Model>) {
        let backend=Arc::new(Model{replies:Mutex::new(VecDeque::from([r#"{"action":"keep"}"#;8])),requests:Mutex::new(Vec::new())});
        let chat=Chat::new(Some(backend.clone()),ChatStore::in_memory(),true,Arc::new(|_,_|{}));
        chat.enable_desktop_actions(1).unwrap();chat.verify_autonomy_daytime(1).unwrap();chat.set_autonomy(1,"lively");
        { let mut s=chat.state.lock().unwrap(); let a=&mut s.sessions[0].autonomy;
          a.context=Some(context());a.use_model=true;a.next_due=Instant::now()+Duration::from_secs(42); }
        (chat,backend)
    }
    let (quiet,q)=prepared();let (moving,m)=prepared();
    let l0=quiet.state.lock().unwrap().sessions[0].turns.len();
    // 50 visits in a 60-second sample trace. The isolated domain test
    // advances only the normal evaluation deadline once, at virtual 42s.
    for n in 0..50 {
        if n==35 {quiet.verify_autonomy_due(1).unwrap();moving.verify_autonomy_due(1).unwrap();}
        for cue in [None,Some(Passing),Some(Passing),None] {
            quiet.autonomy_tick(1,context(),true).unwrap();
            moving.autonomy_tick(1,AutonomyContext{pointer:cue,..context()},true).unwrap();
        }
    }
    let count=|b:&Arc<Model>|b.requests.lock().unwrap().len();
    eprintln!("quiet={}, passing={} (normal due once)",count(&q),count(&m));
    assert_eq!(count(&q),1);assert_eq!(count(&m),1,"transit must not preempt the normal deadline");
    assert_eq!(quiet.state.lock().unwrap().sessions[0].turns.len(),l0);
    assert_eq!(moving.state.lock().unwrap().sessions[0].turns.len(),l0);
    for landed in [Nearby,AtReach] {
        let (chat,model)=prepared();
        let c=|p|AutonomyContext{pointer:p,..context()};
        chat.autonomy_tick(1,c(Some(Passing)),true).unwrap();
        assert_eq!(count(&model),0);
        chat.autonomy_tick(1,c(Some(landed)),true).unwrap();
        assert_eq!(count(&model),1);
        for p in [Some(landed),Some(AtReach),Some(Nearby),None,Some(Passing),Some(landed)] {
            chat.autonomy_tick(1,c(p),true).unwrap();
        }
        assert_eq!(count(&model),1,"same visit or repeated visit in cooldown");
        assert!(model.requests.lock().unwrap()[0].contains(match landed {Nearby=>"在尾巴可绕到的近处停留",_=>"停在尾巴伸展范围边缘"}));
        assert_eq!(chat.state.lock().unwrap().sessions[0].turns.len(),0);
    }
    // An ordinary due tick that coincides with a passerby is not a
    // settled opportunity. The owner can still stop there afterwards.
    let (due,model)=prepared();
    due.verify_autonomy_due(1).unwrap();
    for cue in [Passing,Passing,Nearby,Nearby] {
        due.autonomy_tick(1,AutonomyContext{pointer:Some(cue),..context()},true).unwrap();
    }
    assert_eq!(count(&model),2,"the normal tick and one actual stop");
    let (chat,model)=prepared();
    chat.autonomy_tick(1,AutonomyContext{pointer:Some(Passing),..context()},true).unwrap();
    chat.autonomy_tick_if(1,AutonomyContext{pointer:Some(Nearby),..context()},true,||false).unwrap();
    assert_eq!(count(&model),0,"revoked before the settled target is admitted");
}

#[test]
fn newly_reachable_target_allows_one_review_without_forcing_a_response() {
    let backend = Arc::new(Model {
        replies: Mutex::new(VecDeque::from([r#"{"action":"keep"}"#, r#"{"action":"keep"}"#])),
        requests: Mutex::new(Vec::new()),
    });
    let chat = Chat::new(Some(backend.clone()), ChatStore::in_memory(), true, Arc::new(|_, _| {}));
    chat.verify_autonomy_daytime(1).unwrap();
    let observed = AutonomyContext { pointer: Some(autonomy::PointerCue::Nearby), ..context() };
    for observation in [context(), observed, observed, context(), observed] {
        let life = chat.autonomy_tick(1, observation, true).unwrap();
        assert!(life.motion.is_none() && life.tail.is_none());
    }
    let requests = backend.requests.lock().unwrap();
    assert_eq!(requests.len(), 2);
    assert!(requests[0].contains("未观察到可及目标"));
    assert!(requests[1].contains("在尾巴可绕到的近处停留"));
}

#[test]
fn independent_tail_decision_survives_a_poll_but_not_host_revocation() {
    let backend = Arc::new(Model {
        replies: Mutex::new(VecDeque::from([
            r#"{"action":"tail","tail":{"lift":0.75,"extension":0.5,"curl":1,"pointer":true,"seconds":6}}"#,
        ])),
        requests: Mutex::new(Vec::new()),
    });
    let chat = Chat::new(Some(backend.clone()), ChatStore::in_memory(), true, Arc::new(|_, _| {}));
    let initial = chat.verify_autonomy_daytime(1).unwrap();
    let observed = AutonomyContext { pointer: Some(autonomy::PointerCue::Nearby), ..context() };
    let selected = chat.autonomy_tick(1, observed, true).unwrap();
    assert_eq!(selected.posture, initial.posture);
    assert!(selected.motion.is_none() && selected.tail.unwrap().pointer);
    assert_eq!(chat.autonomy_tick(1, observed, true).unwrap().tail, selected.tail);
    assert_eq!(backend.requests.lock().unwrap().len(), 1);
    assert!(chat.cancel_autonomy(1).unwrap().tail.is_none());
}

#[test]
fn idle_model_initiates_holds_retargets_and_stops_without_fake_arrival() {
    let backend = Arc::new(Model {
        replies: Mutex::new(VecDeque::from([
            r#"{"action":"move","point":[70,45],"prompt":"前次模型自由文本","urgency":0.4,"gaze":[80,30],"mood":"curious"}"#,
            r#"{"action":"keep"}"#,
            r#"{"action":"move","point":[25,80],"prompt":"掉头","urgency":0.7}"#,
            r#"{"action":"stop"}"#,
            r#"{"action":"move","point":[80,40],"prompt":"再看看","urgency":0.4}"#,
            r#"{"action":"keep"}"#,
        ])),
        requests: Mutex::new(Vec::new()),
    });
    let chat = Chat::new(Some(backend.clone()), ChatStore::in_memory(), true, Arc::new(|_, _| {}));
    let initial = chat.verify_autonomy_daytime(1).unwrap();
    assert_eq!(initial.posture, "idle");
    let mut observation = context();
    let first = chat.autonomy_tick(1, observation, true).unwrap();
    assert_eq!(first.motion_source, Some(DecisionSource::Jetson));
    assert_eq!(first.motion.as_ref().unwrap().point, [0.7, 0.45]);
    assert!(chat.stride_allowed(1, first.revision));
    assert!(first.recent_motion.is_empty());
    assert!(chat.renderer_action(1, "complete", "stroll", first.revision, false).is_err());
    assert!(chat.motion_receipt(1, first.revision, observation.point, MotionOutcome::Arrived).is_err());
    // An unchanged observation during the motion decision interval
    // must not generate a separate request.
    assert_eq!(chat.autonomy_tick(1, observation, true).unwrap().revision, first.revision);
    assert_eq!(backend.requests.lock().unwrap().len(), 1);
    observation.category = Some(AppCategory::Browser);
    let held = chat.autonomy_tick(1, observation, true).unwrap();
    assert_eq!(held.revision, first.revision);
    observation.category = Some(AppCategory::Document);
    observation.point = [0.6, 0.65];
    let redirected = chat.autonomy_tick(1, observation, true).unwrap();
    assert_eq!(redirected.motion.as_ref().unwrap().point, [0.25, 0.8]);
    assert!(redirected.revision > first.revision);
    assert!(!chat.stride_allowed(1, first.revision));
    assert!(chat.motion_receipt(1, first.revision, [0.7, 0.45], MotionOutcome::Arrived).is_err());
    assert_eq!(redirected.recent_motion[0].outcome, MotionOutcome::Cancelled);
    observation.fullscreen = true;
    let stopped = chat.autonomy_tick(1, observation, true).unwrap();
    assert!(stopped.motion.is_none());
    assert_eq!(stopped.recent_motion.len(), 2);
    assert!(stopped.recent_motion.iter().all(|record| record.outcome == MotionOutcome::Cancelled));
    {
        let mut state = chat.state.lock().unwrap();
        state.sessions[0].autonomy.next_due = Instant::now();
    }
    let next = chat.autonomy_tick(1, observation, true).unwrap();
    let arrived = chat.motion_receipt(1, next.revision, [0.8, 0.4], MotionOutcome::Arrived).unwrap();
    assert_eq!(arrived.recent_motion.last().unwrap().outcome, MotionOutcome::Arrived);
    assert_eq!(arrived.recent_motion.last().unwrap().point, [0.8, 0.4]);
    {
        let mut state = chat.state.lock().unwrap();
        state.sessions[0].autonomy.next_due = Instant::now();
    }
    observation.point = [0.8, 0.4];
    chat.autonomy_tick(1, observation, true).unwrap();
    let requests = backend.requests.lock().unwrap();
    assert!(requests[0].contains("当前位置") && requests[0].contains("idle"));
    assert!(requests[1].contains("当前运动目标") && requests[1].contains("[70,45]"));
    assert!(!requests[1].contains("前次模型自由文本"));
    assert!(requests[2].contains("document") && requests[2].contains("60"));
    assert!(requests[4].contains("cancelled"));
    assert!(requests[5].contains(r#""最近记录中已有完成探索":true"#));
    assert!(requests[5].contains(r#""距最近完成探索秒数":"#));
}

#[test]
fn measured_residence_survives_idle_and_sit_and_resets_on_displacement() {
    let mut session = AutonomySession::new();
    let mut world = WorldState::new("q", true);
    let mut observation = context();
    let start = Instant::now();
    let clock = world.clock(false);
    assert_eq!(session.observe_residence(start, observation, world.life.autonomy_stationary()), 0);
    world.life.act("menu", "sit", 0, clock).unwrap();
    assert!(world.life.autonomy_eligible(world.clock(false)));
    assert_eq!(session.observe_residence(start + Duration::from_secs(30), observation, world.life.autonomy_stationary()), 30);
    world.life.act("menu", "idle", 0, clock).unwrap();
    assert_eq!(session.observe_residence(start + Duration::from_secs(60), observation, world.life.autonomy_stationary()), 60);
    observation.point = [0.65, 0.8];
    assert_eq!(session.observe_residence(start + Duration::from_secs(65), observation, true), 0);
    assert_eq!(session.observe_residence(start + Duration::from_secs(75), observation, true), 10);
    observation.visible = false;
    assert_eq!(session.observe_residence(start + Duration::from_secs(80), observation, true), 0);
    observation.visible = true;
    assert_eq!(session.observe_residence(start + Duration::from_secs(100), observation, true), 0);
    assert_eq!(session.observe_residence(start + Duration::from_secs(110), observation, false), 0);
    assert_eq!(session.observe_residence(start + Duration::from_secs(130), observation, true), 0);
}

#[test]
fn revoked_host_generation_cannot_start_or_install_a_decision() {
    struct Revoked {
        permitted: Arc<AtomicBool>,
        calls: std::sync::atomic::AtomicUsize,
    }
    impl Backend for Revoked {
        fn probe(&self, _: &AtomicBool) -> Result<ProbeMeta, Failure> { Ok(ProbeMeta::default()) }
        fn compact(&self, _: &str, _: &[CompactTurn], _: &AtomicBool) -> Result<String, Failure> { unreachable!() }
        fn run(&self, _: &ChatRequest, _: &AtomicBool, emit: &mut dyn FnMut(&str)) -> Result<ChatDoneMeta, Failure> {
            self.calls.fetch_add(1, Ordering::Relaxed);
            self.permitted.store(false, Ordering::Release);
            emit(r#"{"action":"move","point":[90,40],"prompt":"已失效"}"#);
            Ok(ChatDoneMeta::default())
        }
    }
    let permitted = Arc::new(AtomicBool::new(false));
    let backend = Arc::new(Revoked {
        permitted: permitted.clone(), calls: std::sync::atomic::AtomicUsize::new(0),
    });
    let chat = Chat::new(Some(backend.clone()), ChatStore::in_memory(), true, Arc::new(|_, _| {}));
    let initial = chat.verify_autonomy_daytime(1).unwrap();
    let denied = chat.autonomy_tick_if(1, context(), true, || permitted.load(Ordering::Acquire)).unwrap();
    assert_eq!(denied, initial);
    assert_eq!(backend.calls.load(Ordering::Relaxed), 0);
    permitted.store(true, Ordering::Release);
    let superseded = chat.autonomy_tick_if(1, context(), true, || permitted.load(Ordering::Acquire)).unwrap();
    assert_eq!(backend.calls.load(Ordering::Relaxed), 1);
    assert!(superseded.motion.is_none() && superseded.last_decision.is_none());
}

struct HeldChat {
    seen: Sender<ChatRequest>,
    release: Mutex<mpsc::Receiver<()>>,
}
impl Backend for HeldChat {
    fn probe(&self, _: &AtomicBool) -> Result<ProbeMeta, Failure> { Ok(ProbeMeta { ctx_size: Some(8192), persona_tokens: Some(120), ..Default::default() }) }
    fn compact(&self, _: &str, _: &[CompactTurn], _: &AtomicBool) -> Result<String, Failure> { unreachable!() }
    fn run(&self, request: &ChatRequest, _: &AtomicBool, emit: &mut dyn FnMut(&str)) -> Result<ChatDoneMeta, Failure> {
        self.seen.send(request.clone()).unwrap();
        self.release.lock().unwrap().recv_timeout(Duration::from_secs(5)).map_err(|_| Failure::Reply("测试已结束"))?;
        emit("在呢。");
        Ok(ChatDoneMeta::default())
    }
    fn decide_motion(&self, _: &ChatRequest, _: &str, _: &serde_json::Value, _: &AtomicBool, emit: &mut dyn FnMut(&str)) -> Result<ChatDoneMeta, Failure> {
        emit(r#"{"action":"move","point":[70,45],"prompt":"看看窗沿"}"#);
        Ok(ChatDoneMeta::default())
    }
}

fn held_chat() -> (Chat, mpsc::Receiver<ChatRequest>, Sender<()>) {
    let (seen, requests) = mpsc::channel();
    let (release, wait) = mpsc::channel();
    let chat = Chat::new(Some(Arc::new(HeldChat { seen, release: Mutex::new(wait) })),
        ChatStore::in_memory(), true, Arc::new(|_, _| {}));
    chat.enable_desktop_actions(1).unwrap();
    chat.verify_autonomy_daytime(1).unwrap();
    (chat, requests, release)
}

#[test]
fn conversation_keeps_the_committed_goal_until_the_host_revokes_motion() {
    let (chat, requests, release) = held_chat();
    let observed = context();
    let walking = chat.autonomy_tick(1, observed, true).unwrap();
    assert_eq!(walking.motion_source, Some(DecisionSource::Jetson));
    let goal = walking.motion.as_ref().unwrap().point;
    assert!(chat.voice_context(1).unwrap().contains("散步"));
    assert!(chat.stride_allowed(1, walking.revision));
    chat.action(1, "send", "嗨，我回来了").unwrap();
    let request = requests.recv_timeout(Duration::from_secs(3)).unwrap();
    assert!(request.messages.last().unwrap().text.contains("散步"));
    // The real desktop polls while the foreground model is still answering.
    let in_flight = chat.autonomy_tick(1, observed, true).unwrap();
    assert_eq!(in_flight.motion, walking.motion);
    assert_eq!(in_flight.revision, walking.revision);
    assert!(in_flight.recent_motion.is_empty());
    assert!(chat.stride_allowed(1, walking.revision));
    let denied = chat.autonomy_tick(1, AutonomyContext { allow_motion: false, ..observed }, true).unwrap();
    assert!(denied.motion.is_none());
    assert_eq!(denied.recent_motion.last().unwrap().outcome, MotionOutcome::Cancelled);
    assert!(chat.motion_receipt(1, walking.revision, goal, MotionOutcome::Arrived).is_err());
    release.send(()).unwrap();
}

#[test]
fn conversation_while_reading_keeps_the_page_and_only_renderer_receipts_advance_it() {
    use crate::reading::{ReadingAction, ReadingPhase};
    let (chat, requests, release) = held_chat();
    let observed = context();
    chat.desktop_poll(1, true, true).unwrap();
    let selected = chat.desktop_action(1, "read", observed).unwrap();
    let hand = chat.reading_action(1, &ReadingAction::TakeBook, selected.revision).unwrap();
    let seated = chat.reading_action(1, &ReadingAction::Seat, hand.revision).unwrap();
    let mark = chat.reading_action(1, &ReadingAction::Progress { unit: 0, offset: 2 }, seated.revision).unwrap();
    assert!(chat.voice_context(1).unwrap().contains("正在读书"));
    chat.action(1, "send", "你接着看，我就路过").unwrap();
    let request = requests.recv_timeout(Duration::from_secs(3)).unwrap();
    assert!(request.messages.last().unwrap().text.contains("正在读书"));
    let polled = chat.autonomy_tick(1, observed, true).unwrap();
    assert_eq!(polled.posture, "read");
    assert_eq!(polled.book, "hand");
    assert_eq!(polled.reading, mark.reading);
    assert_eq!(polled.revision, mark.revision);
    assert!(chat.read_evidence(1).unwrap().is_empty());
    let seen = chat.reading_action(1, &ReadingAction::Progress { unit: 0, offset: 3 }, mark.revision).unwrap();
    assert_eq!(seen.reading.as_ref().unwrap().book.bookmark.offset, 3);
    assert!(chat.read_evidence(1).unwrap().is_empty());
    let paused = chat.reading_action(1, &ReadingAction::Interrupt, seen.revision).unwrap();
    assert_eq!(paused.reading.as_ref().unwrap().phase, ReadingPhase::Paused);
    assert!(chat.reading_action(1, &ReadingAction::Progress { unit: 0, offset: 4 }, seen.revision).is_err());
    let stopped = chat.reading_action(1, &ReadingAction::Stop, paused.revision).unwrap();
    assert_eq!(stopped.reading.as_ref().unwrap().phase, ReadingPhase::Shelved);
    assert_eq!(stopped.reading.unwrap().book.bookmark.offset, 3);
    release.send(()).unwrap();
}

#[test]
fn foreground_cancels_pending_decision_without_waiting_for_its_response() {
    struct Delayed {
        started: Sender<()>,
        release: Mutex<mpsc::Receiver<()>>,
    }
    impl Backend for Delayed {
        fn probe(&self, _: &AtomicBool) -> Result<ProbeMeta, Failure> { Ok(ProbeMeta::default()) }
        fn compact(&self, _: &str, _: &[CompactTurn], _: &AtomicBool) -> Result<String, Failure> { unreachable!() }
        fn run(&self, req: &ChatRequest, cancel: &AtomicBool, emit: &mut dyn FnMut(&str)) -> Result<ChatDoneMeta, Failure> {
            if req.messages[0].text.contains("这是你的当前桌面生活状态") {
                self.started.send(()).unwrap();
                self.release.lock().unwrap().recv_timeout(Duration::from_secs(3)).unwrap();
                assert!(cancel.load(Ordering::Acquire));
                emit(r#"{"action":"move","point":[95,20],"prompt":"迟到的运动"}"#);
            } else {
                emit("在的");
            }
            Ok(ChatDoneMeta::default())
        }
    }
    let (started_tx, started_rx) = mpsc::channel();
    let (release_tx, release_rx) = mpsc::channel();
    let chat = Arc::new(Chat::new(Some(Arc::new(Delayed { started: started_tx, release: Mutex::new(release_rx) })), ChatStore::in_memory(), true, Arc::new(|_, _| {})));
    chat.verify_autonomy_daytime(1).unwrap();
    let worker = chat.clone();
    let task = thread::spawn(move || worker.autonomy_tick(1, context(), true).unwrap());
    started_rx.recv_timeout(Duration::from_secs(3)).unwrap();
    chat.action(1, "send", "你好").unwrap();
    release_tx.send(()).unwrap();
    assert!(task.join().unwrap().motion.is_none());
    assert!(chat.cancel_autonomy(1).unwrap().motion.is_none());
}


#[test]
fn desktop_touch_wakes_confirmed_nap_but_not_rejected_or_awake_touch() {
    for form in ["q","mature"] {
        let chat=Chat::new(None,ChatStore::in_memory(),true,Arc::new(|_,_|{}));
        chat.enable_desktop_actions(1).unwrap();
        chat.set_form(1,form);
        let before_sleep=chat.world_context(1).unwrap().0.life.revision;
        let sleeping=chat.desktop_action(1,"nap",context()).unwrap();
        assert_eq!(sleeping.posture,"nap");
        assert!(sleeping.revision>before_sleep);
        let stale=chat.record_desktop_touch(1,"pet",Some(before_sleep)).unwrap();
        assert!(!stale.0 && !stale.2);
        assert_eq!(chat.world_context(1).unwrap().0.life.posture,"nap");
        let woke=chat.record_desktop_touch(1,"pet",Some(sleeping.revision)).unwrap();
        assert!(woke.0 && woke.2);
        let awake=chat.world_context(1).unwrap().0.life;
        assert_eq!(awake.posture,"idle");
        assert!(awake.revision>sleeping.revision);
        let sitting=chat.desktop_action(1,"sit",context()).unwrap();
        let touched=chat.record_desktop_touch(1,"poke",Some(sitting.revision)).unwrap();
        assert!(touched.0 && !touched.2);
        assert_eq!(chat.world_context(1).unwrap().0.life.posture,"sit");
    }
}

#[test]
fn ordinary_desktop_read_standing_receipt_preserves_bookmark_without_progress() {
    use crate::reading::{ReadingAction, ReadingPhase, ReadingSupport};
    let chat = Chat::new(None, ChatStore::in_memory(), true, Arc::new(|_, _| {}));
    chat.enable_desktop_actions(1).unwrap();
    chat.verify_autonomy_daytime(1).unwrap();
    chat.desktop_poll(1, true, true).unwrap();
    let requested = chat.desktop_action(1, "read", context()).unwrap();
    assert_eq!(requested.posture, "sit");
    assert_eq!(requested.display_posture, "read");
    let before = requested.reading.as_ref().unwrap().book.bookmark;
    let begin = ReadingAction::BeginReading { support: ReadingSupport::Standing };
    assert!(chat.reading_action(1, &begin, requested.revision).is_err());
    let hand = chat.reading_action(1, &ReadingAction::TakeBook, requested.revision).unwrap();
    assert_eq!(hand.reading.as_ref().unwrap().phase, ReadingPhase::AwaitingSeat);
    assert!(chat.voice_context(1).unwrap().contains("已取书，等待稳定阅读"));
    assert!(chat.reading_action(1, &begin, requested.revision).is_err());
    let read = chat.reading_action(1, &begin, hand.revision).unwrap();
    assert_eq!(read.posture, "read");
    assert_eq!(read.location, "room");
    assert_eq!(read.book, "hand");
    assert!(chat.voice_context(1).unwrap().contains("在桌面站稳捧书阅读"));
    assert!(!chat.voice_context(1).unwrap().contains("沙发"));
    assert_eq!(read.reading.as_ref().unwrap().phase, ReadingPhase::Reading);
    assert_eq!(read.reading.as_ref().unwrap().book.bookmark, before);
    assert!(chat.read_evidence(1).unwrap().is_empty());
    let paused = chat.desktop_poll(1, false, false).unwrap();
    assert!(chat.reading_action(1, &begin, paused.revision).is_err());
    assert_eq!(paused.reading.unwrap().book.bookmark, before);
}

#[test]
fn desktop_standing_reading_persists_rollback_safe_bookmark_and_requires_new_take_after_restart() {
    use crate::reading::{ReadingAction, ReadingPhase, ReadingSupport};
    let dir = std::env::temp_dir().join(format!("aqua-standing-reading-{}-{}", std::process::id(),
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()));
    let store = ChatStore::at_root(dir.clone());
    let open = || Chat::new(None, store.clone(), true, Arc::new(|_, _| {}));
    let chat = open();
    chat.enable_desktop_actions(1).unwrap();
    chat.verify_autonomy_daytime(1).unwrap();
    chat.desktop_poll(1, true, true).unwrap();
    let request = chat.desktop_action(1, "read", context()).unwrap();
    let hand = chat.reading_action(1, &ReadingAction::TakeBook, request.revision).unwrap();
    let begin = ReadingAction::BeginReading { support: ReadingSupport::Standing };
    let read = chat.reading_action(1, &begin, hand.revision).unwrap();
    let finished = chat.reading_action(1, &ReadingAction::Progress { unit: 0, offset: 3 }, read.revision).unwrap();
    let mark = finished.reading.as_ref().unwrap().book.bookmark;
    assert_eq!(mark.offset, 3);

    let saved = store.load_life(1).expect("actual standing book save");
    assert!(saved.life.valid());
    let stored = saved.life.snapshot();
    assert_eq!(stored.posture, "idle");
    assert_eq!(stored.book, "unknown");
    assert_eq!(stored.reading.as_ref().unwrap().phase, ReadingPhase::Paused);
    assert_eq!(stored.reading.as_ref().unwrap().book.bookmark, mark);
    assert!(stored.revision > finished.revision);
    let file = dir.join("pets/pet-1/life.json");
    let wire: serde_json::Value = serde_json::from_slice(&std::fs::read(&file).unwrap()).unwrap();
    assert_eq!(wire["life"]["activity"], "idle");
    assert_eq!(wire["life"]["reading"]["phase"], "paused");
    assert!(wire["life"]["reading"]["receipt_until"].is_null());
    assert!(wire["life"]["events"].as_array().unwrap().iter().any(|e| e["activity"] == "idle" && e["desktop_standing_read"] == true));

    let blocked = dir.join("pets/pet-1/life.json.tmp");
    std::fs::create_dir(&blocked).unwrap();
    assert!(chat.reading_action(1, &ReadingAction::Progress { unit: 0, offset: 4 }, finished.revision).is_err());
    let live = chat.action(1, "state", "").unwrap().world_state.life;
    assert_eq!(live.revision, finished.revision);
    assert_eq!(live.posture, "read");
    assert_eq!(live.reading.unwrap().book.bookmark, mark);
    std::fs::remove_dir(&blocked).unwrap();
    assert_eq!(store.load_life(1).unwrap().life.snapshot().reading.unwrap().book.bookmark, mark);

    // Optional, private synthetic cross-version fixture: copy this exact
    // actual saved record for an independently compiled previous reader.
    if let Some(root) = std::env::var_os("AQUA_READING_ROLLBACK_FIXTURE_DIR") {
        let path = std::path::Path::new(&root).join("pets/pet-1");
        std::fs::create_dir_all(&path).unwrap();
        std::fs::copy(&file, path.join("life.json")).unwrap();
    }
    drop(chat);
    let reopened = open();
    reopened.enable_desktop_actions(1).unwrap();
    let restored = reopened.desktop_poll(1, true, true).unwrap();
    assert_eq!(restored.reading.as_ref().unwrap().book.bookmark, mark);
    assert_ne!(restored.reading.as_ref().unwrap().phase, ReadingPhase::Reading);
    assert!(reopened.reading_action(1, &begin, restored.revision).is_err());
    let request = reopened.desktop_action(1, "read", context()).unwrap();
    assert_eq!(request.reading.as_ref().unwrap().phase, ReadingPhase::AwaitingBook);
    let hand = reopened.reading_action(1, &ReadingAction::TakeBook, request.revision).unwrap();
    let current = reopened.reading_action(1, &begin, hand.revision).unwrap();
    assert_eq!(current.reading.unwrap().book.bookmark, mark);
    std::fs::remove_dir_all(dir).unwrap();
}
