//! Two generated props in the current, authorized desktop workspace. Life owns
//! the objects; a renderer cannot acknowledge a visit by supplying a position.
use super::*;

pub(super) const MIN_NAP_SECS: u64 = 60;
pub(crate) const QUIET_NAP_SECS: u64 = 45;
const PLAY_COOLDOWN: u64 = 45 * 60;
const RECENT_OUTING: u64 = 6 * 60;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PlayInitiator {
    #[default]
    Owner,
    Aqua,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ToyId {
    Pearl,
    Coral,
}
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Bead {
    pub id: ToyId,
    pub point: [f64; 2],
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PlayPhase {
    Approaching,
    Beside,
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ToyRound {
    pub beads: [Bead; 2],
    pub target: ToyId,
    pub phase: PlayPhase,
    #[serde(default)]
    pub initiator: PlayInitiator,
    #[serde(skip)]
    rest_until: u64,
}
#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum ToyAction {
    Offer,
    Nudge { id: ToyId },
    PutAway,
}

/// A private-life gesture can follow one native self-initiated visit. This lease
/// is not persisted or included in snapshots, transcripts or model prompts.
#[derive(Default)]
pub(crate) enum BubbleOpportunity {
    #[default]
    None,
    Walking(u64),
    Resting { revision: u64, arrived: std::time::Instant },
}

impl BubbleOpportunity {
    pub(crate) fn arrive(&mut self, walk: u64, rest: u64, beside: bool, now: std::time::Instant) {
        *self = if beside && matches!(self, Self::Walking(r) if *r == walk) {
            Self::Resting { revision: rest, arrived: now }
        } else { Self::None };
    }

    pub(crate) fn take(&mut self, revision: u64, allowed: bool, energy: u8, now: std::time::Instant) -> bool {
        // A refreshed pet may have energy for the pearls (60) but skip the extra play (70).
        if !allowed || energy < 70 { *self = Self::None; return false; }
        match self {
            Self::Walking(r) if *r == revision => return false,
            Self::Resting { revision: r, arrived } if *r == revision => {
                let Some(age) = now.checked_duration_since(*arrived) else { *self=Self::None; return false; };
                // Let her look at the pearl first. A sleeping/stalled view gets no replay.
                if age < std::time::Duration::from_secs(3) { return false; }
                *self = Self::None;
                return age <= std::time::Duration::from_secs(8);
            }
            _ => {}
        }
        *self=Self::None;
        false
    }
}

impl ToyRound {
    fn laid(at: [f64; 2]) -> Self {
        // The same local patch has the same two locations, independent of the
        // pet's starting side. There is no action or fixed trajectory per color.
        let left = (at[0] * 4.).floor().min(3.) * 0.25;
        Self {
            beads: [
                Bead {
                    id: ToyId::Pearl,
                    point: [left + 0.055, at[1]],
                },
                Bead {
                    id: ToyId::Coral,
                    point: [left + 0.195, at[1]],
                },
            ],
            target: ToyId::Pearl,
            phase: PlayPhase::Approaching,
            initiator: PlayInitiator::Owner,
            rest_until: 0,
        }
    }
    // Object coordinates use the existing 58%-width paint origin. The body centre
    // uses 50%; both are measured from the same native window and available span.
    fn body_in_prop_space(at: [f64; 2], span_x: f64) -> Option<[f64; 2]> {
        (span_x.is_finite() && span_x > 0.).then(|| [at[0] - (0.58 - 0.50) / span_x, at[1]])
    }
    fn dock(bead: Bead, at: [f64; 2], body: [f64; 2], span_x: f64) -> [f64; 2] {
        let dx = (bead.point[0] - body[0]) * span_x;
        // Stop on the approach side, leaving up to 15% of this window's width
        // between body and object. Never step away from an already-near bead.
        let clearance = dx.signum() * (0.72 * dx.abs()).min(0.15);
        [(at[0] + (dx - clearance) / span_x).clamp(0., 1.), bead.point[1]]
    }
    fn choose(&self, at: [f64; 2]) -> Option<Bead> {
        self.beads
            .iter()
            .filter(|b| {
                let d = distance(at, b.point);
                valid_point(b.point) && d <= 0.35
            })
            .min_by(|a, b| {
                distance(at, a.point)
                    .total_cmp(&distance(at, b.point))
                    .then_with(|| (a.id as u8).cmp(&(b.id as u8)))
            })
            .copied()
    }
    fn nudge(&mut self, id: ToyId, at: [f64; 2]) {
        let index = self.beads.iter().position(|b| b.id == id).unwrap();
        let x = self.beads[index].point[0];
        let other = self.beads[1 - index].point[0];
        let sign = if x > at[0] {
            1.
        } else if x < at[0] {
            -1.
        } else if x > other {
            1.
        } else {
            -1.
        };
        // Reflect at the room boundary; keep distinct visible objects.
        let bounced = |delta: f64| {
            let p = x + delta;
            if p < 0. {
                -p
            } else if p > 1. {
                2. - p
            } else {
                p
            }
        };
        let mut p = bounced(sign * 0.19);
        if (p - other).abs() < 0.04 || (p - x).abs() < 0.04 {
            p = bounced(-sign * 0.19);
        }
        self.beads[index].point[0] = p;
    }
    pub(super) fn arrived(&mut self, now: u64) {
        self.phase = PlayPhase::Beside;
        self.rest_until = now.saturating_add(24);
    }
    pub(super) fn dwell_until(&self) -> u64 {
        self.rest_until
    }
    pub(super) fn beside_expired(&self, now: u64) -> bool {
        self.phase == PlayPhase::Beside && now >= self.rest_until
    }
}
impl Life {
    /// A second status reader can settle the same natural wake before the next authorized host poll.
    pub(crate) fn watched_nap(&self) -> Option<u64> {
        if self.activity == DesktopNap {
            Some(self.revision)
        } else {
            self.toy_wake.map(|(rest, _)| rest)
        }
    }
    /// Consume this wake even if unsuitable. Returning from DND cannot resurrect it.
    pub(crate) fn consider_own_play(
        &mut self,
        view_widths: Option<f64>,
        context: AutonomyContext,
        clock: Clock,
        quiet_nap_secs: u64,
        undisturbed: bool,
    ) -> bool {
        let Some((_, at)) = self.toy_wake.take() else {
            return false;
        };
        if clock.now.checked_sub(at).is_none_or(|age| age > 5)
            || !undisturbed
            || quiet_nap_secs < QUIET_NAP_SECS
            || !clock.lively
            || clock.night()
            || clock.busy
            || self.activity != Idle
            || self.energy() < 60
            || !context.eligible()
            || context.fullscreen
            || context.pointer.is_some()
            || matches!(
                context.attention,
                crate::autonomy::Attention::Focused | crate::autonomy::Attention::Engaged
            )
            || self
                .last_play_at
                .is_some_and(|last| clock.now.saturating_sub(last) < PLAY_COOLDOWN)
            || self.recent_motion.iter().any(|r| {
                r.outcome == MotionOutcome::Arrived
                    && r.at
                        .is_some_and(|at| clock.now.saturating_sub(at) < RECENT_OUTING)
            })
        {
            return false;
        }
        let Some(span_x) = view_widths else { return false; };
        if self
            .toy_action(span_x, self.revision(), ToyAction::Offer, context, clock)
            .is_err()
        {
            return false;
        }
        if let Some(r) = &mut self.toys {
            r.initiator = PlayInitiator::Aqua;
        }
        true
    }
    pub(crate) fn toy_action(
        &mut self,
        span_x: f64,
        revision: u64,
        action: ToyAction,
        ctx: AutonomyContext,
        clock: Clock,
    ) -> Result<(), String> {
        if revision != self.revision || !valid_point(ctx.point) {
            return Err("玩具或活动已改变。".into());
        }
        if matches!(action, ToyAction::PutAway) {
            if self.toys.is_none() {
                return Err("目前没有玩具。".into());
            }
            if self.motion.is_some() {
                self.record_motion(ctx.point, MotionOutcome::Cancelled, clock.now);
            }
            self.change(Idle, Outcome::Cancelled, clock, false);
            return Ok(());
        }
        if !ctx.eligible() || ctx.fullscreen || self.energy() <= 25 {
            return Err("她现在不方便追玩具。".into());
        }
        let body = ToyRound::body_in_prop_space(ctx.point, span_x).ok_or("角色窗口没有可用的水平活动范围。")?;
        let mut r = match action {
            ToyAction::Offer if self.toys.is_none() && self.activity == Idle => {
                ToyRound::laid(ctx.point)
            }
            ToyAction::Nudge { id } => {
                let mut r = self.toys.clone().ok_or("这轮玩具已经收起。")?;
                r.nudge(id, body);
                r
            }
            _ => return Err("等她空闲后再放玩具吧。".into()),
        };
        let bead = r.choose(body).ok_or("附近没有可追的玩具。")?;
        if self.motion.is_some() {
            self.record_motion(ctx.point, MotionOutcome::Cancelled, clock.now);
        }
        r.target = bead.id;
        r.phase = PlayPhase::Approaching;
        r.rest_until = 0;
        self.last_decision = None;
        self.authorize_goal(
            StrollGoal {
                point: ToyRound::dock(bead, ctx.point, body, span_x),
                prompt: "轻快地走到玩具旁".into(),
                urgency: 0.48,
                gaze: None,
                mood: None,
            },
            DecisionSource::Offline,
            clock,
        );
        self.toys = Some(r);
        if matches!(action, ToyAction::Offer) {
            self.last_play_at = Some(clock.now);
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn clk(t: u64) -> Clock {
        Clock {
            now: t,
            hour: 14,
            within_hour: 0,
            lively: true,
            chibi: true,
            can_read: true,
            can_put_book: false,
            busy: false,
            can_stroll: Some(true),
        }
    }
    fn ctx(x: f64, y: f64) -> AutonomyContext {
        AutonomyContext {
            point: [x, y],
            visible: true,
            allow_motion: true,
            attention: crate::autonomy::Attention::Free,
            fullscreen: false,
            category: None,
            pointer: None,
        }
    }
    fn natural_nap(mut l: Life, start: u64, c: AutonomyContext) -> (Life, u64) {
        l.desktop_menu("nap", None, c, clk(start)).unwrap();
        let due = l.snapshot().next_at;
        assert!((120..=240).contains(&(due - start)));
        l.autonomy_poll(c, clk(due));
        assert_eq!(l.posture(), "idle");
        assert!(l.snapshot().recent_events.iter().any(|x| x == "睡醒了"));
        (l, due)
    }
    #[test]
    fn only_a_current_undisturbed_rested_visit_can_release_one_bubble() {
        use std::time::{Duration, Instant};
        let now = Instant::now();
        let lease = || {
            let mut v = BubbleOpportunity::Walking(9);
            assert!(!v.take(9, true, 70, now));
            v.arrive(9, 10, true, now);
            v
        };
        let mut v=lease();
        assert!(!v.take(10,true,70,now+Duration::from_millis(2999)));
        assert!(v.take(10,true,70,now+Duration::from_secs(3)));
        assert!(!v.take(10,true,70,now+Duration::from_secs(4)));
        for (revision, allowed, energy, seconds) in [(10,false,74,1),(10,true,69,3),(10,true,70,9),(11,true,70,3)] {
            let mut x=lease();
            assert!(!x.take(revision,allowed,energy,now+Duration::from_secs(seconds)));
            assert!(!x.take(10,true,72,now+Duration::from_secs(5)),"a lost opportunity returned");
        }
        for (walk, beside) in [(8,true),(9,false)] {
            let mut x=BubbleOpportunity::Walking(9);
            x.arrive(walk,10,beside,now);
            assert!(!x.take(10,true,72,now+Duration::from_secs(3)));
        }
        let mut restarted=BubbleOpportunity::default();
        restarted.arrive(9,10,true,now);
        assert!(!restarted.take(10,true,72,now+Duration::from_secs(3)));
    }
    #[test]
    fn the_same_observed_nap_can_yield_play_or_leave_normal_choices_open() {
        let start = 1_000_000;
        let c = ctx(0.409, 0.55);
        let base = Life::new(start - 32);
        let (mut rested, at) = natural_nap(base.clone(), start, c);
        assert!(rested.consider_own_play(Some(3.0), c, clk(at), 45, true));
        let r = rested.toys.as_ref().unwrap();
        assert_eq!((r.target, r.initiator), (ToyId::Coral, PlayInitiator::Aqua));
        let mut low = base.clone();
        low.energy_ticks = 48 * ENERGY_UNIT;
        let (mut tired, at) = natural_nap(low, start, c);
        assert!(tired.energy() < 60);
        assert!(!tired.consider_own_play(Some(3.0), c, clk(at), 45, true));
        let mut exercised = base.clone();
        let goal = StrollGoal {
            point: [0.48, 0.55],
            prompt: "散步".into(),
            gaze: None,
            mood: None,
            urgency: 0.5,
        };
        exercised
            .desktop_menu("stroll", Some(goal.clone()), c, clk(start - 22))
            .unwrap();
        exercised
            .motion_receipt(
                exercised.revision(),
                goal.point,
                MotionOutcome::Arrived,
                clk(start - 18),
            )
            .unwrap();
        let (mut exercised, at) = natural_nap(exercised, start, c);
        assert!(!exercised.consider_own_play(Some(3.0), c, clk(at), 50, true));
        assert!(exercised.toys.is_none() && exercised.autonomy_eligible(clk(at)));
        for reason in [
            "focus",
            "hidden",
            "locked",
            "fullscreen",
            "quiet",
            "night",
            "busy",
            "pointer",
            "short_watch",
            "recent_contact",
            "expired",
        ] {
            let (mut l, at) = natural_nap(base.clone(), start, c);
            let mut view = c;
            let mut clock = clk(at);
            let mut seen = 45;
            let mut quiet = true;
            match reason {
                "focus" => view.attention = crate::autonomy::Attention::Focused,
                "hidden" => view.visible = false,
                "locked" => view.allow_motion = false,
                "fullscreen" => view.fullscreen = true,
                "quiet" => clock.lively = false,
                "night" => clock.hour = 1,
                "busy" => clock.busy = true,
                "pointer" => view.pointer = Some(crate::autonomy::PointerCue::Nearby),
                "short_watch" => seen = 44,
                "recent_contact" => quiet = false,
                "expired" => clock.now += 6,
                _ => unreachable!(),
            }
            assert!(!l.consider_own_play(Some(3.0), view, clock, seen, quiet), "{reason}");
            assert!(
                !l.consider_own_play(Some(3.0), c, clk(at + 1), 50, true),
                "retried consumed wake: {reason}"
            );
        }
        let mut early = base;
        early.desktop_menu("nap", None, c, clk(start)).unwrap();
        early
            .desktop_menu("idle", None, c, clk(start + 60))
            .unwrap();
        assert!(!early.consider_own_play(Some(3.0), c, clk(start + 60), 60, true));
    }
    #[test]
    fn interruption_and_restart_cannot_replay_play_but_owner_keeps_their_controls() {
        let c = ctx(0.34, 0.65);
        let start = 1_000_000;
        let (mut l, t) = natural_nap(Life::new(start - 1), start, c);
        let mut disconnected: Life =
            serde_json::from_value(serde_json::to_value(&l).unwrap()).unwrap();
        assert!(!disconnected.consider_own_play(Some(3.0), c, clk(t), 100, true));
        assert!(l.consider_own_play(Some(3.0), c, clk(t), 45, true));
        let old = l.revision();
        l.autonomy_poll(
            AutonomyContext {
                attention: crate::autonomy::Attention::Focused,
                ..c
            },
            clk(t + 1),
        );
        assert!(l.toys.is_none() && l.motion.is_none());
        assert!(l
            .motion_receipt(old, [0.305, 0.65], MotionOutcome::Arrived, clk(t + 2))
            .is_err());
        let saved: Life = serde_json::from_value(serde_json::to_value(&l).unwrap()).unwrap();
        let (mut after, at) = natural_nap(saved, t + 12 * 60, c);
        assert!(
            !after.consider_own_play(Some(3.0), c, clk(at), 115, true),
            "persistent cooldown"
        );
        after
            .toy_action(3.0, after.revision(), ToyAction::Offer, c, clk(at))
            .unwrap();
        assert_eq!(after.toys.as_ref().unwrap().initiator, PlayInitiator::Owner);
        after.autonomy_poll(
            AutonomyContext {
                attention: crate::autonomy::Attention::Focused,
                ..c
            },
            clk(at + 1),
        );
        assert!(
            after.toys.is_some(),
            "user-directed play keeps the existing behavior"
        );
        after
            .toy_action(3.0, after.revision(), ToyAction::PutAway, c, clk(at + 2))
            .unwrap();
        let (mut later, new_time) = natural_nap(after, at + 46 * 60, c);
        assert!(
            later.consider_own_play(Some(3.0), c, clk(new_time), 45, true),
            "a genuinely new eligible wake can play"
        );
        later
            .desktop_menu("sit", None, c, clk(new_time + 1))
            .unwrap();
        assert!(later.toys.is_none() && later.motion.is_none() && later.posture() == "sit");
    }

    #[test]
    fn choices_follow_geometry_across_unseen_patches_not_ids_or_array_order() {
        for (x, y, id) in [
            (0.34, 0.61, ToyId::Pearl),
            (0.409, 0.61, ToyId::Coral),
            (0.84, 0.77, ToyId::Pearl),
            (0.971, 0.49, ToyId::Coral),
            (0.959, 0.49, ToyId::Coral),
        ] {
            let mut r = ToyRound::laid([x, y]);
            let bead = r.choose([x, y]).unwrap();
            assert_eq!(bead.id, id);
            r.beads.swap(0, 1);
            assert_eq!(r.choose([x, y]), Some(bead));
        }
    }
    #[test]
    fn same_fixed_pearl_is_approached_from_opposite_sides_without_moving_either_object() {
        for span in [0.75,1.67,3.4,8.0] {
            let r = ToyRound::laid([0.34,0.61]); let pearl = r.beads[0];
            for side in [-1.,1.] {
                let at = [pearl.point[0]+0.08/span - side*0.052,pearl.point[1]];
                let body = ToyRound::body_in_prop_space(at,span).unwrap();
                assert_eq!(r.choose(body),Some(pearl));
                let dock = ToyRound::dock(pearl,at,body,span);
                let dx=(pearl.point[0]-ToyRound::body_in_prop_space(dock,span).unwrap()[0])*span;
                assert!(dx*side>0. && dx.abs()<=0.150001);
                assert!((dock[0]-at[0])*side>0.);
                assert_eq!(r.beads[0].point,pearl.point);
            }
        }
        for bad in [0.,-1.,f64::NAN] {assert!(ToyRound::body_in_prop_space([0.5,0.6],bad).is_none());}
    }
    #[test]
    fn target_move_invalidates_old_receipt_and_does_not_fake_arrival() {
        let mut life = Life::new(100);
        let c = ctx(0.34, 0.61);
        life.toy_action(3.0, life.revision(), ToyAction::Offer, c, clk(100))
            .unwrap();
        let first = life.snapshot();
        let pearl = first.motion.unwrap().point;
        assert_eq!(first.toys.unwrap().target, ToyId::Pearl);
        life.toy_action(
            3.0,
            first.revision,
            ToyAction::Nudge { id: ToyId::Pearl },
            c,
            clk(102),
        )
        .unwrap();
        let next = life.snapshot();
        let coral = next.motion.unwrap().point;
        assert_ne!(pearl, coral);
        assert_eq!(next.toys.unwrap().target, ToyId::Coral);
        assert!(life
            .motion_receipt(first.revision, pearl, MotionOutcome::Arrived, clk(103))
            .is_err());
        assert!(life
            .motion_receipt(next.revision, pearl, MotionOutcome::Arrived, clk(103))
            .is_err());
        assert!(life
            .toy_action(3.0, first.revision, ToyAction::PutAway, c, clk(103))
            .is_err());
        assert_eq!(life.toys.as_ref().unwrap().phase, PlayPhase::Approaching);
        life.motion_receipt(next.revision, coral, MotionOutcome::Arrived, clk(104))
            .unwrap();
        assert_eq!(life.toys.as_ref().unwrap().phase, PlayPhase::Beside);
        assert!(life.motion.is_none());
        assert_eq!(life.posture(), "idle");
        life.autonomy_poll(c, clk(129));
        assert!(life.toys.is_none());
    }
    #[test]
    fn actual_stop_permissions_and_save_do_not_resurrect_a_target() {
        let c = ctx(0.34, 0.61);
        let mut life = Life::new(100);
        let unavailable = AutonomyContext {
            allow_motion: false,
            ..c
        };
        assert!(life
            .toy_action(3.0, life.revision(), ToyAction::Offer, unavailable, clk(100))
            .is_err());
        life.toy_action(3.0, life.revision(), ToyAction::Offer, c, clk(100))
            .unwrap();
        let current = life.revision();
        let mut loaded: Life =
            serde_json::from_value(serde_json::to_value(&life).unwrap()).unwrap();
        loaded.recover_desktop(clk(101));
        assert!(loaded.toys.is_none() && loaded.motion.is_none());
        assert_ne!(loaded.revision(), current);
        assert!(!life.autonomy_eligible(clk(101)));
        life.cancel_autonomous_motion(clk(101));
        assert!(life.toys.is_none() && life.motion.is_none());
        assert!(life
            .toy_action(3.0, current, ToyAction::Nudge { id: ToyId::Pearl }, c, clk(102))
            .is_err());
        life.toy_action(3.0, life.revision(), ToyAction::Offer, c, clk(102))
            .unwrap();
        life.autonomy_poll(unavailable, clk(103));
        assert!(life.toys.is_none() && life.motion.is_none());
        life.toy_action(3.0, life.revision(), ToyAction::Offer, c, clk(104))
            .unwrap();
        life.autonomy_poll(
            AutonomyContext {
                fullscreen: true,
                ..c
            },
            clk(105),
        );
        assert!(life.toys.is_none() && life.motion.is_none());
    }
}
