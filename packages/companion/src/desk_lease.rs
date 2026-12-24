//! Ephemeral desk activity shared by the native menu and the current companion conversation.
// Host creates observation from its trusted current control + renderer registration.
// Persistent Life and free-form model text never construct tickets.
const READY_MS: u64 = 2500;
const OFFER_MS: u64 = 3000;
/// Separate calibrated rig/support profiles; neither implies the other.
#[derive(Clone,Copy,Debug,PartialEq,Eq,serde::Serialize,serde::Deserialize)]
#[serde(rename_all="snake_case")]
pub enum DeskProfile{QRepairedDualArm,QCombinedDualArm,MatureSingleArm}
impl DeskProfile{
    pub fn matches_form(self,form:&str)->bool{match self{
        Self::QRepairedDualArm|Self::QCombinedDualArm=>form=="q",Self::MatureSingleArm=>form=="mature"
    }}
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Context {
    pub epoch: u64,
    pub revision: u64,
    pub model_epoch: u64,
    pub stamp: u64,
    pub enabled: bool,
    pub profile: Option<DeskProfile>,
    pub visible: bool,
    pub grounded_idle: bool,
    pub conflict: bool,
    pub energy: u8,
}
impl Context {
    pub fn fresh_for_registration(self, now: u64) -> bool {
        self.fresh(now)
    }
    fn fresh(self, now: u64) -> bool {
        now.checked_sub(self.stamp)
            .is_some_and(|age| age <= READY_MS)
    }
    pub fn eligible_for_registration(self, now: u64) -> bool {
        self.eligible(now)
    }
    fn eligible(self, now: u64) -> bool {
        self.fresh(now)
            && self.enabled
            && self.profile.is_some()
            && self.visible
            && self.grounded_idle
            && !self.conflict
    }
    fn same(self, o: Self) -> bool {
        self.epoch == o.epoch && self.revision == o.revision && self.model_epoch == o.model_epoch && self.profile == o.profile
    }
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Action {
    Invite,
    Stop,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Phase {
    Offered,
    Starting,
    Held,
    Retreating,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Outcome {
    Unavailable,
    Declined,
    Pending,
    AlreadyPending,
    StopRequested,
    AlreadyIdle,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DrawState {
    Started,
    SampledHeld,
    Retired,
    Failed,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Ticket {
    pub id: u64,
    pub phase: Phase,
    pub context: Context,
    pub offered_at: u64,
    last_frame: Option<u64>,
}
#[derive(Default)]
pub struct DeskLease {
    next: u64,
    current: Option<Ticket>,
}
impl DeskLease {
    pub fn view(&self) -> Option<Ticket> {
        self.current
    }
    pub fn request(&mut self, action: Action, c: Context, now: u64) -> Outcome {
        self.observe(c, now);
        match action {
            Action::Stop => match self.current.as_mut() {
                None => Outcome::AlreadyIdle,
                Some(t) => {
                    if !t.context.same(c) || !c.fresh(now) {
                        return Outcome::Unavailable;
                    }
                    if t.phase == Phase::Offered {
                        self.current = None;
                    } else {
                        t.phase = Phase::Retreating;
                    }
                    Outcome::StopRequested
                }
            },
            Action::Invite => {
                if !c.eligible(now) {
                    return Outcome::Unavailable;
                }
                if self.current.is_some() {
                    return Outcome::AlreadyPending;
                }
                if c.energy <= 25 {
                    return Outcome::Declined;
                }
                self.next = self.next.checked_add(1).expect("ticket serial exhausted");
                self.current = Some(Ticket {
                    id: self.next,
                    phase: Phase::Offered,
                    context: c,
                    offered_at: now,
                    last_frame: None,
                });
                Outcome::Pending
            }
        }
    }
    /// Menu/chat offers are not an action. Only same source renderer claims one current ticket.
    pub fn claim(&mut self, id: u64, c: Context, now: u64) -> bool {
        self.observe(c, now);
        let Some(t) = self.current.as_mut() else {
            return false;
        };
        if t.id != id || t.phase != Phase::Offered || !t.context.same(c) || !c.eligible(now) {
            return false;
        }
        t.phase = Phase::Starting;
        true
    }
    /// Local host cancels on input, hide, form change or generation. Retire ack never
    /// restores support. Repeated polls cannot turn one frame into new behavior.
    pub fn observe(&mut self, c: Context, now: u64) {
        if let Some(t) = self.current.as_mut() {
            if !t.context.same(c)
                || !c.eligible(now)
                || (t.phase == Phase::Offered && now.saturating_sub(t.offered_at) >= OFFER_MS)
            {
                if t.phase == Phase::Offered {
                    self.current = None;
                } else {
                    t.phase = Phase::Retreating;
                }
            }
        }
    }
    // A local delayed cancellation does not affect a different owner's ticket.
    pub fn cancel_ticket(&mut self, id: u64) -> bool {
        if !self.current.is_some_and(|t| t.id == id) {
            return false;
        }
        self.cancel();
        true
    }
    pub fn cancel(&mut self) {
        if let Some(t) = self.current.as_mut() {
            if t.phase == Phase::Offered {
                self.current = None;
            } else {
                t.phase = Phase::Retreating;
            }
        }
    }
    /// Only host callback *after actual display* may send a new frame receipt.
    /// The current runtime's sleeve/feet sample is not a whole-mesh certificate.
    pub fn receipt(&mut self, id: u64, c: Context, frame: u64, now: u64, draw: DrawState) -> bool {
        self.observe(c, now);
        let Some(t) = self.current.as_mut() else {
            return false;
        };
        if t.id != id
            || !t.context.same(c)
            || !c.fresh(now)
            || t.last_frame.is_some_and(|f| frame <= f)
        {
            return false;
        }
        let ok = match (draw, t.phase) {
            (DrawState::Started, Phase::Starting) => true,
            (DrawState::SampledHeld, Phase::Starting | Phase::Held) => {
                if !c.eligible(now) {
                    return false;
                }
                t.phase = Phase::Held;
                true
            }
            (
                DrawState::Retired | DrawState::Failed,
                Phase::Starting | Phase::Held | Phase::Retreating,
            ) => {
                self.current = None;
                return true;
            }
            _ => false,
        };
        if ok {
            t.last_frame = Some(frame);
        }
        ok
    }
    /// Host proves the scene has been disposed (no desk ever existed or form/hidden reset).
    /// This does not acknowledge a held pose, and cannot clear a newer ticket.
    pub fn scene_gone(&mut self, id: u64) -> bool {
        if self
            .current
            .is_some_and(|t| t.id == id && t.phase == Phase::Retreating)
        {
            self.current = None;
            true
        } else {
            false
        }
    }
}
#[cfg(test)]
mod test {
    use super::*;
    fn c() -> Context {
        Context {
            epoch: 1,
            revision: 5,
            model_epoch: 7,
            stamp: 30,
            enabled: true,
            profile: Some(DeskProfile::QRepairedDualArm),
            visible: true,
            grounded_idle: true,
            conflict: false,
            energy: 80,
        }
    }
    #[test]
    fn stop_before_claim_and_stale_cancel_do_not_strand_or_revoke_new_offer() {
        let mut l = DeskLease::default();
        let c = c();
        assert_eq!(l.request(Action::Invite, c, 30), Outcome::Pending);
        let first = l.view().unwrap().id;
        assert_eq!(l.request(Action::Stop, c, 31), Outcome::StopRequested);
        assert!(l.view().is_none());
        assert!(!l.claim(first, c, 32));
        assert!(!l.scene_gone(first));
        assert_eq!(l.request(Action::Invite, c, 33), Outcome::Pending);
        let second = l.view().unwrap().id;
        assert!(second > first);
        assert!(!l.cancel_ticket(first));
        assert!(!l.scene_gone(first));
        assert_eq!(l.view().unwrap().phase, Phase::Offered);
        assert!(l.cancel_ticket(second));
        assert!(l.view().is_none());
        assert_eq!(l.request(Action::Invite, c, 34), Outcome::Pending);
        let third = l.view().unwrap().id;
        assert!(l.claim(third, c, 35));
        assert!(l.cancel_ticket(third));
        assert_eq!(l.view().unwrap().phase, Phase::Retreating);
        assert!(!l.scene_gone(second));
        assert!(l.scene_gone(third));
        assert!(l.view().is_none());
    }
    #[test]
    fn desk_profiles_are_distinct_and_cannot_inherit_a_ticket(){
        let q=DeskProfile::QRepairedDualArm;let m=DeskProfile::MatureSingleArm;
        assert!(q.matches_form("q")&&!q.matches_form("mature"));
        assert!(m.matches_form("mature")&&!m.matches_form("q"));
        assert!(!m.matches_form("chibi")&&!q.matches_form("unknown"));
        let mut l=DeskLease::default();let a=c();
        assert_eq!(l.request(Action::Invite,a,30),Outcome::Pending);let old=l.view().unwrap().id;
        let b=Context{profile:Some(m),..a};
        assert!(!l.claim(old,b,31));assert!(l.view().is_none());
        assert_eq!(l.request(Action::Invite,b,32),Outcome::Pending);let new=l.view().unwrap().id;
        assert!(new>old&&!l.cancel_ticket(old)&&!l.scene_gone(old));assert!(l.claim(new,b,33));
        assert!(l.receipt(new,b,1,34,DrawState::Started));
        assert!(!l.receipt(new,a,2,35,DrawState::SampledHeld));
        assert_eq!(l.view().unwrap().phase,Phase::Retreating);assert!(l.scene_gone(new));
    }
    #[test]
    fn combined_q_profile_never_inherits_repaired_q_ticket(){
        let q=DeskProfile::QCombinedDualArm;
        assert!(q.matches_form("q")&&!q.matches_form("mature"));
        let original=c();let combined=Context{profile:Some(q),..original};
        let mut l=DeskLease::default();assert_eq!(l.request(Action::Invite,original,30),Outcome::Pending);
        let old=l.view().unwrap().id;assert!(!l.claim(old,combined,31));assert!(l.view().is_none());
        assert_eq!(l.request(Action::Invite,combined,32),Outcome::Pending);
        let new=l.view().unwrap().id;assert!(new>old&&l.claim(new,combined,33));
        assert!(l.receipt(new,combined,1,34,DrawState::Started));
        assert!(!l.receipt(new,original,2,35,DrawState::SampledHeld));
        assert_eq!(l.view().unwrap().phase,Phase::Retreating);
    }
    #[test]
    fn offer_is_not_held_claim_once_actual_receipt_stop() {
        let mut l = DeskLease::default();
        let c = c();
        assert_eq!(l.request(Action::Invite, c, 30), Outcome::Pending);
        let id = l.view().unwrap().id;
        assert_eq!(l.view().unwrap().phase, Phase::Offered);
        assert!(!l.receipt(id, c, 1, 31, DrawState::SampledHeld));
        assert!(l.claim(id, c, 31));
        assert!(!l.claim(id, c, 31));
        assert!(l.receipt(id, c, 1, 32, DrawState::Started));
        assert!(!l.receipt(id, c, 1, 33, DrawState::SampledHeld));
        assert!(l.receipt(id, c, 2, 34, DrawState::SampledHeld));
        assert_eq!(l.request(Action::Stop, c, 35), Outcome::StopRequested);
        assert!(!l.receipt(id, c, 3, 36, DrawState::SampledHeld));
        assert!(l.receipt(id, c, 3, 37, DrawState::Retired));
        assert!(l.view().is_none());
    }
    #[test]
    fn refusal_for_all_noneligible_contexts() {
        for x in [
            Context {
                profile: None,
                ..c()
            },
            Context {
                visible: false,
                ..c()
            },
            Context {
                grounded_idle: false,
                ..c()
            },
            Context {
                enabled: false,
                ..c()
            },
            Context {
                conflict: true,
                ..c()
            },
        ] {
            assert_eq!(
                DeskLease::default().request(Action::Invite, x, 30),
                Outcome::Unavailable
            );
        }
        assert_eq!(
            DeskLease::default().request(Action::Invite, Context { energy: 20, ..c() }, 30),
            Outcome::Declined
        );
        assert_eq!(
            DeskLease::default().request(Action::Invite, c(), 3000),
            Outcome::Unavailable
        );
    }
    #[test]
    fn stale_result_and_moved_generation_never_resurrect() {
        let mut l = DeskLease::default();
        let old = c();
        l.request(Action::Invite, old, 30);
        let id = l.view().unwrap().id;
        let new = Context { epoch: 2, ..old };
        l.observe(new, 31);
        assert!(l.view().is_none());
        assert!(!l.claim(id, new, 31));
        l.request(Action::Invite, new, 31);
        let n = l.view().unwrap().id;
        assert!(n > id);
        assert!(l.claim(n, new, 31));
        l.observe(
            Context {
                model_epoch: 8,
                ..new
            },
            32,
        );
        assert_eq!(l.view().unwrap().phase, Phase::Retreating);
        assert!(!l.receipt(
            n,
            Context {
                model_epoch: 8,
                ..new
            },
            2,
            32,
            DrawState::SampledHeld
        ));
        assert!(!l.scene_gone(id));
        assert!(l.scene_gone(n));
    }
}

/// Registered by the native host after exact approved model + actual renderer
/// readiness confirmation. Not a model/tool input.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Registration {
    pub epoch: u64,
    pub model_epoch: u64,
    pub profile: Option<DeskProfile>,
    pub visible: bool,
    pub grounded_idle: bool,
    pub conflict: bool,
    pub enabled: bool,
}
#[derive(Clone, Copy, Debug, serde::Serialize)]
pub struct View {
    pub id: u64,
    pub phase: Phase,
    pub model_epoch: u64,
}
impl DeskLease {
    pub fn generation(&self) -> u64 {
        self.next
    }
    pub fn safe_view(&self) -> Option<View> {
        self.view().map(|t| View {
            id: t.id,
            phase: t.phase,
            model_epoch: t.context.model_epoch,
        })
    }
    pub fn directive(&self) -> Option<&'static str> {
        self.view().map(|t| match t.phase {
            Phase::Offered => "小桌歇息：收到邀请，尚未开始。",
            Phase::Starting => "小桌歇息：正在靠近，尚未确认轻搭。",
            Phase::Held => "小桌歇息：已显示袖面采样轻搭。",
            Phase::Retreating => "小桌歇息：正在收起，当前不再宣称轻搭。",
        })
    }
}
