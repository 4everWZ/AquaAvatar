use super::*;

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
