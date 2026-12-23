//! Coordinates decision lifetime with the same serialized Chat/Life owner.
use super::*;
use crate::autonomy::{self, AutonomyContext, DecisionSource, MotionOutcome};
use std::time::Duration;
use crate::desk_lease::{self,DeskLease};

pub(super) struct AutonomySession {
    pub(super) desktop: bool,
    next_due: Instant,
    context: Option<AutonomyContext>,
    use_model: bool,
    sequence: u64,
    daytime_verify: bool,
    verify_random_epoch: Option<u64>,
    verify_idle_seconds: Option<u64>,
    residence: Option<(Instant, [f64; 2])>,
    pointer_review: Option<Instant>,
    bubble: crate::life::toys::BubbleOpportunity,
    air_ball: crate::air_ball::AirBallLease,
    desk: DeskLease,
    desk_registration: Option<(desk_lease::Registration,u64)>,
    desk_registration_serial:u64,
    desk_clock: Instant,
    // Only consecutive permitted samples of this own desktop nap count.
    watched_rest: Option<(u64, Instant, Instant)>,
    pub(super) watched_tail: Option<(u64, [f64;2], Instant, Instant)>,
}

impl AutonomySession {
    pub(super) fn new() -> Self {
        Self { desktop: false, next_due: Instant::now(), context: None, use_model: false, sequence: 0, daytime_verify: false, verify_random_epoch: None, verify_idle_seconds: None, residence: None, pointer_review: None, watched_rest: None, watched_tail: None, bubble: Default::default(), air_ball: Default::default(), desk: Default::default(), desk_registration: None, desk_registration_serial:0, desk_clock: Instant::now() }
    }

    fn clock(&self, world: &WorldState, busy: bool) -> Clock {
        let mut clock = world.clock(busy);
        if self.daytime_verify { clock.hour = 14; }
        clock
    }

    pub(super) fn dwell(&mut self) {
        self.next_due = Instant::now() + Duration::from_secs(10);
    }

    fn motion_dwell(&mut self, lively: bool, outcome: MotionOutcome) {
        let base = if lively { 34 } else { 75 };
        let pause = if outcome == MotionOutcome::Blocked { 10 } else { 0 };
        self.next_due = Instant::now() + Duration::from_secs(base + pause + self.sequence % 9);
    }

    fn observe_rest(&mut self, now:Instant, nap:Option<u64>, allowed:bool)->u64 {
        let Some(rev)=nap.filter(|_|allowed) else {self.watched_rest=None;return 0;};
        let since=match self.watched_rest {
            Some((prior,since,last)) if prior==rev && now.checked_duration_since(last).is_some_and(|d|d<=Duration::from_secs(6))=>since,
            _=>now,
        };
        self.watched_rest=Some((rev,since,now));now.saturating_duration_since(since).as_secs()
    }
    fn observe_tail(&mut self, now: Instant, rev: u64, point: [f64;2], allowed: bool) -> u64 {
        if !allowed { self.watched_tail=None; return 0; }
        let (anchor,since)=match self.watched_tail {
            Some((prior,p,since,last)) if prior==rev && autonomy::distance(p,point)<0.012
                && now.checked_duration_since(last).is_some_and(|age|age<=Duration::from_secs(3))=>(p,since),
            _=>(point,now),
        };
        self.watched_tail=Some((rev,anchor,since,now));
        now.saturating_duration_since(since).as_secs()
    }
    fn observe_residence(&mut self, now: Instant, context: AutonomyContext, stationary: bool) -> u64 {
        if !context.visible || !stationary {
            self.residence = None;
            return 0;
        }
        if self.residence.is_none_or(|(_, anchor)| autonomy::distance(anchor, context.point) > autonomy::MOTION_ARRIVAL_TOLERANCE) {
            self.residence = Some((now, context.point));
        }
        self.residence.map_or(0, |(since, _)| now.saturating_duration_since(since).as_secs())
    }
}

pub(super) struct AutonomyRun {
    owner: usize,
    cancel: Arc<AtomicBool>,
}

impl State {
    pub(super) fn begin_foreground_turn(&mut self, id: usize) {
        // The device is shared, but a pearl outing belongs to the addressed pet.
        // Discard its pending gesture even if the call ends before the next poll.
        // Speaking with this pet must not itself destroy its verified local desk;
        // unrelated foreground sessions still revoke theirs.
        self.cancel_autonomy_preserving_desk(None,Some(id));
        if let Some(s) = id.checked_sub(1).and_then(|i| self.sessions.get_mut(i)) {
            s.autonomy.bubble = Default::default();
        }
    }

    pub(super) fn cancel_autonomy_run(&mut self, owner: Option<usize>) {
        self.cancel_autonomy_preserving_desk(owner,None);
    }
    fn cancel_autonomy_preserving_desk(&mut self,owner:Option<usize>,keep_desk:Option<usize>) {
        for (i,s) in self.sessions.iter_mut().enumerate(){
            let id=i+1;
            if owner.is_none_or(|o|o==id)&&keep_desk!=Some(id){s.autonomy.desk.cancel();s.autonomy.desk_registration_serial=s.autonomy.desk_registration_serial.saturating_add(1);}
        }
        // A foreground send or call can start and finish between desktop ticks.
        if owner.is_none() {
            for s in &mut self.sessions {
                s.autonomy.watched_rest = None;
                s.autonomy.watched_tail = None;
                s.autonomy.air_ball.cancel();
                s.world.life.cancel_private_tail();
            }
        } else if let Some(s)=owner.and_then(|id|id.checked_sub(1)).and_then(|i|self.sessions.get_mut(i)) {
            // Explicit interruption (form, activity, user action) removes the
            // opportunity even when it happens and ends between polls.
            s.autonomy.air_ball.cancel();
        }
        self.cancel_decision_run(owner);
    }

    fn cancel_decision_run(&mut self,owner:Option<usize>) {
        if self.autonomy_run.as_ref().is_some_and(|run| owner.is_none_or(|id| run.owner == id)) {
            if let Some(run) = self.autonomy_run.take() {
                run.cancel.store(true, Ordering::Release);
            }
        }
    }
}

#[derive(Clone,Copy,Debug,PartialEq,Eq)]
pub(super) struct DeskClassifySnapshot{
    pub(super) state:&'static str,
    epoch:u64,revision:u64,model_epoch:u64,registration:u64,lease_generation:u64,ticket:Option<u64>,
}

impl Session {
    /// Derived from fresh local capability only. The ticket stays in this process.
    pub(super) fn desk_classify_snapshot(&mut self)->Option<DeskClassifySnapshot>{
        let now=self.desk_now();let c=self.desk_context()?;
        self.autonomy.desk.observe(c,now);
        if !c.eligible_for_registration(now){return None;}
        let v=self.autonomy.desk.safe_view();
        if v.is_some_and(|v|v.phase==desk_lease::Phase::Retreating){return None;}
        Some(DeskClassifySnapshot{state:if v.is_some(){"active"}else{"ready"},epoch:c.epoch,revision:c.revision,model_epoch:c.model_epoch,registration:self.autonomy.desk_registration_serial,lease_generation:self.autonomy.desk.generation(),ticket:v.map(|v|v.id)})
    }
    fn desk_now(&self)->u64{self.autonomy.desk_clock.elapsed().as_millis().min(u64::MAX as u128) as u64}
    fn desk_context(&self)->Option<desk_lease::Context>{
        let (r,stamp)=self.autonomy.desk_registration?;
        let life=self.world.life_snapshot();
        Some(desk_lease::Context{epoch:r.epoch,revision:life.revision,model_epoch:r.model_epoch,stamp,
            enabled:r.enabled&&self.autonomy.desktop&&!self.restore_pending,
            profile:r.profile.filter(|p|p.matches_form(&self.world.body.form)),visible:r.visible,
            grounded_idle:r.grounded_idle&&life.posture=="idle"&&life.motion.is_none(),
            conflict:r.conflict||life.toys.is_some()||life.pending.is_some(),energy:life.energy})
    }
    pub(super) fn request_desk(&mut self,action:desk_lease::Action)->desk_lease::Outcome{
        let now=self.desk_now();
        let Some(c)=self.desk_context() else{return desk_lease::Outcome::Unavailable};
        self.autonomy.desk.request(action,c,now)
    }
    pub(super) fn desk_directive(&mut self, language_available: bool)->Option<&'static str>{
        let now=self.desk_now();
        if let Some(c)=self.desk_context(){self.autonomy.desk.observe(c,now);
            if let Some(text)=self.autonomy.desk.directive(){return Some(text);}
            if language_available && c.eligible_for_registration(now){return Some("可邀请：小桌边歇会儿；是否开始由生活状态和实际画面确认。");}
        }
        None
    }
    fn own_air_ball_credit_context(&self,context:AutonomyContext,foreground:bool)->bool {
        let life=self.world.life_snapshot();
        let phase_allowed=life.motion.is_none()&&life.posture=="idle" ||
            life.motion.is_some()&&matches!(life.motion_source,Some(DecisionSource::Offline|DecisionSource::Jetson));
        self.autonomy.desktop&&!self.restore_pending&&!foreground&&context.eligible()
            &&autonomy::valid_point(context.point)&&!context.fullscreen&&phase_allowed
            &&life.toys.is_none()&&life.pending.is_none()&&life.tail.is_none()
            &&!life.reading.as_ref().is_some_and(|r|r.phase!=crate::reading::ReadingPhase::Shelved)
    }

    fn own_air_ball_context(&self, context:AutonomyContext, foreground:bool, now:Instant) -> bool {
        let life=self.world.life_snapshot();
        let clock=self.autonomy.clock(&self.world,foreground);
        let quiet=self.world.last_direct_contact_age(now).is_none_or(|age|age.as_secs()>=crate::life::toys::QUIET_NAP_SECS);
        let phase_allowed=life.motion.is_none()&&life.posture=="idle" ||
            life.motion.is_some()&&matches!(life.motion_source,Some(DecisionSource::Offline|DecisionSource::Jetson));
        self.autonomy.desktop&&!self.restore_pending&&!foreground&&clock.lively&&(6..23).contains(&clock.hour)
            && quiet&&context.eligible()&&autonomy::valid_point(context.point)&&!context.fullscreen
            &&context.pointer.is_none()&&!matches!(context.attention,autonomy::Attention::Focused|autonomy::Attention::Engaged)
            &&phase_allowed&&life.energy>=70&&life.toys.is_none()&&life.pending.is_none()&&life.tail.is_none()
            &&!life.reading.as_ref().is_some_and(|r|r.phase!=crate::reading::ReadingPhase::Shelved)
    }

    pub(super) fn cancel_motion(&mut self, store: &ChatStore, id: usize) -> Result<(), String> {
        let clock = self.autonomy.clock(&self.world, false);
        let mut next = self.world.life.clone();
        next.cancel_autonomous_motion(clock);
        self.autonomy.dwell();
        self.autonomy.residence = None;
        self.autonomy.watched_rest = None;
        self.autonomy.watched_tail = None;
        self.autonomy.bubble = Default::default();
        self.autonomy.air_ball.cancel();
        if next != self.world.life {
            if let Err(error) = self.commit_life(store, id, clock, next.clone()) {
                // Cancellation revokes local authorization even if the disk is
                // unavailable. Recovery also stops any persisted old stroll.
                self.world.life = next;
                return Err(error);
            }
        }
        Ok(())
    }
}

impl Chat {
    /// The desktop has poses and real window travel, but no room furniture.
    pub fn enable_desktop_actions(&self, id: usize) -> Result<(), String> {
        let mut state = self.state.lock().map_err(|_| "无法读取生活状态。")?;
        let session = id.checked_sub(1).and_then(|i| state.sessions.get_mut(i)).ok_or("无效的桌宠编号。")?;
        session.autonomy.desktop = true;
        Ok(())
    }

    /// The one domain entry for explicit menu and completed chat requests.
    pub fn desktop_desk_request(&self,id:usize,action:desk_lease::Action)->Result<desk_lease::Outcome,String>{
        let mut state=self.state.lock().map_err(|_|"无法读取生活状态。")?;
        state.cancel_decision_run(Some(id));
        if state.invitation.as_ref().is_some_and(|i|i.owner==id){state.cancel_invitation();}
        let s=id.checked_sub(1).and_then(|i|state.sessions.get_mut(i)).ok_or("无效的桌宠编号。")?;
        Ok(s.request_desk(action))
    }
    /// Atomically identify the menu offer; a later register may observe another ticket.
    pub fn desktop_desk_offer(&self,id:usize)->Result<Option<desk_lease::View>,String>{
        let mut state=self.state.lock().map_err(|_|"无法读取生活状态。")?;
        state.cancel_decision_run(Some(id));
        if state.invitation.as_ref().is_some_and(|i|i.owner==id){state.cancel_invitation();}
        let s=id.checked_sub(1).and_then(|i|state.sessions.get_mut(i)).ok_or("无效的桌宠编号。")?;
        let outcome=s.request_desk(desk_lease::Action::Invite);
        Ok(if matches!(outcome,desk_lease::Outcome::Pending|desk_lease::Outcome::AlreadyPending){s.autonomy.desk.safe_view().filter(|v|v.phase==desk_lease::Phase::Offered)}else{None})
    }
    pub fn desktop_desk_cancel_ticket(&self,id:usize,ticket:u64)->Result<bool,String>{
        let mut state=self.state.lock().map_err(|_|"无法读取生活状态。")?;
        let s=id.checked_sub(1).and_then(|i|state.sessions.get_mut(i)).ok_or("无效的桌宠编号。")?;
        Ok(s.autonomy.desk.cancel_ticket(ticket))
    }
    /// Host supplies actual capability/generation; never exposed as model action.
    pub fn desktop_desk_invalidate_load(&self,id:usize)->Result<(),String>{
        let mut state=self.state.lock().map_err(|_|"无法读取生活状态。")?;
        let s=id.checked_sub(1).and_then(|i|state.sessions.get_mut(i)).ok_or("无效的桌宠编号。")?;
        s.autonomy.desk.cancel();s.autonomy.desk_registration=None;
        s.autonomy.desk_registration_serial=s.autonomy.desk_registration_serial.saturating_add(1);
        Ok(())
    }
    pub fn desktop_desk_register(&self,id:usize,r:desk_lease::Registration)->Result<Option<desk_lease::View>,String>{
        let mut state=self.state.lock().map_err(|_|"无法读取生活状态。")?;
        let s=id.checked_sub(1).and_then(|i|state.sessions.get_mut(i)).ok_or("无效的桌宠编号。")?;
        if !s.autonomy.desktop{return Err("当前宿主没有桌宠能力。".into());}
        if s.autonomy.desk_registration.is_some_and(|(old,_)|r.epoch<old.epoch||r.epoch==old.epoch&&r.model_epoch<old.model_epoch){return Err("旧小桌能力。".into());}
        let now=s.desk_now();
        // Check the PREVIOUS receipt before renewing it. A delayed refresh after a
        // missing observation cannot silently re-arm an in-flight classifier.
        let expired=s.desk_context().is_none_or(|c|!c.fresh_for_registration(now));
        if expired||s.autonomy.desk_registration.is_none_or(|(old,_)|old!=r){
            s.autonomy.desk_registration_serial=s.autonomy.desk_registration_serial.saturating_add(1);
        }
        if expired{s.autonomy.desk.cancel();}
        s.autonomy.desk_registration=Some((r,now));
        if let Some(c)=s.desk_context(){s.autonomy.desk.observe(c,now);}
        Ok(s.autonomy.desk.safe_view())
    }
    pub fn desktop_desk_view(&self,id:usize)->Result<Option<desk_lease::View>,String>{
        let mut state=self.state.lock().map_err(|_|"无法读取生活状态。")?;
        let s=id.checked_sub(1).and_then(|i|state.sessions.get_mut(i)).ok_or("无效的桌宠编号。")?;
        let now=s.desk_now();if let Some(c)=s.desk_context(){s.autonomy.desk.observe(c,now);}
        Ok(s.autonomy.desk.safe_view())
    }
    pub fn desktop_desk_claim(&self,id:usize,ticket:u64)->Result<bool,String>{
        let mut state=self.state.lock().map_err(|_|"无法读取生活状态。")?;
        let s=id.checked_sub(1).and_then(|i|state.sessions.get_mut(i)).ok_or("无效的桌宠编号。")?;
        let Some(c)=s.desk_context() else{return Ok(false)};let now=s.desk_now();
        Ok(s.autonomy.desk.claim(ticket,c,now))
    }
    /// Called by local native host only, after the actual current renderer draw.
    pub fn desktop_desk_receipt(&self,id:usize,ticket:u64,frame:u64,receipt:desk_lease::DrawState)->Result<bool,String>{
        let mut state=self.state.lock().map_err(|_|"无法读取生活状态。")?;
        let s=id.checked_sub(1).and_then(|i|state.sessions.get_mut(i)).ok_or("无效的桌宠编号。")?;
        let Some(c)=s.desk_context() else{return Ok(false)};let now=s.desk_now();
        Ok(s.autonomy.desk.receipt(ticket,c,frame,now,receipt))
    }
    pub fn desktop_desk_scene_gone(&self,id:usize,ticket:u64)->Result<bool,String>{
        let mut state=self.state.lock().map_err(|_|"无法读取生活状态。")?;
        let s=id.checked_sub(1).and_then(|i|state.sessions.get_mut(i)).ok_or("无效的桌宠编号。")?;
        Ok(s.autonomy.desk.scene_gone(ticket))
    }

    pub fn desktop_action(&self, id: usize, action: &str, context: AutonomyContext) -> Result<LifeSnapshot, String> {
        if !context.visible || !autonomy::valid_point(context.point) || !matches!(action, "idle" | "sit" | "eat" | "nap" | "read" | "stroll" | "invite") {
            return Err("当前桌面动作不可用。".into());
        }
        if action == "stroll" && !context.eligible() { return Err("当前位置已锁定或移动已暂停。".into()); }
        let mut state = self.state.lock().map_err(|_| "无法读取生活状态。")?;
        state.cancel_autonomy_run(Some(id));
        if state.invitation.as_ref().is_some_and(|invite| invite.owner == id) { state.cancel_invitation(); }
        let busy = state.live().is_some_and(|run| run.owner == id && run.kind == Kind::Send);
        let session = id.checked_sub(1).and_then(|i| state.sessions.get_mut(i)).ok_or("无效的桌宠编号。")?;
        session.autonomy.desktop = true;
        let clock = session.autonomy.clock(&session.world, busy);
        session.resume_if_needed(&self.store, id, clock)?;
        let mut next = session.world.life.clone();
        session.autonomy.sequence += 1;
        let seed = session.autonomy.sequence ^ clock.now.rotate_left(7) ^ id as u64;
        let goal = (action == "stroll").then(|| autonomy::exploration_goal(&session.world.snapshot(), context, seed)).flatten();
        next.desktop_menu(action, goal, context, clock)?;
        session.autonomy.air_ball.cancel();
        session.commit_life(&self.store, id, clock, next)?;
        session.autonomy.context = Some(context);
        session.autonomy.residence = None;
        // Let a direct request settle. A later manual action still preempts it.
        session.autonomy.next_due = Instant::now() + Duration::from_secs(if clock.lively { 40 } else { 90 });
        Ok(session.world.life_snapshot())
    }

    /// A user makes two local virtual objects available; Life picks its own target.
    /// A stale tap cannot interrupt a newer activity or consume any chat turns.
    pub fn desktop_toys(&self, id: usize, revision: u64, action: crate::life::toys::ToyAction, context: AutonomyContext, span_x: f64) -> Result<LifeSnapshot,String> {
        let mut state=self.state.lock().map_err(|_|"无法读取生活状态。")?;
        let index=id.checked_sub(1).ok_or("无效的桌宠编号。")?;
        let session=state.sessions.get_mut(index).ok_or("无效的桌宠编号。")?;
        if !session.autonomy.desktop {return Err("当前宿主没有桌面玩具。".into());}
        let clock=session.autonomy.clock(&session.world,false);
        let mut next=session.world.life.clone();
        next.toy_action(span_x,revision,action,context,clock)?;
        session.autonomy.air_ball.cancel();
        session.commit_life(&self.store,id,clock,next)?;
        session.autonomy.context=Some(context);
        session.autonomy.bubble=Default::default();
        session.autonomy.dwell();
        let out=session.world.life_snapshot();
        state.cancel_autonomy_run(Some(id));
        Ok(out)
    }

    /// An explicitly offered own-window 3D sphere uses the existing session lock.
    /// This transient lease never enters the prompt, persisted Life or 2D toy round.
    pub fn air_ball(&self,id:usize,context:AutonomyContext,epoch:u64,request:crate::air_ball::AirBallRequest)->Result<Option<crate::air_ball::AirBall>,String>{
        use crate::air_ball::{AirBallRequest,Grant};
        let mut state=self.state.lock().map_err(|_|"无法读取生活状态。")?;
        let foreground=state.active.is_some()||state.invitation.is_some();
        let pending_decision=state.autonomy_run.is_some();
        let offering=matches!(&request,AirBallRequest::Offer{..}|AirBallRequest::SelfOffer{..});
        let own_request=matches!(&request,AirBallRequest::SelfOffer{..});
        let s=id.checked_sub(1).and_then(|i|state.sessions.get_mut(i)).ok_or("无效的桌宠编号。")?;
        let life=s.world.life_snapshot();
        let now=Instant::now();
        let own_context=s.own_air_ball_context(context,foreground,now);
        // A freshly observed local hit-test cue is authoritative; the ordinary
        // autonomy cue may additionally reject but can never erase it.
        let own_allowed=own_context&&!pending_decision&&autonomy::workspace_floor(context.point)
            && !s.autonomy.context.is_some_and(|c|c.pointer.is_some())
            &&life.motion.is_none()&&life.posture=="idle";
        let mature=s.world.body.form=="mature";
        let replay_allowed=if s.autonomy.air_ball.waiting_demo(){s.own_air_ball_credit_context(context,foreground)}else{own_context&&autonomy::workspace_floor(context.point)};
        s.autonomy.air_ball.observe_replay(life.revision,context.point,mature,replay_allowed,now);
        let g=Grant{life:life.revision,host_epoch:epoch,anchor:context.point,mature,
            allowed:if own_request||s.autonomy.air_ball.own_active(){own_allowed}else{
                s.autonomy.desktop&&!foreground&&!s.restore_pending&&context.eligible()&&!context.fullscreen&&life.motion.is_none()&&life.toys.is_none()&&life.pending.is_none()&&life.posture=="idle"&&life.energy>25}};
        let out=match request{
            AirBallRequest::Inspect=>s.autonomy.air_ball.inspect(g,now),
            AirBallRequest::Offer{life,center,radius}=>{
                if life!=g.life{return Err("生活活动已变化。".into());}
                let ball=s.autonomy.air_ball.offer(g,center,radius,now)?;
                s.autonomy.bubble=Default::default();s.autonomy.dwell();Some(ball)
            }
            AirBallRequest::SelfOffer{life,ticket,center,radius}=>{
                if life!=g.life{s.autonomy.air_ball.revoke_replay();return Err("生活活动已变化。".into());}
                let ball=s.autonomy.air_ball.self_offer(g,ticket,center,radius,now)?;
                s.autonomy.bubble=Default::default();s.autonomy.dwell();Some(ball)
            }
            AirBallRequest::Contact(w)=>Some(s.autonomy.air_ball.contact(g,w,now)?),
            AirBallRequest::Nudge{lease,revision}=>Some(s.autonomy.air_ball.nudge(g,lease,revision,now)?),
            AirBallRequest::Cancel{lease}=>{
                if s.autonomy.air_ball.inspect(g,now).is_some_and(|b|b.lease==lease){s.autonomy.air_ball.cancel();}
                None
            }
        };
        if offering{state.cancel_decision_run(Some(id));}
        Ok(out)
    }

    /// Deliver a one-shot, short-lived local opportunity only after the exact
    /// native arrival has stayed in the same location through permitted samples.
    /// Repeated polls do not replay it and no chat/model/store call is involved.
    pub fn take_own_air_ball_if(&self,id:usize,revision:u64,context:AutonomyContext,epoch:u64,authorized:impl Fn()->bool)->Result<Option<u64>,String>{
        use crate::air_ball::Grant;
        let mut state=self.state.lock().map_err(|_|"无法读取生活状态。")?;
        let foreground=state.active.is_some()||state.invitation.is_some();
        let pending=state.autonomy_run.is_some();
        let s=id.checked_sub(1).and_then(|i|state.sessions.get_mut(i)).ok_or("无效的桌宠编号。")?;
        let life=s.world.life_snapshot();
        let now=Instant::now();let mature=s.world.body.form=="mature";
        let permitted=authorized()&&s.own_air_ball_context(context,foreground,now)
            &&autonomy::workspace_floor(context.point)&& !s.autonomy.context.is_some_and(|c|c.pointer.is_some());
        let replay_allowed=authorized()&&if s.autonomy.air_ball.waiting_demo(){
            s.own_air_ball_credit_context(context,foreground)
        }else{permitted};
        s.autonomy.air_ball.observe_replay(life.revision,context.point,mature,replay_allowed,now);
        if life.revision!=revision||pending||life.motion.is_some()||life.posture!="idle" {return Ok(None);}
        Ok(s.autonomy.air_ball.take_own(Grant{life:revision,host_epoch:epoch,anchor:context.point,mature,allowed:permitted},now))
    }

    pub fn cancel_air_ball(&self,id:usize){
        if let Ok(mut state)=self.state.lock(){if let Some(s)=id.checked_sub(1).and_then(|i|state.sessions.get_mut(i)){s.autonomy.air_ball.cancel();}}
    }

    /// Synthetic daytime setup only for the isolated desktop verification.
    pub fn verify_autonomy_daytime(&self, id: usize) -> Result<LifeSnapshot, String> {
        self.verify_autonomy_daytime_with_random_epoch(id, None)
    }

    /// A private replay may freeze only the salt of the offline selector. Time,
    /// eligibility, native motion/arrival and visible skin contacts still run normally.
    pub fn verify_autonomy_daytime_with_random_epoch(&self, id: usize, random_epoch: Option<u64>) -> Result<LifeSnapshot, String> {
        let mut state = self.state.lock().map_err(|_| "无法读取生活状态。")?;
        state.cancel_autonomy_run(Some(id));
        let session = id.checked_sub(1).and_then(|i| state.sessions.get_mut(i)).ok_or("无效的桌宠编号。")?;
        let desktop = session.autonomy.desktop;
        session.autonomy = AutonomySession::new();
        session.autonomy.desktop = desktop;
        session.autonomy.daytime_verify = true;
        session.autonomy.verify_random_epoch = random_epoch;
        let day = session.autonomy.clock(&session.world, false);
        let mut idle = Life::new(day.now);
        idle.stagger(id);
        session.commit_life(&self.store, id, day, idle)?;
        session.world.refresh_with_clock(Instant::now(), 14, 1);
        Ok(session.world.life_snapshot())
    }

    /// Advance the evaluation clock in an isolated verification session,
    /// without altering the real timestamps used by renderer receipts.
    pub fn verify_autonomy_due(&self, id: usize) -> Result<(), String> {
        let mut state = self.state.lock().map_err(|_| "无法读取生活状态。")?;
        let session = id.checked_sub(1).and_then(|i| state.sessions.get_mut(i)).ok_or("无效的桌宠编号。")?;
        if !session.autonomy.daytime_verify { return Err("当前不是自主活动验证会话。".into()); }
        session.autonomy.next_due = Instant::now();
        Ok(())
    }

    pub fn verify_autonomy_idle_elapsed(&self, id: usize, seconds: u64) -> Result<(), String> {
        let mut state = self.state.lock().map_err(|_| "无法读取生活状态。")?;
        let session = id.checked_sub(1).and_then(|i| state.sessions.get_mut(i)).ok_or("无效的桌宠编号。")?;
        if !session.autonomy.daytime_verify { return Err("当前不是自主活动验证会话。".into()); }
        session.autonomy.verify_idle_seconds = Some(seconds);
        Ok(())
    }

    /// Nonblocking with respect to any active model generation.
    pub fn cancel_autonomy(&self, id: usize) -> Result<LifeSnapshot, String> {
        let mut state = self.state.lock().map_err(|_| "无法读取生活状态。")?;
        state.cancel_autonomy_run(Some(id));
        let session = id.checked_sub(1).and_then(|i| state.sessions.get_mut(i)).ok_or("无效的桌宠编号。")?;
        session.cancel_motion(&self.store, id)?;
        Ok(session.world.life_snapshot())
    }

    /// A foreground caller sends a real observed position, not a requested
    /// destination. No frame update grants new motion or fabricates arrival.
    pub fn motion_receipt(&self, id: usize, revision: u64, point: [f64; 2], outcome: MotionOutcome) -> Result<LifeSnapshot, String> {
        let mut state = self.state.lock().map_err(|_| "无法读取生活状态。")?;
        let foreground=state.active.is_some()||state.invitation.is_some();
        let session = id.checked_sub(1).and_then(|i| state.sessions.get_mut(i)).ok_or("无效的桌宠编号。")?;
        let clock = session.autonomy.clock(&session.world, false);
        session.resume_if_needed(&self.store, id, clock)?;
        let before=session.world.life_snapshot();
        let real_own_stroll=outcome==MotionOutcome::Arrived
            && before.motion.as_ref().is_some_and(|goal|goal.point[1]==1.0)
            && autonomy::workspace_floor(point)
            && matches!(before.motion_source,Some(DecisionSource::Offline|DecisionSource::Jetson))
            && before.toys.is_none();
        let mut next = session.world.life.clone();
        next.motion_receipt(revision, point, outcome, clock)?;
        session.commit_life(&self.store, id, clock, next)?;
        session.autonomy.motion_dwell(clock.lively, outcome);
        let now=Instant::now();
        session.autonomy.residence = Some((now, point));
        let snapshot = session.world.life_snapshot();
        let beside=snapshot.toys.as_ref().is_some_and(|r|r.initiator==crate::life::toys::PlayInitiator::Aqua && r.phase==crate::life::toys::PlayPhase::Beside);
        session.autonomy.bubble.arrive(revision,snapshot.revision,beside,now);
        let allowed=real_own_stroll&&session.autonomy.context.is_some_and(|c|
            session.own_air_ball_context(c,foreground,now));
        session.autonomy.air_ball.arrive(snapshot.revision,point,session.world.body.form=="mature",allowed,now);
        if !allowed {session.autonomy.air_ball.revoke_replay();}
        state.cancel_decision_run(Some(id));
        Ok(snapshot)
    }

    /// A transient visual cue for the authorized main window only. Nothing is
    /// added to life history or chat, including when the renderer drops it.
    pub fn take_play_bubble_if(&self, id: usize, revision: u64, context: AutonomyContext, authorized: impl Fn() -> bool) -> Result<bool,String> {
        use autonomy::Attention::{Engaged, Focused};
        let mut state=self.state.lock().map_err(|_|"无法读取生活状态。")?;
        let foreground=state.active.is_some() || state.invitation.is_some();
        let s=id.checked_sub(1).and_then(|i|state.sessions.get_mut(i)).ok_or("无效的桌宠编号。")?;
        if s.world.life.revision()!=revision || !authorized() {return Ok(false);}
        let now=Instant::now();
        let clock=s.autonomy.clock(&s.world,foreground);
        let quiet=s.world.last_direct_contact_age(now).is_none_or(|age|age.as_secs()>=crate::life::toys::QUIET_NAP_SECS);
        let allowed=quiet && !foreground && !s.restore_pending && clock.lively && (6..23).contains(&clock.hour)
            && context.eligible() && !context.fullscreen && context.pointer.is_none() && !matches!(context.attention,Focused|Engaged);
        Ok(s.autonomy.bubble.take(revision,allowed,s.world.life.energy(),now))
    }

    /// Poll the life scheduler and optionally run one bounded decision.
    /// The host may call frequently; only an eligible, due evaluation reaches
    /// the supplied local model backend.
    pub fn autonomy_tick(&self, id: usize, context: AutonomyContext, use_model: bool) -> Result<LifeSnapshot, String> {
        self.autonomy_tick_if(id, context, use_model, || true)
    }

    /// The host supplies a revocable authorization check. Run it under the
    /// same state lock that reserves the decision, and before installing it.
    pub fn autonomy_tick_if(&self, id: usize, context: AutonomyContext, use_model: bool, authorized: impl Fn() -> bool) -> Result<LifeSnapshot, String> {
        self.autonomy_in_view_if(id,context,use_model,None,authorized)
    }

    /// Measured extent of the authorized avatar window; not sent to the model.
    pub fn autonomy_in_view_if(&self, id: usize, context: AutonomyContext, use_model: bool, view_widths:Option<f64>, authorized: impl Fn() -> bool) -> Result<LifeSnapshot, String> {
        self.autonomy_in_view_with_affordance_if(id,context,use_model,view_widths,None,authorized)
    }

    /// An additional coarse local-only observation may admit the floor toy
    /// affordance; it never reaches the model or rewrites a model destination.
    pub fn autonomy_in_view_with_affordance_if(&self,id:usize,context:AutonomyContext,use_model:bool,view_widths:Option<f64>,own_play_context:Option<AutonomyContext>,authorized:impl Fn()->bool)->Result<LifeSnapshot,String>{
        if !autonomy::valid_point(context.point) { return Err("工作区位置无效。".into()); }
        let (cancel, revision, world, seed, residence_seconds, observed_at, decision_started) = {
            let mut state = self.state.lock().map_err(|_| "无法读取生活状态。")?;
            let busy = state.live().is_some_and(|run| run.owner == id && run.kind == Kind::Send);
            let foreground = state.active.is_some() || state.invitation.is_some();
            let pending_decision = state.autonomy_run.is_some();
            let session = id.checked_sub(1).and_then(|i| state.sessions.get_mut(i)).ok_or("无效的桌宠编号。")?;
            if !authorized() {
                session.autonomy.air_ball.revoke_replay();
                return Ok(session.world.life_snapshot());
            }
            session.autonomy.desktop = true;
            // Moving through reach is occupancy, not a request for attention.
            // A stopped visit may start one review even after a Passing sample.
            let settled = |cue| matches!(cue, Some(autonomy::PointerCue::Nearby | autonomy::PointerCue::AtReach));
            let new_target = settled(context.pointer)
                && session.autonomy.context.is_some_and(|prior| !settled(prior.pointer));
            let changed = session.autonomy.context.is_some_and(|prior| context.changed(prior))
                || session.autonomy.use_model != use_model;
            session.autonomy.context = Some(context);
            session.autonomy.use_model = use_model;
            let clock = session.autonomy.clock(&session.world, busy);
            session.reading_visible = false;
            let mut next = session.world.life.clone();
            if session.restore_pending && next.needs_recovery(clock.now) {
                next.recover_desktop(clock);
            }
            let now = Instant::now();
            // The explicit action reserves this small interval. Polling can't replace or repeat it.
            let life=session.world.life_snapshot();
            if let Some(mut c)=session.desk_context(){
                c.visible &= context.visible;c.conflict |= context.fullscreen;
                let now=session.desk_now();session.autonomy.desk.observe(c,now);
                if session.autonomy.desk.safe_view().is_some(){return Ok(life);}
            }
            let mature=session.world.body.form=="mature";
            let own_context=session.own_air_ball_context(context,foreground,now);
            let replay_allowed=if session.autonomy.air_ball.waiting_demo(){session.own_air_ball_credit_context(context,foreground)}else{own_context&&!pending_decision&&autonomy::workspace_floor(context.point)};
            let reserved=session.autonomy.air_ball.observe_replay(life.revision,context.point,mature,replay_allowed,now);
            let explicit_allowed=!foreground&&!session.restore_pending&&context.eligible()&&!context.fullscreen&&life.motion.is_none()&&life.toys.is_none()&&life.pending.is_none()&&life.posture=="idle"&&life.energy>25;
            let ball_allowed=if session.autonomy.air_ball.own_active(){own_context&&!pending_decision&&life.motion.is_none()&&autonomy::workspace_floor(context.point)}else{explicit_allowed};
            if session.autonomy.air_ball.hold_for_poll(life.revision,context.point,mature,ball_allowed,now)||reserved {
                return Ok(life);
            }
            let observing = !foreground && !session.restore_pending && clock.lively && context.eligible() && !context.fullscreen
                && !matches!(context.attention, autonomy::Attention::Focused | autonomy::Attention::Engaged) && context.pointer.is_none();
            let quiet = session.autonomy.observe_rest(now, next.watched_nap(), observing);
            let contact_quiet = session.world.last_direct_contact_age(now).is_none_or(|age|age.as_secs()>=crate::life::toys::QUIET_NAP_SECS);
            next.autonomy_poll(context, clock);
            let own_outing=next.consider_own_play(view_widths,context,clock,quiet,observing && contact_quiet && authorized());
            let can_micro = view_widths.is_some() && observing && contact_quiet && !pending_decision &&
                next.autonomy_stationary() && next.autonomy_eligible(clock) && authorized();
            if !can_micro { next.cancel_private_tail(); }
            let still=session.autonomy.observe_tail(now,next.revision(),context.point,can_micro);
            let own_tail=next.consider_own_tail(context,clock,still);
            session.commit_life(&self.store, id, clock, next)?;
            if own_tail {
                session.autonomy.next_due=session.autonomy.next_due.max(now+Duration::from_secs(3));
                return Ok(session.world.life_snapshot());
            }
            if own_outing {session.autonomy.bubble=crate::life::toys::BubbleOpportunity::Walking(session.world.life.revision());}
            session.reading_visible = context.visible && clock.can_read;
            if session.autonomy.daytime_verify { session.world.refresh_with_clock(Instant::now(), 14, 1); }
            let stationary = session.world.life.autonomy_stationary();
            let observed_residence = session.autonomy.observe_residence(now, context, stationary);
            let residence_seconds = if stationary {
                session.autonomy.verify_idle_seconds.unwrap_or(observed_residence)
            } else { 0 };
            if !context.eligible() || foreground || !session.world.life.autonomy_eligible(clock) {
                let snapshot = session.world.life_snapshot();
                state.cancel_autonomy_run(Some(id));
                return Ok(snapshot);
            }
            // Environment change can re-evaluate an ongoing goal. At rest
            // continue honoring the dwell period after a receipt or manual action.
            let world = session.world.snapshot();
            let next_due = session.autonomy.next_due;
            let pointer_review = session.autonomy.pointer_review;
            if state.autonomy_run.is_some() {
                if changed {
                    state.cancel_autonomy_run(Some(id));
                    state.sessions[id - 1].autonomy.next_due = now;
                }
                return Ok(world.life);
            }
            // A newly reachable object may merit a decision between ordinary
            // polls. Do not preempt inference or query again for each sample.
            let consider_target = new_target && use_model && world.life.tail.is_none()
                && pointer_review.is_none_or(|due| now >= due);
            if now < next_due && !consider_target && !(changed && world.life.motion.is_some()) {
                return Ok(world.life);
            }
            if !authorized() {
                return Ok(world.life);
            }
            let session = &mut state.sessions[id - 1];
            session.autonomy.sequence += 1;
            let random_epoch = session.autonomy.verify_random_epoch.unwrap_or(clock.now);
            let seed = session.autonomy.sequence ^ random_epoch.rotate_left(7) ^ id as u64;
            let interval = if world.life.motion.is_some() { 8 }
                else if !clock.lively || world.period == "深夜" { 90 }
                else { 42 };
            session.autonomy.next_due = now + Duration::from_secs(interval);
            if settled(context.pointer) {
                session.autonomy.pointer_review = Some(session.autonomy.next_due);
            }
            let token = Arc::new(AtomicBool::new(false));
            state.autonomy_run = Some(AutonomyRun { owner: id, cancel: token.clone() });
            (token, world.life.revision, world, seed, residence_seconds, clock.now, now)
        };
        let proposed = if use_model && authorized() && !cancel.load(Ordering::Acquire) {
            self.backend.as_deref().and_then(|backend| catch_unwind(AssertUnwindSafe(||
                autonomy::model_decision(backend, &world, context, residence_seconds, observed_at, &cancel)
            )).ok().flatten())
        } else { None };
        let (decision, source) = proposed.map_or_else(
            || (autonomy::offline_decision(&world, context, seed), DecisionSource::Offline),
            |decision| (decision, DecisionSource::Jetson),
        );
        let mut state = self.state.lock().map_err(|_| "无法读取生活状态。")?;
        let current = state.autonomy_run.as_ref().is_some_and(|run| Arc::ptr_eq(&run.cancel, &cancel));
        if current { state.autonomy_run = None; }
        let foreground = state.active.is_some() || state.invitation.is_some();
        let session = &mut state.sessions[id - 1];
        let clock = session.autonomy.clock(&session.world, foreground);
        if !current || !authorized() || cancel.load(Ordering::Acquire) || foreground || session.world.life.revision() != revision {
            return Ok(session.world.life_snapshot());
        }
        let latest_context = session.autonomy.context.unwrap_or(context);
        let now=Instant::now();
        // Same native policy and same decision cycle: only an offline Move may
        // rank the existing ground subset. A stale local sighting, a missing
        // coarse cue or any loss of permission cannot bias navigation.
        let floor_affordance=source==DecisionSource::Offline && matches!(decision,autonomy::Decision::Move(_))
            && view_widths.is_some_and(|width|width.is_finite()&&width>0.0)
            && now.saturating_duration_since(decision_started)<=Duration::from_millis(1500)
            && session.autonomy.air_ball.waiting_demo()&&latest_context.pointer.is_none()
            && own_play_context.is_some_and(|own|{
                autonomy::workspace_floor(own.point)&&autonomy::workspace_floor(latest_context.point)
                    && autonomy::distance(own.point,latest_context.point)<=0.002
                    && session.own_air_ball_context(own,foreground,now)
            });
        if floor_affordance {
            let mature=session.world.body.form=="mature";
            let allowed=session.own_air_ball_credit_context(latest_context,foreground);
            session.autonomy.air_ball.observe_replay(revision,latest_context.point,mature,allowed,now);
        }
        let decision=if floor_affordance&&session.autonomy.air_ball.waiting_demo(){
            autonomy::prefer_floor_for_local_move(&world,latest_context,seed,decision,true)
        }else{decision};
        let mut next = session.world.life.clone();
        next.apply_autonomy(decision, source, latest_context, clock)?;
        session.commit_life(&self.store, id, clock, next)?;
        // During motion evaluate again sooner, including after the first goal.
        if session.world.life.snapshot().motion.is_some() {
            session.autonomy.residence = None;
            session.autonomy.next_due = Instant::now() + Duration::from_secs(8);
        }
        Ok(session.world.life_snapshot())
    }
}

#[cfg(test)]
mod tests {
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
}
