use super::*;

#[test]
fn a_private_tail_is_one_lease_per_activity_and_cooldown() {
    use crate::autonomy::Attention;
    let c=AutonomyContext {point:[0.4,0.8],visible:true,allow_motion:true,attention:Attention::Free,fullscreen:false,category:None,pointer:None};
    let mut life=Life::new(100);
    let clock=Clock {lively:true,..at(124,14)};
    assert!(!life.consider_own_tail(c,clock,90)); // standing still alone need never trigger a gesture
    life.recent_motion.push(MotionRecord { point:c.point, target:c.point, outcome:MotionOutcome::Blocked, at:Some(99) });
    assert!(!life.consider_own_tail(c,clock,24));
    life.recent_motion.last_mut().unwrap().outcome=MotionOutcome::Arrived;
    assert!(!life.consider_own_tail(AutonomyContext {point:[0.7,0.8],..c},clock,24));
    assert!(!life.consider_own_tail(c,Clock {now:300,..clock},24)); // an old arrival is not a new reason
    assert!(!life.consider_own_tail(c,clock,23));
    assert!(!life.consider_own_tail(AutonomyContext {attention:Attention::Focused,..c},clock,24));
    assert!(!life.consider_own_tail(AutonomyContext {fullscreen:true,..c},clock,24));
    assert!(!life.consider_own_tail(AutonomyContext {allow_motion:false,..c},clock,24));
    assert!(!life.consider_own_tail(c,Clock {busy:true,..clock},24));
    assert!(life.consider_own_tail(c,clock,24));
    let chosen=life.snapshot();
    assert!(chosen.tail_private && chosen.tail_serial==Some(1) && chosen.tail_until==Some(126));
    assert_eq!(chosen.tail.unwrap().lift,0.008);
    assert!(!life.consider_own_tail(c,clock,24));
    life.cancel_private_tail();
    assert!(life.snapshot().tail.is_none());
    assert!(!life.consider_own_tail(c,Clock {now:130,..clock},30));
    let mut resumed:Life=serde_json::from_str(&serde_json::to_string(&life).unwrap()).unwrap();
    assert!(resumed.snapshot().tail_serial.is_none());
    assert!(!resumed.consider_own_tail(c,Clock {now:200,..clock},30));
    life.autonomy_poll(c,Clock {now:126,..clock});
    assert!(life.snapshot().tail.is_none());
}

#[test]
fn tail_directive_does_not_replace_or_renew_navigation_and_cannot_resume_after_restart() {
    use crate::autonomy::{Attention, TailIntent};
    let mut life = Life::new(100);
    let context = AutonomyContext {
        point: [0.2, 0.8], visible: true, allow_motion: true,
        attention: Attention::Free, fullscreen: false, category: None,
        pointer: Some(crate::autonomy::PointerCue::Nearby),
    };
    let pose = Decision::Tail(TailIntent { lift: 0.6, extension: 0.2, curl: -0.7, pointer: true, seconds: 3 });
    let lost = AutonomyContext { pointer: None, ..context };
    assert!(life.apply_autonomy(pose.clone(), DecisionSource::Jetson, lost, at(100, 14)).is_err());
    life.apply_autonomy(pose.clone(), DecisionSource::Jetson, context, at(100, 14)).unwrap();
    assert!(life.snapshot().tail.is_some() && life.snapshot().motion.is_none());
    let mut interrupted = life.clone();
    interrupted.autonomy_poll(lost, at(101, 14));
    assert!(interrupted.snapshot().tail.is_none());
    let reloaded: Life = serde_json::from_str(&serde_json::to_string(&life).unwrap()).unwrap();
    assert!(reloaded.snapshot().tail.is_none());
    life.autonomy_poll(context, at(103, 14));
    assert!(life.snapshot().tail.is_none());
    let goal = StrollGoal { point: [0.9, 0.4], prompt: "走".into(), urgency: 0.6, gaze: None, mood: None };
    life.apply_autonomy(Decision::Move(goal.clone()), DecisionSource::Jetson, context, at(104, 14)).unwrap();
    let before = life.snapshot();
    life.apply_autonomy(pose, DecisionSource::Jetson, context, at(105, 14)).unwrap();
    assert_eq!(life.revision(), before.revision);
    assert_eq!(life.snapshot().next_at, before.next_at);
    assert_eq!(life.snapshot().motion, Some(goal));
    life.cancel_autonomous_motion(at(106, 14));
    assert!(life.snapshot().tail.is_none());
}

#[test]
fn autonomous_receipts_match_the_navigation_arrival_tolerance() {
    use crate::autonomy::Attention;
    let mut life = Life::new(100);
    let context = AutonomyContext {
        point: [0.2, 0.8], visible: true, allow_motion: true,
        attention: Attention::Free, fullscreen: false, category: None, pointer: None,
    };
    let decision = |point| Decision::Move(StrollGoal {
        point, prompt: "看看".into(), urgency: 0.4, gaze: None, mood: None,
    });
    // A new destination already within arrival tolerance cannot represent
    // a successfully completed, visibly different movement.
    life.apply_autonomy(decision([0.215, 0.8]), DecisionSource::Jetson, context, at(100, 14)).unwrap();
    assert!(life.snapshot().motion.is_none());
    life.apply_autonomy(decision([0.0, 0.5]), DecisionSource::Jetson, context, at(100, 14)).unwrap();
    let revision = life.revision();
    let before = life.clone();
    for point in [[0.021, 0.5], [0.03, 0.5], [0.015, 0.515], context.point] {
        assert!(life.motion_receipt(revision, point, MotionOutcome::Arrived, at(101, 14)).is_err());
        assert_eq!(life, before);
    }
    let boundary = [MOTION_ARRIVAL_TOLERANCE, 0.5];
    life.motion_receipt(revision, boundary, MotionOutcome::Arrived, at(101, 14)).unwrap();
    let record = life.snapshot().recent_motion.last().unwrap().clone();
    assert_eq!(record.point, boundary);
    assert_eq!(record.outcome, MotionOutcome::Arrived);
    assert!(life.motion_receipt(revision, boundary, MotionOutcome::Arrived, at(101, 14)).is_err());
    let after = AutonomyContext { point: boundary, ..context };
    life.apply_autonomy(decision([0.8, 0.3]), DecisionSource::Jetson, after, at(110, 14)).unwrap();
    let new_revision = life.revision();
    assert!(life.motion_receipt(revision, [0.8, 0.3], MotionOutcome::Arrived, at(111, 14)).is_err());
    life.motion_receipt(new_revision, boundary, MotionOutcome::Blocked, at(111, 14)).unwrap();
    assert_eq!(life.snapshot().recent_motion.last().unwrap().outcome, MotionOutcome::Blocked);
    assert!(life.valid());
}

#[test]
fn stationary_life_rejects_stop_but_sitting_can_decide_to_move() {
    use crate::autonomy::Attention;
    let clock = at(100, 4);
    let mut life = Life::new(clock.now);
    let context = AutonomyContext {
        point: [0.5, 1.0], visible: true, allow_motion: true,
        attention: Attention::Free, fullscreen: false, category: None, pointer: None,
    };
    let before = life.clone();
    assert!(life.apply_autonomy(Decision::Stop, DecisionSource::Jetson, context, clock).is_err());
    assert_eq!(life, before);
    life.act("menu", "sit", 0, clock).unwrap();
    assert!(life.autonomy_eligible(clock));
    life.apply_autonomy(Decision::Keep, DecisionSource::Jetson, context, clock).unwrap();
    assert_eq!(life.activity, Sit);
    life.apply_autonomy(Decision::Move(StrollGoal {
        point: [0.9, 0.4], prompt: "活动一下".into(), urgency: 0.5, gaze: None, mood: None,
    }), DecisionSource::Jetson, context, clock).unwrap();
    assert_eq!(life.activity, Stroll);
    life.apply_autonomy(Decision::Stop, DecisionSource::Jetson, context, clock).unwrap();
    assert_eq!(life.activity, Idle);
}

#[test]
fn modern_motion_does_not_require_daytime_and_unacknowledged_bedtime_releases() {
    use crate::autonomy::Attention;
    let clock = at(23 * HOUR, 23);
    let mut life = Life::new(clock.now);
    let mut context = AutonomyContext {
        point: [0.5, 1.0], visible: true, allow_motion: true,
        attention: Attention::Free, fullscreen: false, category: None, pointer: None,
    };
    life.autonomy_poll(context, clock);
    assert!(life.autonomy_eligible(clock));
    life.apply_autonomy(Decision::Move(StrollGoal {
        point: [0.6, 0.6], prompt: "游过去".into(), urgency: 0.3,
        gaze: None, mood: Some("curious".into()),
    }), DecisionSource::Jetson, context, clock).unwrap();
    assert!(life.valid());
    let first = life.revision();
    context.visible = false;
    context.point = [0.55, 0.9];
    life.autonomy_poll(context, at(clock.now + 1, 23));
    assert!(!life.stride_allowed(first, clock.now + 1));
    assert_eq!(life.snapshot().recent_motion.last().unwrap().outcome, MotionOutcome::Cancelled);
    assert_eq!(life.snapshot().recent_motion.last().unwrap().point, context.point);
    life.act("invite", "nap", life.revision(), at(clock.now + 2, 23)).unwrap();
    assert!(life.bedtime_pending());
    assert!(!life.autonomy_eligible(at(clock.now + 3, 23)));
    context.visible = true;
    life.autonomy_poll(context, at(clock.now + 2 + HANDOFF_TIMEOUT, 23));
    assert!(!life.bedtime_pending());
    assert_ne!(life.activity, Nap);
    assert!(life.autonomy_eligible(at(clock.now + 2 + HANDOFF_TIMEOUT, 23)));
    assert!(life.valid());
}

#[test]
fn pending_reading_priority_is_released_after_unconfirmed_receipts_expire() {
    use crate::autonomy::Attention;
    let mut life = Life::new(100);
    let context = AutonomyContext {
        point: [0.5, 1.0], visible: true, allow_motion: true,
        attention: Attention::Free, fullscreen: false, category: None, pointer: None,
    };
    life.autonomy_poll(context, at(100, 14));
    let book = life.reading_catalog()[0].key.clone();
    life.reading_action(&ReadingAction::Select { book }, life.revision(), at(100, 14)).unwrap();
    assert!(!life.autonomy_eligible(at(101, 14)));
    life.autonomy_poll(context, at(130, 14));
    // Expired take/seat receipt cannot be credited. The reading scheduler
    // eventually yields the paused attempt to normal life again.
    assert!(life.read_evidence().is_empty());
    for now in (200..=700).step_by(100) {
        life.autonomy_poll(context, at(now, 14));
        if life.autonomy_eligible(at(now, 14)) { return; }
    }
    panic!("expired reading attempt never yielded to life");
}

#[test]
fn turn_life_directive_keeps_confirmed_facts_without_reciting_expired_reading_or_events() {
    use crate::autonomy::Attention;
    let mut life = Life::new(100);
    let context = AutonomyContext { point: [0.5, 1.0], visible: true, allow_motion: true,
        attention: Attention::Free, fullscreen: false, category: None, pointer: None };
    life.desktop_menu("nap", None, context, at(100, 14)).unwrap();
    life.desktop_menu("read", None, context, at(101, 14)).unwrap();
    assert!(life.turn_directive().contains("准备取书"));
    life.pause_reading(102);
    assert!(life.directive().contains("保留书签"));
    assert!(life.directive().contains("过去的生活记录"));
    assert!(!life.turn_directive().contains("书签"));
    assert!(!life.turn_directive().contains("过去的生活记录"));
    assert!(life.read_evidence().is_empty());
}

fn at(now: u64, hour: u16) -> Clock {
    Clock {
        now,
        hour,
        within_hour: 0,
        lively: false,
        chibi: true,
        can_read: true,
        can_put_book: false,
        busy: false,
        can_stroll: None,
    }
}

fn reading(clock: Clock) -> Life {
    let mut life = Life::new(clock.now);
    life.act("menu", "read", 0, clock).unwrap();
    life
}

#[test]
fn restart_before_and_after_placement_preserves_only_acknowledged_events() {
    let clock = Clock {
        can_put_book: true,
        ..at(23 * HOUR, 23)
    };
    let mut life = reading(clock);
    life.act("invite", "nap", life.revision, clock).unwrap();
    life.act("complete", "close_book", life.revision, clock)
        .unwrap();
    let in_hand = life.clone();
    assert_eq!(life.activity, PutBook);
    let partial = Clock {
        can_put_book: false,
        ..clock
    };
    assert!(life
        .act("complete", "put_book", life.revision, partial)
        .is_err());
    assert_eq!(life, in_hand);
    life.act("complete", "put_book", life.revision, clock)
        .unwrap();
    assert_eq!(life.activity, Stand);
    for before in [in_hand, life] {
        let saved = serde_json::to_vec(&before).unwrap();
        let mut restart: Life = serde_json::from_slice(&saved).unwrap();
        restart.recover(at(clock.now + 20, 23));
        if before.activity == PutBook {
            assert_eq!(restart.revision, before.revision + 1);
            assert!(restart
                .act("complete", "put_book", before.revision, clock)
                .is_err());
            assert_eq!(restart.activity, PutBook);
            assert_eq!(restart.snapshot().book, "hand");
        } else {
            assert_eq!(restart, before);
        }
        let morning = at(32 * HOUR, 8);
        restart.recover(morning);
        assert_eq!(restart.snapshot().book, before.snapshot().book);
        assert_eq!(restart.events, before.events);
        assert!(restart.snapshot().pending.is_none());
        assert!(!restart.directive().contains("睡着了"));
        assert!(restart
            .act("complete", before.step(), before.revision, morning)
            .is_err());
        let once = restart.clone();
        restart.recover(morning);
        assert_eq!(restart, once);
        assert!(restart.valid());
    }
}

#[test]
fn a_legacy_stand_does_not_create_a_book_handoff() {
    let clock = at(100, 23);
    let mut life = reading(clock);
    life.act("invite", "nap", life.revision, clock).unwrap();
    life.act("complete", "close_book", life.revision, clock)
        .unwrap();
    let mut old = serde_json::to_value(&life).unwrap();
    old.as_object_mut().unwrap().remove("book_on_sofa");
    old["events"]
        .as_array_mut()
        .unwrap()
        .push(serde_json::json!({"at": 100, "offline": false, "activity": "stand"}));
    let restored: Life = serde_json::from_value(old).unwrap();
    assert!(restored.valid());
    assert_eq!(restored.snapshot().book, "unknown");
    assert!(!restored.directive().contains("书放在沙发边"));
}

#[test]
fn stroll_is_independent_of_the_bedtime_walk() {
    let clock = at(100, 14);
    let mut life = Life::new(clock.now);
    life.act("menu", "stroll", 0, clock).unwrap();
    let moving = life.snapshot();
    assert_eq!(moving.step, "stroll");
    assert_eq!(moving.location, "room");
    assert_eq!(moving.posture, "walk");
    assert_eq!(moving.pending, None);
    assert!(life.directive().contains("散步"));
    assert!(life.stride_allowed(moving.revision, clock.now));
    assert!(!life.stride_allowed(moving.revision - 1, clock.now));
    life.reschedule(true);
    life.poll(at(101, 14));
    assert_eq!(life.snapshot(), moving);
    for source in ["complete", "cancel"] {
        assert!(life.act(source, "walk", moving.revision, clock).is_err());
        let mut ended = life.clone();
        ended.act(source, "stroll", moving.revision, clock).unwrap();
        assert_eq!(ended.activity, Idle);
        assert_eq!(ended.snapshot().pending, None);
        assert!(!ended.directive().contains("就寝"));
        assert!(!ended.stride_allowed(ended.revision, clock.now));
        assert!(ended.act(source, "stroll", moving.revision, clock).is_err());
        assert!(ended.valid());
    }
    life.act("menu", "read", 0, clock).unwrap();
    assert!(life
        .act("complete", "stroll", moving.revision, clock)
        .is_err());
    assert_eq!(life.activity, Read);
    life.act("menu", "stroll", 0, clock).unwrap();
    life.act("invite", "nap", life.revision, clock).unwrap();
    assert_eq!(life.activity, Walk);
    assert!(life.stride_allowed(life.revision, clock.now));
    assert!(life.act("cancel", "stroll", life.revision, clock).is_err());
    assert_eq!(life.snapshot().pending.as_deref(), Some("nap"));
    life.act("complete", "walk", life.revision, clock).unwrap();
    assert_eq!(life.activity, SitBed);
}

#[test]
fn mature_uses_available_daytime_poses_and_goes_directly_from_walk_to_sleep() {
    let idle = Life::new(100);
    let mut replaced = 0;
    for now in 1000..1200 {
        let clock = Clock {
            chibi: false,
            ..at(now, 14)
        };
        let without_reading = idle.choose(Clock {
            can_read: false,
            ..clock
        });
        let with_reading = idle.choose(clock);
        match with_reading {
            Read => {
                assert_eq!(without_reading, Idle);
                replaced += 1;
            }
            Idle | Nap => assert_eq!(without_reading, with_reading),
            other => panic!("unexpected Mature activity {other:?}"),
        }
    }
    assert!(replaced > 0);
    for can_read in [false, true] {
        let mut life = reading(at(100, 23));
        let clock = Clock {
            chibi: false,
            can_read,
            ..at(100, 23)
        };
        life.act("invite", "nap", life.revision, clock).unwrap();
        assert_eq!(life.activity, Walk);
        assert_eq!(life.snapshot().book, "unknown");
        life.act("complete", "walk", life.revision, clock).unwrap();
        assert_eq!(life.activity, Nap);
        assert_eq!(life.snapshot().pending, None);
    }
}

#[test]
fn only_chibi_starts_sitting_and_eating_but_form_changes_keep_current_activity() {
    let clock = at(100, 14);
    let mature = Clock {
        chibi: false,
        ..clock
    };
    for value in ["sit", "eat"] {
        let mut life = Life::new(clock.now);
        assert!(life.act("menu", value, 0, mature).is_err());
        life.act("menu", value, 0, clock).unwrap();
        let before = life.snapshot();
        assert_eq!(before.posture, value);
        life.poll(mature);
        assert!(life.act("menu", value, 0, mature).is_err());
        life.poll(clock);
        assert_eq!(life.snapshot(), before);
    }
}

#[test]
fn chibi_walks_more_often_and_has_two_extra_daytime_activities() {
    let life = Life::new(100);
    for lively in [false, true] {
        let mut extra = 0;
        for now in 1000..1200 {
            let clock = Clock {
                can_stroll: Some(true),
                lively,
                ..at(now, 14)
            };
            let mature = life.choose(Clock {
                chibi: false,
                ..clock
            });
            let chibi = life.choose(clock);
            match chibi {
                Sit | Eat => assert_eq!(mature, Idle),
                Stroll if mature == Idle => extra += 1,
                other => assert_eq!(mature, other),
            }
        }
        assert!(extra > 0);
    }
}

#[test]
fn only_available_daytime_idle_slots_can_become_strolls() {
    let mut walks = [0, 0];
    for lively in [false, true] {
        for now in 1000..1100 {
            let clock = Clock {
                can_stroll: Some(true),
                lively,
                ..at(now, 14)
            };
            let mut ordinary = Life::new(100);
            ordinary.poll(Clock {
                can_stroll: Some(false),
                ..clock
            });
            let mut enabled = Life::new(100);
            enabled.poll(clock);
            if enabled.activity != Stroll {
                assert_eq!(enabled, ordinary);
                continue;
            }
            walks[usize::from(lively)] += 1;
            assert_eq!(ordinary.activity, Sit);
            assert_eq!(enabled.snapshot().pending, None);
            let mut busy = Life::new(100);
            busy.poll(Clock {
                busy: true,
                ..clock
            });
            assert_eq!(busy.activity, Idle);
            let mut night = Life::new(100);
            night.poll(Clock { hour: 23, ..clock });
            assert_eq!(night.activity, Walk);
            let mut tired = Life::new(100);
            tired.energy_ticks = 19 * ENERGY_UNIT;
            tired.poll(clock);
            assert_eq!(tired.activity, Walk);
        }
    }
    assert!(walks[0] > 0 && walks[1] > walks[0]);
}

#[test]
fn interrupted_strolls_cannot_replay_or_block_offline_sleep() {
    let clock = at(22 * HOUR, 22);
    let mut life = Life::new(clock.now);
    life.act("menu", "stroll", 0, clock).unwrap();
    assert!(life.valid());
    for interrupt in [
        Clock {
            can_stroll: Some(false),
            ..clock
        },
        Clock {
            busy: true,
            ..at(life.next_at, 22)
        },
    ] {
        let mut stopped = life.clone();
        stopped.poll(interrupt);
        assert_eq!(stopped.activity, Idle);
        assert_eq!(stopped.outcome, Outcome::Cancelled);
        assert!(!stopped.stride_allowed(life.revision, clock.now));
    }
    let mut restored: Life =
        serde_json::from_slice(&serde_json::to_vec(&life).unwrap()).unwrap();
    restored.recover(at(clock.now + 1, 22));
    assert_eq!(restored.activity, Idle);
    assert!(restored.revision > life.revision);
    let morning = at(32 * HOUR, 8);
    life.recover(morning);
    assert_eq!(life.activity, Idle);
    assert_eq!(life.events.iter().filter(|e| e.offline).count(), 2);
    assert!(life.energy() > 70);
    assert!(life.valid());
}

#[test]
fn shared_bedtime_contract_tracks_only_confirmed_steps() {
    let fixture: serde_json::Value =
        serde_json::from_str(include_str!("../../contracts/bedtime.json")).unwrap();
    assert_eq!(fixture["schemaVersion"], 2);
    let steps = fixture["steps"].as_array().unwrap();
    assert_eq!(steps.last().unwrap()["id"], "nap");
    for step in steps {
        assert!(step.get("clip").is_none() && step.get("durationMs").is_none());
    }
    let clock = Clock {
        can_put_book: true,
        ..at(23 * HOUR, 23)
    };
    let mut life = reading(clock);
    for row in steps {
        let snapshot = life.snapshot();
        let id = if snapshot.step == "stable" {
            &snapshot.posture
        } else {
            &snapshot.step
        };
        assert_eq!(id, row["id"].as_str().unwrap());
        assert_eq!(snapshot.posture, row["posture"]);
        assert_eq!(snapshot.location, row["location"]);
        assert_eq!(
            snapshot.book,
            if snapshot.posture == "read" {
                "hand"
            } else {
                "sofa"
            }
        );
        assert_eq!(life.directive().contains("睡着了"), id == "nap");
        if id == "nap" {
            break;
        }
        if id == "read" {
            life.act("invite", "nap", snapshot.revision, clock).unwrap();
        } else {
            assert_eq!(snapshot.pending.as_deref(), Some("nap"));
            life.act("complete", id, snapshot.revision, clock).unwrap();
            assert!(life.act("complete", id, snapshot.revision, clock).is_err());
        }
        assert!(life.valid());
    }
    assert_eq!(life.activity, Nap);
    assert_eq!(life.snapshot().pending, None);
    assert_eq!(
        life.events.iter().filter(|e| e.activity == PutBook).count(),
        1
    );
    assert_eq!(life.events.iter().filter(|e| e.activity == Nap).count(), 1);
}

#[test]
fn awake_reader_defers_until_chat_finishes_and_declines_when_rested() {
    let clock = at(100, 14);
    let mut life = reading(clock);
    life.act("invite", "nap", life.revision, clock).unwrap();
    assert_eq!(life.step(), "deferred");
    assert_eq!(life.posture(), "read");
    let due = at(life.next_at, 14);
    life.poll(Clock { busy: true, ..due });
    assert_eq!(life.step(), "deferred");
    life.poll(due);
    assert_eq!(life.activity, CloseBook);
    assert!(life.act("autonomous", "idle", life.revision, due).is_err());
    let mut rested = reading(clock);
    rested.energy_ticks = 95 * ENERGY_UNIT;
    rested.act("invite", "nap", rested.revision, clock).unwrap();
    assert_eq!(rested.snapshot().outcome, "declined");
    assert_eq!(rested.posture(), "read");
    assert_eq!(rested.snapshot().pending, None);
    assert!(!rested.directive().contains("睡着了"));
}

#[test]
fn cancellation_preserves_position_and_rejects_late_completions() {
    let clock = Clock {
        can_put_book: true,
        ..at(100, 23)
    };
    let mut life = reading(clock);
    life.act("invite", "nap", life.revision, clock).unwrap();
    while let Some(next) = life.activity.next() {
        let mut interrupted = life.clone();
        let frame = life.snapshot();
        interrupted
            .act("cancel", "", frame.revision, clock)
            .unwrap();
        assert_eq!(interrupted.snapshot().location, frame.location);
        assert_eq!(interrupted.snapshot().pending, None);
        assert_eq!(interrupted.snapshot().book, frame.book);
        assert_eq!(interrupted.snapshot().recent_events, frame.recent_events);
        assert_eq!(
            interrupted.directive().contains("书在沙发边"),
            frame.book == "sofa"
        );
        assert_eq!(
            interrupted.directive().contains("书还在手里"),
            frame.book == "hand"
        );
        assert!(!interrupted.directive().contains("睡着了"));
        assert!(interrupted
            .act("complete", &frame.step, frame.revision, clock)
            .is_err());
        assert!(interrupted
            .act("invite", "nap", frame.revision, clock)
            .is_err());
        assert!(interrupted.act("menu", "speaking", 0, clock).is_err());
        assert_ne!(interrupted.activity, Nap);
        life.act("complete", &frame.step, frame.revision, clock)
            .unwrap();
        assert_eq!(life.activity, next);
    }
}

#[test]
fn offline_life_bounded_idempotent_and_separate_from_live_events() {
    let mut life = reading(at(22 * HOUR, 22));
    let morning = at(32 * HOUR, 8);
    life.recover(morning);
    assert_eq!(life.activity, Idle);
    assert!(life.energy() > 70);
    assert_eq!(life.events.iter().filter(|e| e.offline).count(), 2);
    assert!(life.directive().contains("离线推演"));
    let mut restored: Life =
        serde_json::from_slice(&serde_json::to_vec(&life).unwrap()).unwrap();
    restored.recover(morning);
    restored.recover(at(22 * HOUR, 22));
    restored.recover(morning);
    assert_eq!(restored, life);
    restored.recover(at(500 * 24 * HOUR + 8 * HOUR, 8));
    assert!(restored.events.len() <= life.events.len() + 2);
    assert!(restored.valid());
    assert_eq!(restored.activity, Idle);
}

#[test]
fn quiet_and_lively_schedule_once_and_wait_for_acknowledgements() {
    for lively in [false, true] {
        let mut life = Life::new(100);
        life.stagger(1);
        life.reschedule(lively);
        let mut clock = Clock {
            lively,
            ..at(100, 15)
        };
        let first = life.clone();
        for _ in 0..30 {
            life.poll(clock);
        }
        assert_eq!(life, first);
        clock.now += if lively { 30 } else { 90 };
        life.poll(clock);
        assert_ne!(life.activity, Idle);
        let stable = life.clone();
        for _ in 0..30 {
            life.poll(clock);
        }
        assert_eq!(life, stable);
        life.act("menu", "read", 0, clock).unwrap();
        clock.hour = 23;
        clock.now = life.next_at;
        life.poll(clock);
        assert_eq!(life.activity, CloseBook);
        clock.now += 60;
        life.poll(clock);
        assert_eq!(life.activity, CloseBook);
    }
}

#[test]
fn mode_changes_preserve_plans_and_short_restarts_resume_the_current_step() {
    let clock = at(5 * HOUR, 11);
    let mut life = reading(clock);
    life.act("invite", "nap", life.revision, clock).unwrap();
    let deferred = life.clone();
    life.reschedule(true);
    assert_eq!(life, deferred);
    life.poll(at(life.next_at, 11));
    life.act(
        "complete",
        "close_book",
        life.revision,
        at(clock.now + 21, 11),
    )
    .unwrap();
    life.act("complete", "stand", life.revision, at(clock.now + 22, 11))
        .unwrap();
    let mut resumed: Life =
        serde_json::from_slice(&serde_json::to_vec(&life).unwrap()).unwrap();
    resumed.poll(at(clock.now + 25, 11));
    assert_eq!(resumed, life);
    assert_eq!(resumed.activity, Walk);
    let mut hidden = resumed.clone();
    hidden.poll(at(clock.now + 5 * HOUR, 16));
    assert_eq!(hidden.activity, Walk);
    assert_eq!(hidden.revision, life.revision);
    resumed.recover(at(clock.now + 5 * HOUR, 16));
    assert_eq!(resumed.activity, Idle);
    assert!(!resumed.events.iter().any(|e| e.activity == Nap));
    assert!(resumed
        .act(
            "complete",
            "walk",
            life.revision,
            at(clock.now + 5 * HOUR, 16)
        )
        .is_err());
    assert_eq!(resumed.snapshot().book, "unknown");
    assert!(!resumed.directive().contains("书放在沙发边"));
}


#[test]
fn desktop_night_is_awake_until_real_nap_and_wakes_on_schedule() {
    let night=at(100,23);
    let mut life=Life::new(100);
    assert!(!life.open_desktop(night));
    for now in 101..=400 {
        life.poll_desktop(Clock {now,..night});
        assert!(!life.activity.resting(), "normal launch: {now}");
    }
    life.energy_ticks=60*ENERGY_UNIT;
    life.settled_at=400;
    for now in 401..=1000 {
        life.poll_desktop(Clock {now,..night});
        assert!(!life.activity.resting(), "night alone is not fatigue: {now}");
    }
    life.change(DesktopNap,Outcome::Accepted,Clock {now:1001,..night},false);
    let due=life.next_at;
    assert!((120..=240).contains(&(due-1001)));
    life.poll_desktop(Clock {now:due-1,..night});
    assert_eq!(life.activity,DesktopNap);
    life.poll_desktop(Clock {now:due,..night});
    assert_eq!(life.activity,Idle);
    life.energy_ticks=1;
    for now in due+1..due+DESKTOP_AWAKE_GRACE {
        life.poll_desktop(Clock {now,..night});
        assert!(!life.activity.resting(), "avoid immediate re-nap");
    }
}

#[test]
fn desktop_saved_nap_wakes_at_open_even_when_not_due_and_still_night() {
    let night=at(100,23);
    for gap in [12,600,4000] {
        let mut previous=Life::new(100);
        // Old saved record used a fixed 15 minute interval.
        previous.change(DesktopNap,Outcome::Accepted,night,false);
        previous.next_at=100+900;
        let mut life:Life=serde_json::from_str(&serde_json::to_string(&previous).unwrap()).unwrap();
        let opened=Clock {now:100+gap,..night};
        assert!(life.open_desktop(opened));
        life.recover_desktop(opened);
        assert_eq!(life.activity,Idle);
        assert!(life.snapshot().pending.is_none());
        assert!(life.desktop_awake_until>=opened.now+DESKTOP_AWAKE_GRACE);
        life.poll_desktop(opened);
        assert_eq!(life.activity,Idle);
    }
}

#[test]
fn desktop_engaged_wake_and_grace_leave_awake_activities_untouched() {
    let night=at(100,23);
    let mut life=Life::new(100);
    life.change(DesktopNap,Outcome::Accepted,night,false);
    life.poll_desktop(Clock {now:101,busy:true,..night});
    assert_eq!(life.activity,Idle);
    life.change(DesktopSit,Outcome::Accepted,Clock{now:110,..night},false);
    let rev=life.revision;
    assert!(!life.desktop_user_awake(Clock {now:111,..night}));
    assert_eq!(life.activity,DesktopSit);
    assert_eq!(life.revision,rev);
    life.change(DesktopNap,Outcome::Accepted,Clock{now:112,..night},false);
    assert!(life.desktop_user_awake(Clock {now:113,..night}));
    assert_eq!(life.activity,Idle);
    assert!(life.desktop_awake_until>=113+DESKTOP_AWAKE_GRACE);
    assert!(!life.desktop_user_awake(Clock {now:113,..night}));
}

#[test]
fn standing_reading_requires_desktop_preparation_and_current_unexpired_permission() {
    use crate::autonomy::Attention;
    let context = AutonomyContext { point: [0.5, 0.35], visible: true, allow_motion: true,
        attention: Attention::Free, fullscreen: false, category: None, pointer: None };
    let begin = ReadingAction::BeginReading { support: ReadingSupport::Standing };
    let mut life = Life::new(100);
    life.desktop_menu("read", None, context, at(101, 14)).unwrap();
    let chosen = life.snapshot();
    assert_eq!(chosen.reading.as_ref().unwrap().phase, ReadingPhase::AwaitingBook);
    assert!(life.reading_action(&begin, chosen.revision, at(102, 14)).is_err());
    life.reading_action(&ReadingAction::TakeBook, chosen.revision, at(102, 14)).unwrap();
    let hand = life.snapshot();
    assert_eq!(hand.reading.as_ref().unwrap().phase, ReadingPhase::AwaitingSeat);
    assert!(life.turn_directive().contains("已取书，等待稳定阅读"));
    assert!(!life.turn_directive().contains("坐下"));
    assert!(life.reading_action(&begin, chosen.revision, at(103, 14)).is_err());
    assert!(life.reading_action(&begin, hand.revision, at(101, 14)).is_err());
    assert!(life.reading_action(&begin, hand.revision, Clock { can_read: false, ..at(103, 14) }).is_err());
    assert!(life.reading_action(&begin, hand.revision, at(132, 14)).is_err());
    assert_eq!(life.snapshot(), hand);
    life.reading_action(&begin, hand.revision, at(103, 14)).unwrap();
    let ready = life.snapshot();
    assert_eq!(ready.posture, "read");
    assert_eq!(ready.location, "room");
    assert_eq!(life.activity, DesktopRead);
    assert!(life.turn_directive().contains("在桌面站稳捧书阅读"));
    assert!(!life.turn_directive().contains("沙发"));
    assert_eq!(ready.reading.as_ref().unwrap().phase, ReadingPhase::Reading);
    assert_eq!(ready.reading.as_ref().unwrap().book.bookmark, hand.reading.as_ref().unwrap().book.bookmark);
    assert!(life.read_evidence().is_empty());
    assert!(life.reading_action(&begin, ready.revision, at(104, 14)).is_err());
    assert!(life.valid());
    // A live DesktopRead requires its actual reading state.
    let mut without_book = life.clone();
    without_book.reading = None;
    assert!(!without_book.valid());
    // Durability retains history/selection/bookmark, never the support lease.
    let durable = life.rollback_safe_desktop_read().unwrap().unwrap();
    let saved = serde_json::to_value(&durable).unwrap();
    assert_eq!(saved["activity"], "idle");
    assert_eq!(saved["reading"]["phase"], "paused");
    assert!(saved["reading"]["receipt_until"].is_null());
    assert!(saved["events"].as_array().unwrap().iter().any(|e| e["activity"] == "idle" && e["desktop_standing_read"] == true));
    let resumed: Life = serde_json::from_value(saved).unwrap();
    assert_eq!(resumed.activity, Idle);
    assert_eq!(resumed.snapshot().location, "room");
    assert_eq!(resumed.snapshot().book, "unknown");
    assert!(resumed.revision() > life.revision());
    assert_eq!(resumed.snapshot().reading.unwrap().book.bookmark, ready.reading.unwrap().book.bookmark);
    assert!(resumed.directive().contains("在桌面站稳捧书阅读"));
    assert!(resumed.valid());
    let mut reopened = life.clone(); // retain current live owner for further receipts
    reopened.reading_action(&ReadingAction::Progress { unit: 0, offset: 1 }, reopened.revision(), at(104, 14)).unwrap();
    let mark = reopened.snapshot().reading.unwrap().book.bookmark;
    reopened.desktop_invite("nap", reopened.revision(), at(105, 14)).unwrap();
    assert_eq!(reopened.activity, DesktopRead);
    assert_eq!(reopened.outcome, Outcome::Deferred);
    assert_eq!(reopened.snapshot().reading.unwrap().phase, ReadingPhase::Paused);
    reopened.reading_action(&ReadingAction::Resume, reopened.revision(), at(106, 14)).unwrap();
    assert_eq!(reopened.snapshot().reading.unwrap().phase, ReadingPhase::Reading);
    assert!(reopened.valid());
    reopened.reading_action(&ReadingAction::Stop, reopened.revision(), at(107, 14)).unwrap();
    let stopped = reopened.snapshot();
    assert_eq!(stopped.location, "room");
    assert_eq!(stopped.posture, "idle");
    assert_ne!(stopped.book, "sofa");
    assert_eq!(stopped.reading.unwrap().book.bookmark, mark);
    assert!(reopened.valid());
}

#[test]
fn non_desktop_standing_is_rejected_and_seated_begin_matches_legacy_seat() {
    use crate::autonomy::Attention;
    let begin = ReadingAction::BeginReading { support: ReadingSupport::Standing };
    let seat = ReadingAction::BeginReading { support: ReadingSupport::Seated };
    let mut room = Life::new(100);
    let book = room.reading_catalog()[0].key.clone();
    room.reading_action(&ReadingAction::Select { book: book.clone() }, room.revision(), at(101, 14)).unwrap();
    room.reading_action(&ReadingAction::TakeBook, room.revision(), at(102, 14)).unwrap();
    let hand = room.snapshot();
    assert!(room.turn_directive().contains("已经取书，等待落座"));
    assert!(room.reading_action(&begin, hand.revision, at(103, 14)).is_err());
    assert_eq!(room.snapshot(), hand);
    let mut legacy = room.clone();
    room.reading_action(&seat, hand.revision, at(103, 14)).unwrap();
    legacy.reading_action(&ReadingAction::Seat, hand.revision, at(103, 14)).unwrap();
    assert_eq!(room.snapshot(), legacy.snapshot());
    assert!(room.read_evidence().is_empty());

    // DesktopSit by itself is a normal sitting activity, not the accepted
    // preparation created by the actual desktop read action.
    let context = AutonomyContext { point: [0.5, 0.35], visible: true, allow_motion: true,
        attention: Attention::Free, fullscreen: false, category: None, pointer: None };
    let mut unrelated = Life::new(100);
    unrelated.desktop_menu("sit", None, context, at(101, 14)).unwrap();
    unrelated.reading_action(&ReadingAction::Select { book }, unrelated.revision(), at(102, 14)).unwrap();
    unrelated.reading_action(&ReadingAction::TakeBook, unrelated.revision(), at(103, 14)).unwrap();
    assert!(unrelated.reading_action(&begin, unrelated.revision(), at(104, 14)).is_err());
}

#[test]
fn standing_reading_wire_variant_is_typed_and_persisted_phase_name_is_unchanged() {
    assert_eq!(serde_json::from_str::<ReadingAction>(r#"{"kind":"begin_reading","support":"standing"}"#).unwrap(),
        ReadingAction::BeginReading { support: ReadingSupport::Standing });
    assert!(serde_json::from_str::<ReadingAction>(r#"{"kind":"begin_reading","support":"floating"}"#).is_err());
    assert!(serde_json::from_str::<ReadingAction>(r#"{"kind":"begin_reading"}"#).is_err());
    assert_eq!(serde_json::from_str::<ReadingAction>(r#"{"kind":"seat"}"#).unwrap(), ReadingAction::Seat);
    assert_eq!(serde_json::to_string(&ReadingPhase::AwaitingSeat).unwrap(), r#""awaiting_seat""#);
}

#[test]
fn autonomous_desktop_reading_uses_the_same_standing_preparation() {
    let mut life = (1..=256).find_map(|seed| {
        let mut life = Life::new(100);
        life.stagger(seed);
        life.reading_poll_desktop(true, at(200, 14));
        life.snapshot().reading.is_some_and(|r| r.phase == ReadingPhase::AwaitingBook).then_some(life)
    }).expect("an ordinary desktop reading selection");
    assert_eq!(life.activity, DesktopSit);
    assert_eq!(life.outcome, Outcome::Accepted);
    life.reading_action(&ReadingAction::TakeBook, life.revision(), at(201, 14)).unwrap();
    life.reading_action(&ReadingAction::BeginReading { support: ReadingSupport::Standing }, life.revision(), at(202, 14)).unwrap();
    assert_eq!(life.activity, DesktopRead);
    assert!(life.read_evidence().is_empty());
}
