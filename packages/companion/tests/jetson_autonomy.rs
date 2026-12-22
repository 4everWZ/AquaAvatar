//! Opt-in local hardware regression using synthetic, permissioned context only.
use aqua_companion::{
    autonomy::{Attention, AutonomyContext, DecisionAction, DecisionSource, MotionOutcome},
    care_perception::AppCategory,
    chat::Chat,
    chat_store::ChatStore,
    jetson,
};
use std::{path::Path, sync::Arc, time::Instant};

#[test]
#[ignore = "requires the authorized local Jetson and its deployed relay"]
fn synthetic_autonomy_against_local_jetson() {
    let config = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../..").join(".local/jetson/aqua-jetson.json");
    let backend = jetson::configured_at(&config).expect("local Jetson configuration unavailable");
    let chat = Chat::new(Some(backend), ChatStore::in_memory(), true, Arc::new(|_, _| {}));
    let mut moves = 0;
    let mut keeps = 0;
    let observations = [
        ("lively", Attention::Free, None, false, [0.5, 1.0], 120),
        ("quiet", Attention::Focused, Some(AppCategory::Document), false, [0.2, 1.0], 30),
        ("lively", Attention::Free, Some(AppCategory::Browser), false, [0.8, 0.8], 90),
        ("quiet", Attention::Focused, Some(AppCategory::Media), true, [0.6, 1.0], 20),
        ("lively", Attention::Free, None, false, [0.15, 0.9], 160),
        ("lively", Attention::Free, Some(AppCategory::Other), false, [0.7, 0.45], 70),
    ];
    for (trial, (mode, attention, category, fullscreen, position, idle_seconds)) in observations.into_iter().enumerate() {
        chat.verify_autonomy_daytime(1).unwrap();
        chat.set_autonomy(1, mode);
        chat.verify_autonomy_idle_elapsed(1, idle_seconds).unwrap();
        chat.verify_autonomy_due(1).unwrap();
        let started = Instant::now();
        let snapshot = chat.autonomy_tick(1, AutonomyContext {
            point: position, visible: true, allow_motion: true,
            attention, fullscreen, category, pointer: None,
        }, true).unwrap();
        let elapsed_ms = started.elapsed().as_millis();
        let source = snapshot.last_decision.map(|record| record.source);
        let position_category = snapshot.motion.as_ref().map_or("stationary", |goal| {
            if goal.point[1] >= 0.95 { "ground" } else { "air" }
        });
        eprintln!("trial={} elapsed_ms={} source={:?} position={}", trial + 1, elapsed_ms, source, position_category);
        assert_eq!(source, Some(DecisionSource::Jetson), "model did not return a valid structured decision");
        if snapshot.last_decision.is_some_and(|record| record.action == DecisionAction::Keep) {
            keeps += 1;
        }
        // This is a synthetic contract test, not a real renderer's arrival.
        if let Some(goal) = snapshot.motion {
            moves += 1;
            chat.motion_receipt(1, snapshot.revision, goal.point, MotionOutcome::Arrived).unwrap();
        }
    }
    chat.cancel_autonomy(1).unwrap();
    assert!(moves > 0, "no actual move decision observed in this set of synthetic contexts");
    assert!(keeps > 0, "no keep decision observed in this set of synthetic contexts");
}
