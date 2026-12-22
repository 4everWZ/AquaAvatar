//! Two generated props in the current, authorized desktop workspace. Life owns
//! the objects; a renderer cannot acknowledge a visit by supplying a position.
use super::*;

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
            rest_until: 0,
        }
    }
    fn choose(&self, at: [f64; 2]) -> Option<Bead> {
        self.beads
            .iter()
            .filter(|b| {
                let d = distance(at, b.point);
                valid_point(b.point) && d > MOTION_ARRIVAL_TOLERANCE && d <= 0.35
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
    pub(super) fn beside_expired(&self, now: u64) -> bool {
        self.phase == PlayPhase::Beside && now >= self.rest_until
    }
}
impl Life {
    pub(crate) fn toy_action(
        &mut self,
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
        let mut r = match action {
            ToyAction::Offer if self.toys.is_none() && self.activity == Idle => {
                ToyRound::laid(ctx.point)
            }
            ToyAction::Nudge { id } => {
                let mut r = self.toys.clone().ok_or("这轮玩具已经收起。")?;
                r.nudge(id, ctx.point);
                r
            }
            _ => return Err("等她空闲后再放玩具吧。".into()),
        };
        let bead = r.choose(ctx.point).ok_or("附近没有可追的玩具。")?;
        if self.motion.is_some() {
            self.record_motion(ctx.point, MotionOutcome::Cancelled, clock.now);
        }
        r.target = bead.id;
        r.phase = PlayPhase::Approaching;
        r.rest_until = 0;
        self.last_decision = None;
        self.authorize_goal(
            StrollGoal {
                point: bead.point,
                prompt: "轻快地走到玩具旁".into(),
                urgency: 0.48,
                gaze: None,
                mood: None,
            },
            DecisionSource::Offline,
            clock,
        );
        self.toys = Some(r);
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
    #[test]
    fn choices_follow_geometry_across_unseen_patches_not_ids_or_array_order() {
        for (x, y, id) in [
            (0.34, 0.61, ToyId::Pearl),
            (0.409, 0.61, ToyId::Coral),
            (0.84, 0.77, ToyId::Pearl),
            (0.971, 0.49, ToyId::Coral),
            (0.959, 0.49, ToyId::Pearl),
        ] {
            let mut r = ToyRound::laid([x, y]);
            let bead = r.choose([x, y]).unwrap();
            assert_eq!(bead.id, id);
            r.beads.swap(0, 1);
            assert_eq!(r.choose([x, y]), Some(bead));
        }
    }
    #[test]
    fn target_move_invalidates_old_receipt_and_does_not_fake_arrival() {
        let mut life = Life::new(100);
        let c = ctx(0.34, 0.61);
        life.toy_action(life.revision(), ToyAction::Offer, c, clk(100))
            .unwrap();
        let first = life.snapshot();
        let pearl = first.motion.unwrap().point;
        assert_eq!(first.toys.unwrap().target, ToyId::Pearl);
        life.toy_action(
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
            .toy_action(first.revision, ToyAction::PutAway, c, clk(103))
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
            .toy_action(life.revision(), ToyAction::Offer, unavailable, clk(100))
            .is_err());
        life.toy_action(life.revision(), ToyAction::Offer, c, clk(100))
            .unwrap();
        let current = life.revision();
        let mut loaded: Life = serde_json::from_value(serde_json::to_value(&life).unwrap()).unwrap();
        loaded.recover_desktop(clk(101));
        assert!(loaded.toys.is_none() && loaded.motion.is_none());
        assert_ne!(loaded.revision(), current);
        assert!(!life.autonomy_eligible(clk(101)));
        life.cancel_autonomous_motion(clk(101));
        assert!(life.toys.is_none() && life.motion.is_none());
        assert!(life
            .toy_action(current, ToyAction::Nudge { id: ToyId::Pearl }, c, clk(102))
            .is_err());
        life.toy_action(life.revision(), ToyAction::Offer, c, clk(102))
            .unwrap();
        life.autonomy_poll(unavailable, clk(103));
        assert!(life.toys.is_none() && life.motion.is_none());
        life.toy_action(life.revision(), ToyAction::Offer, c, clk(104))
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
