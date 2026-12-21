//! End-to-end embodied AI Care journey through the single `CompanionRuntime` facade.
//!
//! Journey:
//! 1. Desktop drops 3 real temp files -> `stomach.ingest` (Episode A on `desktop`, originals intact).
//! 2. 5 min later, QQ/Telegram asks to organize those 3 files -> stays linked in Episode A
//!    (active `stomach` items), routes dual-track `{ speech_text, motion_prompt, care_action }`,
//!    atomically organizes inside allowlist, records `UndoLedger`.
//! 3. Owner says "吐出来" -> `spit_out_undo` restores all 3 files bit-for-bit + `"咳嗽吐出"` motion.
//! 4. Outside-allowlist move returns `NeedsConfirmation`, hard-delete returns `Denied`, zero disk mutation.
//! 5. 35 min later, unrelated Telegram topic -> cleanly segments into Episode B with zero cross-talk;
//!    `sleep_consolidate()` rolls Episode A to compressed cold archive; raw-span historical lookup
//!    retrieves Episode A's exact original quote.

use aqua_companion::{
    care_perception::{AppCategory, CareSignal},
    memory_store::EPISODE_INACTIVITY_GAP_SECS,
    omni_router::{CareActionHint, RouteRequest},
    policy_guard::FileOp,
    runtime::{CompanionRuntime, RuntimeConfig},
    stomach::IngestSource,
};
use std::{
    fs,
    path::PathBuf,
    time::{SystemTime, UNIX_EPOCH},
};

fn temp_dir(tag: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "aqua-embodied-e2e-{tag}-{}",
        SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()
    ));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    dir
}

fn local_route(prompt: &str) -> RouteRequest {
    RouteRequest {
        prompt: prompt.into(),
        has_multimodal: false,
        needs_high_reasoning: false,
        contains_private_data: true,
        privacy_approved: false,
        local_available: true,
        cloud_configured: true,
        cloud_available: true,
    }
}

#[test]
fn full_cross_channel_embodied_care_stomach_spit_undo_and_cold_archive_e2e() {
    let workspace = temp_dir("allow");
    let outside = temp_dir("outside");
    let data_root = temp_dir("data");

    let f1 = workspace.join("whale_notes.md");
    let f2 = workspace.join("lighthouse_ref.png");
    let f3 = workspace.join("budget_2026.txt");
    let b1 = b"# Whale Skeleton Notes\nTail_01..Tail_07 smooth J-arc.\n".to_vec();
    let b2 = b"\x89PNG\r\n\x1a\nFAKE_LIGHTHOUSE_IMAGE_BYTES_0123456789".to_vec();
    let b3 = b"budget: hot_db < 20MB, zero external deps.\n".to_vec();
    fs::write(&f1, &b1).unwrap();
    fs::write(&f2, &b2).unwrap();
    fs::write(&f3, &b3).unwrap();

    let mut rt = CompanionRuntime::new(RuntimeConfig {
        character_id: "aqua".into(),
        form: "q".into(),
        data_root: Some(data_root.clone()),
        allowlist_roots: vec![workspace.clone()],
        care: Default::default(),
    })
    .unwrap();

    let t0 = 1_797_758_400u64; // 2026-12-20 UTC

    // 1. Desktop drops 3 real temp files into Aqua's stomach (Episode A).
    let ingest = rt
        .ingest_files(&[f1.clone(), f2.clone(), f3.clone()], IngestSource::DesktopDrop, t0)
        .unwrap();
    let ep_a = ingest.episode_id;
    assert_eq!(ingest.items.len(), 3);
    assert!(ingest.motion_prompt.contains("吞咽"));
    // Originals untouched during ingest.
    assert_eq!(fs::read(&f1).unwrap(), b1);
    assert_eq!(fs::read(&f2).unwrap(), b2);
    assert_eq!(fs::read(&f3).unwrap(), b3);

    // 2. 5 min later, QQ/Telegram asks to organize -> stays linked in Episode A!
    let t_qq = t0 + 300;
    let org_prompt = "把刚才桌面吃掉的3个文件按项目改名归类";
    let raw_reply = r#"{
        "speech_text": "可以按项目分开，先看看整理清单。",
        "motion_prompt": "开心晃尾并递出整理清单",
        "care_action": "hold_stomach"
    }"#;
    let org_turn = rt
        .handle_turn("qq", "organize_files", org_prompt, Some(raw_reply), &local_route(org_prompt), t_qq, false, |reply| reply.speech_text.chars().count())
        .unwrap();
    assert_eq!(org_turn.episode_id.as_ref(), Some(&ep_a), "active stomach items must keep Desktop -> QQ linked in Episode A");
    assert_eq!(org_turn.response.care_action, Some(CareActionHint::HoldStomach));
    assert_eq!(org_turn.response.motion_prompt.as_deref(), Some("开心晃尾并递出整理清单"));

    // Organize inside allowlist executes atomically.
    let d1 = workspace.join("whale").join("01_whale_notes.md");
    let d2 = workspace.join("lighthouse").join("02_lighthouse_ref.png");
    let d3 = workspace.join("docs").join("03_budget_2026.txt");
    let organized = rt
        .plan_and_execute_organize(
            org_prompt,
            vec![
                FileOp::Move { from: f1.clone(), to: d1.clone() },
                FileOp::Move { from: f2.clone(), to: d2.clone() },
                FileOp::Move { from: f3.clone(), to: d3.clone() },
            ],
            false,
            t_qq,
        )
        .unwrap();
    assert!(!organized.needs_confirmation && !organized.rejected);
    let receipt = organized.receipt.unwrap();
    assert_eq!(receipt.executed_count, 3);
    assert!(d1.exists() && d2.exists() && d3.exists());
    assert!(!f1.exists() && !f2.exists() && !f3.exists());
    assert!(rt.stomach.items().is_empty());

    // 3. Owner says "吐出来" -> restores all 3 files bit-for-bit to original paths!
    let spit = rt.spit_out_undo(&receipt.batch_id).unwrap();
    assert!(spit.report.fully_restored);
    assert_eq!(spit.report.restored_in_order.len(), 3);
    assert!(spit.response.motion_prompt.as_deref().unwrap().contains("咳嗽吐出"));
    assert_eq!(spit.response.care_action, Some(CareActionHint::SpitUndo));
    assert_eq!(fs::read(&f1).unwrap(), b1);
    assert_eq!(fs::read(&f2).unwrap(), b2);
    assert_eq!(fs::read(&f3).unwrap(), b3);
    assert!(!d1.exists() && !d2.exists() && !d3.exists());

    // 4. Outside-allowlist move requires confirmation; hard-delete is always rejected (zero disk mutation).
    let out_res = rt
        .plan_and_execute_organize(
            "移出工作区",
            vec![FileOp::Move { from: f1.clone(), to: outside.join("leaked.md") }],
            false,
            t_qq + 10,
        )
        .unwrap();
    assert!(out_res.needs_confirmation);
    assert!(out_res.receipt.is_none());
    assert!(f1.exists() && !outside.join("leaked.md").exists());

    let del_res = rt
        .plan_and_execute_organize(
            "直接删掉",
            vec![FileOp::HardDelete { path: f2.clone() }],
            true,
            t_qq + 11,
        )
        .unwrap();
    assert!(del_res.rejected);
    assert!(del_res.receipt.is_none());
    assert!(f2.exists());

    // A typing observation describes context without choosing a reaction.
    let care_ev = rt.care_tick(
        CareSignal {
            foreground_app_category: AppCategory::Document,
            continuous_typing_secs: 600,
            dnd_active: false,
            fullscreen_active: false,
        },
        t_qq + 20,
    );
    assert!(care_ev.unwrap().context.unwrap().sustained_typing);

    // 5. 35 min later, unrelated Telegram topic cleanly segments into Episode B.
    let t_tg = t_qq + EPISODE_INACTIVITY_GAP_SECS + 300;
    let tg_turn = rt
        .handle_turn(
            "telegram",
            "dinner_chat",
            "晚饭想吃点清淡的海带汤",
            Some(r#"{"speech_text":"喝碗热腾腾的海带汤很舒服呢。"}"#),
            &local_route("晚饭想吃点清淡的海带汤"),
            t_tg,
            false,
            |reply| reply.speech_text.chars().count(),
        )
        .unwrap();
    assert_ne!(tg_turn.episode_id.as_ref(), Some(&ep_a));

    // Sleep consolidation rolls Episode A into compressed AQZ1 cold archive.
    let sleep = rt.sleep_consolidate(t_tg + 60, 4, || false).unwrap();
    assert!(!sleep.preempted);
    assert_eq!(sleep.episodes_archived, 1);
    assert_eq!(sleep.turns_rolled_to_cold, 1);
    assert_eq!(rt.memory.active_turn_count(), 1); // Only Episode B remains hot.

    // Raw-span historical lookup retrieves Episode A's exact original quote from cold archive.
    let archived = rt
        .historical_quote_by_source(&format!("{ep_a}-t1"))
        .unwrap()
        .expect("Episode A quote must remain retrievable from cold archive");
    assert_eq!(archived.user, org_prompt);
    assert_eq!(archived.episode_id.as_deref(), Some(ep_a.as_str()));

    let _ = fs::remove_dir_all(workspace);
    let _ = fs::remove_dir_all(outside);
    let _ = fs::remove_dir_all(data_root);
}

#[test]
fn autonomous_motion_and_partial_delivery_survive_archive_without_phantom_speech() {
    let root = temp_dir("quiet");
    let mut config = RuntimeConfig::in_memory(vec![root.clone()]);
    config.data_root = Some(root.clone());
    let mut rt = CompanionRuntime::new(config.clone()).unwrap();
    let turn = rt.handle_turn("desktop", "book", "哪一行？", Some("这里，后面还没读"),
        &local_route("哪一行？"), 100, false, |_| 2).unwrap();
    let ep = turn.episode_id.unwrap();
    drop(rt);
    let mut rt = CompanionRuntime::new(config).unwrap();
    let motion = rt.handle_turn("desktop", "other", "", Some(r#"{"motion_prompt":"抬眼"}"#),
        &local_route(""), 101, false, |r| {
            assert_eq!(r.motion_prompt.as_deref(), Some("抬眼"));
            0
        }).unwrap();
    assert!(motion.episode_id.is_none());
    assert_eq!(rt.memory.active_turn_count(), 1);
    let quiet = rt.handle_turn("desktop", "book", "你继续", Some("{}"),
        &local_route("你继续"), 102, false, |_| 0).unwrap();
    assert_eq!(quiet.episode_id.as_ref(), Some(&ep));
    rt.handle_turn("desktop", "news", "", Some("听听这个？"),
        &local_route(""), 103, true, |_| 5).unwrap();
    rt.sleep_consolidate(104, 4, || false).unwrap();
    let first = rt.historical_quote_by_source(&format!("{ep}-t1")).unwrap().unwrap();
    let next = rt.historical_quote_by_source(&format!("{ep}-t2")).unwrap().unwrap();
    assert_eq!(first.assistant, "这里");
    assert_eq!(next.user, "你继续");
    assert!(next.assistant.is_empty());
    fs::remove_dir_all(root).unwrap();
}
