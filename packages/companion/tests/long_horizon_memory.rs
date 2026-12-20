//! 55-case synthetic long-horizon context & memory regression suite
//! (LongMemEval / MemoryAgentBench style).
//!
//! Covers:
//! (a) Preference updates never repeating superseded old values (10 cases)
//! (b) Expired schedules/events never resurrecting while historically searchable (10 cases)
//! (c) Cross-channel / multi-episode isolation, raw-span lineage, & linked stomach continuity (10 cases)
//! (d) FadeMem/REALM decay, verified-only reconsolidation, echo-chamber immunity, tombstones (10 cases)
//! (e) Two-stage de-bloat (L1 70%->55% batch micro-prune, L2 90%->40% compaction, rollback) (10 cases)
//! (f) 30-day high-frequency simulation, preemptible sleep consolidation, & cold archive bounds (5 cases)

use aqua_companion::{
    context_compiler::{
        batch_micro_prune, compile_layer0, compile_layer1, compile_layer2_directive, compile_prompt,
        truncate_middle_utf8, BlockKind, CompactionBudget, CompactionError, CompileError,
        ContextWindow, CoreIdentityCard, DebloatStage, DiscreteDirective, FinishReason,
        GroundedSummaryItem, HistoryTurn, PrunableBlock, SourceLineage,
    },
    memory_store::{
        effective_strength, ArchiveTurn, EntityEdgeInput, EvidenceKind, MemoryError, MemoryScope, MemoryStatus,
        MemoryStore, MemoryTier, ProposeInput, ProposeMeta, RetrievalQuery, ToolBlobEntry,
        CANDIDATE_TTL_SECS, DEFAULT_MEMORY_LIMIT, EPHEMERAL_TTL_SECS, EPISODE_INACTIVITY_GAP_SECS,
        HOT_STORE_SOFT_LIMIT_BYTES, PROJECT_HALF_LIFE_SECS, RECONSOLIDATE_COOLDOWN_SECS,
        TRAIT_HALF_LIFE_SECS,
    },
};
use std::{
    fs,
    path::PathBuf,
    time::{SystemTime, UNIX_EPOCH},
};

fn temp_dir(tag: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "aqua-long-horizon-{tag}-{}",
        SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()
    ));
    let _ = fs::remove_dir_all(&dir);
    dir
}

fn owner_prop(subject: &str, claim: &str, src: &str, now: u64) -> ProposeInput {
    ProposeInput {
        scope: MemoryScope::Owner,
        character_id: "aqua".into(),
        subject: subject.into(),
        claim: claim.into(),
        space_item: None,
        source_id: src.into(),
        evidence_kind: EvidenceKind::OwnerStatement,
        confidence: 0.95,
        now,
    }
}

fn rq(query: &str, episode_id: Option<&str>, include_historical: bool) -> RetrievalQuery {
    RetrievalQuery {
        query: query.into(),
        scope: MemoryScope::Owner,
        character_id: "aqua".into(),
        entity_hint: None,
        time_from: None,
        time_to: None,
        space_item_hint: None,
        episode_id: episode_id.map(str::to_owned),
        include_historical,
        max_items: 5,
        max_chars: 1_500,
    }
}

fn sample_card() -> CoreIdentityCard {
    CoreIdentityCard {
        name: "Aqua".into(),
        aliases: vec!["大肥鱼".into()],
        positioning: "温柔好奇的鲸鱼少女桌宠，安静陪伴工作。".into(),
        voice_style: "短句自然、真诚轻快。".into(),
        hard_boundaries: vec!["不伪造工具回执。".into(), "不泄露私密数据。".into(), "不越权扩大白名单。".into()],
    }
}

// ---------- (a) Preference updates never returning superseded old values ----------

#[test]
fn group_a_10_preference_updates_never_surface_old_values() {
    let updates = [
        ("饮品", "喜欢冰美式", "改成喝热乌龙茶"),
        ("称呼", "叫我阿明", "改成叫我船长"),
        ("音乐", "写作时听摇滚乐", "写作时改成听雨声白噪音"),
        ("晚餐", "晚上爱吃炸鸡", "晚上改吃清淡豆腐汤"),
        ("字体", "笔记习惯用宋体", "笔记改成用等宽黑体"),
        ("提醒", "每半小时提醒喝水", "改成每小时提醒起身拉伸"),
        ("灯光", "桌面台灯偏冷白", "桌面台灯改成暖黄色"),
        ("窗口", "桌宠停靠左侧边栏", "桌宠改成停靠右下角"),
        ("摘要", "偏好长段详细总结", "偏好三条以内精炼要点"),
        ("睡前", "睡前喜欢看科幻小说", "睡前改成听海洋播客"),
    ];
    let mut store = MemoryStore::in_memory();
    for (idx, (subject, old_claim, new_claim)) in updates.iter().enumerate() {
        let base_t = 10_000 + (idx as u64) * 100;
        let rec = store.propose(owner_prop(subject, old_claim, &format!("old-{idx}"), base_t)).unwrap();
        let fixed = store.correct(rec.id, new_claim, &format!("new-{idx}"), base_t + 50).unwrap();
        assert_eq!(fixed.id, rec.id);
        assert_eq!(fixed.revision, 2);
        assert_eq!(fixed.superseded_values.len(), 1);
        assert_eq!(fixed.superseded_values[0].claim, *old_claim);

        let hits = store.recall(&rq(subject, None, false), base_t + 60);
        assert!(!hits.is_empty(), "case {idx} must recall updated preference");
        assert_eq!(hits[0].claim, *new_claim);
        assert!(hits.iter().all(|h| h.claim != *old_claim));

        // Active recall for old keyword must NOT return the superseded claim.
        let old_hits = store.recall(&rq(old_claim, None, false), base_t + 60);
        assert!(old_hits.iter().all(|h| h.claim != *old_claim));
    }
}

// ---------- (b) Expired events never resurrect while historically searchable ----------

#[test]
fn group_b_10_expired_events_leave_active_facts_but_stay_historically_searchable() {
    let events = [
        ("周二会议", "周二下午三点评审桌面架构", 1_000, 2_000),
        ("牙科预约", "周五上午去海港诊所洗牙", 1_100, 2_100),
        ("快递取件", "驿站货架三号取机械键盘", 1_200, 2_200),
        ("直播预告", "今晚八点开播聊鲸鱼建模", 1_300, 2_300),
        ("生日派对", "下周六准备蓝色蛋糕蜡烛", 1_400, 2_400),
        ("火车票", "周日早班高铁前往青岛海边", 1_500, 2_500),
        ("交稿截止", "周一中午提交插画终稿文件", 1_600, 2_600),
        ("体检日程", "周三空腹去社区医院体检", 1_700, 2_700),
        ("水电缴费", "月底前缴纳公寓水电账单", 1_800, 2_800),
        ("读书会", "周四晚讨论海洋生态纪录片", 1_900, 2_900),
    ];
    let mut store = MemoryStore::in_memory();
    for (idx, (subj, claim, start, end)) in events.iter().enumerate() {
        let rec = store
            .propose_with_meta(
                owner_prop(subj, claim, &format!("ev-{idx}"), *start),
                ProposeMeta {
                    tier: MemoryTier::Event,
                    valid_from: Some(*start),
                    valid_until: Some(*end),
                    episode_id: Some(format!("ep-ev-{idx}")),
                },
            )
            .unwrap();
        // Before expiration: visible in active recall.
        assert_eq!(store.recall(&rq(subj, None, false), end - 1).len(), 1);
        // After expiration: gone from active recall (no zombie facts).
        assert!(store.recall(&rq(subj, None, false), *end).is_empty());
        // Reconsolidation MUST refuse expired events.
        assert_eq!(
            store.reconsolidate(rec.id, "ep-zombie", end + 10),
            Err(MemoryError::ReconsolidationBlocked("expired_event"))
        );
        // Historical lookup still finds it accurately tagged `historical = true`.
        let hist = store.recall(&rq(subj, None, true), *end + 10);
        assert_eq!(hist.len(), 1);
        assert!(hist[0].historical);
        assert_eq!(hist[0].claim, *claim);
    }
}

// ---------- (c) Cross-channel / multi-episode isolation & linked stomach continuity ----------

#[test]
fn group_c_10_episode_segmentation_continuity_and_entity_edges() {
    let mut store = MemoryStore::in_memory();
    // Case 1-2: Desktop drop -> QQ organize 5 min later with same stomach task stays SAME episode.
    let ep_drop = store.segment_turn_episode("desktop", "file_drop", Some("stomach-1"), 1_000, false).unwrap();
    let ep_qq = store.segment_turn_episode("qq", "organize", Some("stomach-1"), 1_300, false).unwrap();
    assert_eq!(ep_drop, ep_qq);

    // Case 3: Different channel WITHOUT linked task creates NEW episode.
    let ep_unrelated_ch = store.segment_turn_episode("telegram", "chat", None, 1_350, false).unwrap();
    assert_ne!(ep_qq, ep_unrelated_ch);

    // Case 4: Same channel after 30-min inactivity gap creates NEW episode.
    let ep_gap = store
        .segment_turn_episode("telegram", "chat", None, 1_350 + EPISODE_INACTIVITY_GAP_SECS, false)
        .unwrap();
    assert_ne!(ep_unrelated_ch, ep_gap);

    // Case 5: Explicit topic boundary forces NEW episode even 10s later.
    let ep_explicit = store.segment_turn_episode("telegram", "chat", None, 1_350 + EPISODE_INACTIVITY_GAP_SECS + 10, true).unwrap();
    assert_ne!(ep_gap, ep_explicit);

    // Case 6-7: Episode-scoped retrieval isolates topics strictly.
    store
        .propose_with_meta(
            owner_prop("海边照片", "整理海边灯塔raw原图", "ep-src-1", 1_000),
            ProposeMeta { tier: MemoryTier::Project, episode_id: Some(ep_drop.clone()), ..Default::default() },
        )
        .unwrap();
    store
        .propose_with_meta(
            owner_prop("海边照片", "讨论海边摄影滤镜参数", "ep-src-2", 2_000),
            ProposeMeta { tier: MemoryTier::Project, episode_id: Some(ep_explicit.clone()), ..Default::default() },
        )
        .unwrap();
    assert_eq!(store.recall(&rq("海边", Some(&ep_drop), false), 2_100).len(), 1);
    assert_eq!(store.recall(&rq("海边", Some(&ep_explicit), false), 2_100)[0].claim, "讨论海边摄影滤镜参数");

    // Case 8-9: Lightweight EntityEdge table supports bi-temporal invalidation (no Neo4j).
    let edge = store.add_entity_edge(EntityEdgeInput {
        src_entity: "灯塔摆件".into(),
        relation: "located_on".into(),
        dst_entity: "书架二层".into(),
        source_id: "ep-src-1".into(),
        episode_id: Some(ep_drop),
        now: 1_000,
        valid_until: None,
    }).unwrap();
    assert_eq!(store.query_entity_edges("灯塔摆件", 1_500, false).len(), 1);
    store.invalidate_entity_edge(edge.edge_id, 1_600).unwrap();
    assert!(store.query_entity_edges("灯塔摆件", 1_700, false).is_empty());
    assert_eq!(store.query_entity_edges("灯塔摆件", 1_700, true).len(), 1);

    // Case 10: Public scope never leaks into Owner recall.
    store
        .propose(ProposeInput {
            scope: MemoryScope::Public,
            character_id: "aqua".into(),
            subject: "公开彩蛋".into(),
            claim: "直播间公开提及海边灯塔故事".into(),
            space_item: None,
            source_id: "pub-1".into(),
            evidence_kind: EvidenceKind::OwnerStatement,
            confidence: 0.95,
            now: 1_500,
        })
        .unwrap();
    assert!(store.recall(&rq("公开彩蛋", None, false), 1_600).is_empty());
}

// ---------- (d) FadeMem/REALM decay, verified-only reconsolidation, echo-chamber, tombstones ----------

#[test]
fn group_d_10_decay_reconsolidation_echo_chamber_and_tombstones() {
    let mut store = MemoryStore::in_memory();
    // Case 1: Pinned never decays even after 10 years.
    let pinned = store
        .propose_with_meta(
            owner_prop("安全底线", "绝不硬删除主人文件", "pin-1", 0),
            ProposeMeta { tier: MemoryTier::Pinned, ..Default::default() },
        )
        .unwrap();
    assert_eq!(effective_strength(&pinned, 10 * 365 * 86_400), 1.0);

    // Case 2: Trait decays slower than Project.
    let trait_rec = store
        .propose_with_meta(
            owner_prop("性格偏好", "喜欢简洁回答不要客套", "tr-1", 0),
            ProposeMeta { tier: MemoryTier::Trait, ..Default::default() },
        )
        .unwrap();
    let proj_rec = store
        .propose_with_meta(
            owner_prop("当前项目", "正在重构桌宠动画管线", "pr-1", 0),
            ProposeMeta { tier: MemoryTier::Project, ..Default::default() },
        )
        .unwrap();
    assert!(effective_strength(&trait_rec, PROJECT_HALF_LIFE_SECS) > effective_strength(&proj_rec, PROJECT_HALF_LIFE_SECS));

    // Case 3: Echo-chamber immunity — 20 plain recalls do NOT boost strength.
    let s_before = effective_strength(store.get(proj_rec.id).unwrap(), 20 * 86_400);
    for _ in 0..20 {
        assert_eq!(store.recall(&rq("动画管线", None, false), 20 * 86_400).len(), 1);
    }
    let s_after = effective_strength(store.get(proj_rec.id).unwrap(), 20 * 86_400);
    assert!((s_before - s_after).abs() < 1e-6);

    // Case 4: Verified reconsolidation boosts strength and extends capped half-life.
    let reinforced = store.reconsolidate(proj_rec.id, "ep-r1", 20 * 86_400).unwrap();
    assert!(reinforced.strength > s_after);
    assert!(reinforced.half_life_secs.unwrap() > PROJECT_HALF_LIFE_SECS);

    // Case 5: Same episode double reconsolidation blocked.
    assert_eq!(
        store.reconsolidate(proj_rec.id, "ep-r1", 20 * 86_400 + 600),
        Err(MemoryError::ReconsolidationBlocked("same_episode_already_reinforced"))
    );

    // Case 6: Cooldown blocks rapid cross-episode reconsolidation.
    assert_eq!(
        store.reconsolidate(proj_rec.id, "ep-r2", 20 * 86_400 + RECONSOLIDATE_COOLDOWN_SECS - 1),
        Err(MemoryError::ReconsolidationBlocked("cooldown"))
    );

    // Case 7: Demotion threshold kicks in after long neglect (Trait past ~3 half-lives).
    let ev = store.evict_expired(TRAIT_HALF_LIFE_SECS * 4).unwrap();
    assert!(ev.demoted_memories >= 1);
    assert!(store.get(trait_rec.id).unwrap().demoted);

    // Case 8: Ephemeral entries evicted at TTL and never reconsolidated.
    let eph = store
        .propose_with_meta(
            owner_prop("临时念头", "一会儿记得买橘子", "ephem-1", 100),
            ProposeMeta { tier: MemoryTier::Ephemeral, ..Default::default() },
        )
        .unwrap();
    assert_eq!(
        store.reconsolidate(eph.id, "ep-x", 200),
        Err(MemoryError::ReconsolidationBlocked("ephemeral"))
    );
    let ev2 = store.evict_expired(100 + EPHEMERAL_TTL_SECS + 1).unwrap();
    assert!(ev2.evicted_candidates >= 1);
    assert!(store.get(eph.id).is_none());

    // Case 9: Model-derived summaries NEVER self-promote to Verified.
    let m1 = store
        .propose(ProposeInput {
            evidence_kind: EvidenceKind::ModelOutput,
            source_id: "mdl-1".into(),
            ..owner_prop("模型猜想", "主人可能喜欢紫色", "mdl-1", 500)
        })
        .unwrap();
    let m2 = store
        .propose(ProposeInput {
            evidence_kind: EvidenceKind::Summary,
            source_id: "mdl-2".into(),
            ..owner_prop("模型猜想", "主人可能喜欢紫色", "mdl-2", 510)
        })
        .unwrap();
    assert_eq!(m1.status, MemoryStatus::Candidate);
    assert_eq!(m2.status, MemoryStatus::Candidate);

    // Case 10: Forget writes tombstone blocking both claim hash & source_id resurrection.
    let temp = store.propose(owner_prop("敏感备注", "旧公寓门禁密码记录", "secret-src", 600)).unwrap();
    store.forget(temp.id, 650).unwrap();
    assert_eq!(store.propose(owner_prop("敏感备注", "旧公寓门禁密码记录", "new-src", 700)), Err(MemoryError::Suppressed));
    assert_eq!(store.propose(owner_prop("其他主题", "重新提起旧内容句子", "secret-src", 701)), Err(MemoryError::Suppressed));
}

// ---------- (e) Two-stage de-bloat (L1 70%->55%, L2 90%->40%, rollback & hygiene) ----------

#[test]
fn group_e_10_two_stage_debloat_lineage_and_rollback() {
    // Case 1: Hysteresis stage routing.
    let budget = CompactionBudget::compute(10_000, 2_000, 1_000).unwrap();
    assert_eq!(budget.debloat_stage(6_999), DebloatStage::None);
    assert_eq!(budget.debloat_stage(7_000), DebloatStage::L1BatchMicroPrune);
    assert_eq!(budget.debloat_stage(8_999), DebloatStage::L1BatchMicroPrune);
    assert_eq!(budget.debloat_stage(9_000), DebloatStage::L2AtomicCompaction);

    // Case 2: Codex 90%/40% exact math (W=100k, B=45k, R=10k -> 18k).
    let b100 = CompactionBudget::compute(100_000, 45_000, 10_000).unwrap();
    assert_eq!(b100.install_history_cap, 18_000);

    // Case 3-5: L1 batch micro-pruning clears stale tool/vision/file_list/thinking to <=55%,
    // preserves latest K pairs, unclosed pairs, Messages, and pinned stomach evidence.
    let huge = "x".repeat(4_000); // ~1000 tokens
    let mut blocks = vec![
        PrunableBlock { ref_id: "tool-old-1".into(), kind: BlockKind::ToolOutput, content: huge.clone(), pair_id: Some("p1".into()), pair_closed: true, pinned: false, cleared: false },
        PrunableBlock { ref_id: "vis-old-2".into(), kind: BlockKind::VisionFrame, content: huge.clone(), pair_id: None, pair_closed: true, pinned: false, cleared: false },
        PrunableBlock { ref_id: "stomach-pin".into(), kind: BlockKind::FileList, content: huge.clone(), pair_id: None, pair_closed: true, pinned: true, cleared: false },
        PrunableBlock { ref_id: "msg-user".into(), kind: BlockKind::Message, content: "user says hi".into(), pair_id: None, pair_closed: true, pinned: false, cleared: false },
        PrunableBlock { ref_id: "tool-unclosed".into(), kind: BlockKind::ToolOutput, content: huge.clone(), pair_id: Some("p2".into()), pair_closed: false, pinned: false, cleared: false },
        PrunableBlock { ref_id: "tool-latest".into(), kind: BlockKind::ToolOutput, content: huge.clone(), pair_id: Some("p3".into()), pair_closed: true, pinned: false, cleared: false },
    ];
    let rep = batch_micro_prune(&mut blocks, 6_000, 500, 500, 1).unwrap();
    assert!(rep.triggered);
    assert!(rep.cleared_count >= 2);
    assert!(blocks[0].content.starts_with("[cleared:tool_output ref_id=tool-old-1 bytes=4000]"));
    assert!(blocks[1].content.starts_with("[cleared:vision_frame ref_id=vis-old-2 bytes=4000]"));
    assert!(!blocks[2].cleared, "pinned stomach item must stay intact");
    assert!(!blocks[3].cleared, "message block must stay intact");
    assert!(!blocks[4].cleared, "unclosed tool pair must stay intact");
    assert!(!blocks[5].cleared, "latest K tool pair must stay intact");

    // Case 6: Layer 0 forbids clock/forbidden words and stays < 300 tokens.
    assert!(compile_layer0(&sample_card()).is_ok());
    let mut bad = sample_card();
    bad.hard_boundaries.push("禁止词表: 违禁".into());
    assert_eq!(compile_layer0(&bad), Err(CompileError::DynamicContentInLayer0("forbidden_words")));

    // Case 7: Layer 1 cap at 100 and Layer 2 rejects raw float leaks.
    let over: Vec<String> = (0..101).map(|i| format!("m-{i}")).collect();
    assert_eq!(compile_layer1("s", &over, None), Err(CompileError::MemoryLimitExceeded { count: 101, limit: DEFAULT_MEMORY_LIMIT }));
    let leaky = DiscreteDirective {
        scene: "quiet_work".into(), tier_label: "亲近".into(), mood_label: "calm".into(),
        tone_hint: Some("trust=0.91".into()), local_clock: "18:00".into(),
        activity_state: None, speaker_label: None, unreadable_media: None, recall_snippets: vec![],
    };
    assert_eq!(compile_layer2_directive(&leaky), Err(CompileError::RawNumericScoreLeak("trust")));

    // Case 8: Prompt compiler strips stale `<runtime_directive>`.
    let compiled = compile_prompt(
        &sample_card(), "skill", &["偏好热白饭".into()], None,
        &[HistoryTurn { source_id: "h1".into(), role: "user".into(), content: "<runtime_directive>old</runtime_directive>你好".into(), revision: 1, incomplete: false }],
        &DiscreteDirective { scene: "chat".into(), tier_label: "熟悉".into(), mood_label: "calm".into(), tone_hint: None, local_clock: "18:00".into(), activity_state: None, speaker_label: None, unreadable_media: None, recall_snippets: vec![] },
        "继续",
    ).unwrap();
    assert_eq!(compiled.stripped_history[0].content, "你好");

    // Case 9: Atomic L2 compaction rollback on interrupt/ungrounded/CAS mismatch/revoke.
    let mut win = ContextWindow::new("owner:aqua");
    win.push_turn(HistoryTurn { source_id: "s1".into(), role: "user".into(), content: "去海边看灯塔".into(), revision: 1, incomplete: false });
    let known = win.known_source_revisions();
    let orig = win.turns.clone();
    let ticket = win.prepare_candidate();
    let item = GroundedSummaryItem {
        text: "计划去海边看灯塔".into(),
        lineage: vec![SourceLineage { source_id: "s1".into(), archive_vol: "2026-12.jsonl.aqz".into(), span: "L0".into(), revision: 1, content_hash: "h".into() }],
    };
    assert_eq!(win.install_compacted(&ticket, FinishReason::Interrupted, vec![item.clone()], vec![], &known, 1_000, 200, 100), Err(CompactionError::IncompleteFinish(FinishReason::Interrupted)));
    assert_eq!(win.turns, orig);
    assert!(matches!(win.install_compacted(&ticket, FinishReason::Stop, vec![GroundedSummaryItem { text: "幻觉".into(), lineage: vec![] }], vec![], &known, 1_000, 200, 100), Err(CompactionError::UngroundedSummaryItem(_))));
    assert!(win.install_compacted(&ticket, FinishReason::Stop, vec![item.clone()], vec![], &known, 1_000, 200, 100).is_ok());
    win.revoke_source("s1");
    let t2 = win.prepare_candidate();
    assert!(matches!(win.install_compacted(&t2, FinishReason::Stop, vec![item], vec![], &known, 1_000, 200, 100), Err(CompactionError::SourceRevoked(_))));

    // Case 10: UTF-8 middle truncation keeps clean boundaries.
    let (cut, trunc) = truncate_middle_utf8(&"鲸鱼灯塔海风".repeat(30), 30);
    assert!(trunc && cut.contains("tokens truncated"));
}

// ---------- (f) 30-day high-frequency simulation, preemptible sleep, & cold archive bounds ----------

#[test]
fn group_f_05_thirty_day_simulation_preemptible_sleep_and_bounded_hot_store() {
    let dir = temp_dir("30day");
    let mut store = MemoryStore::at_root(dir.clone()).unwrap();
    let start_ts = 1_796_083_200u64; // 2026-12-01 UTC

    // Case 1: Simulate 30 days × 20 turns/day (600 turns) + ephemeral notes + tool blobs.
    for day in 0..30u64 {
        let day_base = start_ts + day * 86_400;
        let ep = store.segment_turn_episode("desktop", &format!("topic-{day}"), None, day_base, true).unwrap();
        for turn_idx in 0..20u64 {
            let ts = day_base + turn_idx * 60;
            store
                .push_active_turn(ArchiveTurn {
                    source_id: format!("d{day}-t{turn_idx}"),
                    episode_id: Some(ep.clone()),
                    scope: "owner".into(),
                    character_id: "aqua".into(),
                    user: format!("第{day}天第{turn_idx}轮：讨论鲸鱼骨架和海边灯塔文档排版细节。").repeat(3),
                    assistant: format!("收到，我把第{day}天第{turn_idx}轮的要点记录下来，不乱改原件。").repeat(3),
                    timestamp: ts,
                })
                .unwrap();
        }
        store
            .propose_with_meta(
                owner_prop(&format!("临时待办{day}"), &format!("今天记得整理第{day}批参考图"), &format!("ep-{day}"), day_base),
                ProposeMeta { tier: MemoryTier::Ephemeral, episode_id: Some(ep), ..Default::default() },
            )
            .unwrap();
        store
            .add_tool_blob(ToolBlobEntry {
                blob_id: format!("blob-{day}"),
                summary: "dir listing".into(),
                byte_size: 8_192,
                expires_at: day_base + CANDIDATE_TTL_SECS / 7,
            })
            .unwrap();
    }

    let hot_before = store.hot_bytes();
    assert!(store.active_turn_count() == 600);

    // Case 2: First sleep run preempts after 1 atomic batch and saves checkpoint cursor.
    let mut calls = 0usize;
    let r1 = store
        .sleep_consolidate(start_ts + 31 * 86_400, 5, || {
            calls += 1;
            calls == 1
        })
        .unwrap();
    assert!(r1.preempted);

    // Case 3: Resume sleep run to completion — rolls all 30 closed episodes into cold archive.
    let r2 = store.sleep_consolidate(start_ts + 31 * 86_400, 8, || false).unwrap();
    assert!(!r2.preempted);
    assert_eq!(store.active_turn_count(), 0);
    assert_eq!(store.archived_pointer_count(), 600);

    // Case 4: Idempotent re-run at same timestamp does zero duplicate archival.
    let r3 = store.sleep_consolidate(start_ts + 31 * 86_400, 8, || false).unwrap();
    assert!(!r3.preempted);
    assert_eq!(r3.episodes_archived, 0);
    assert_eq!(r3.turns_rolled_to_cold, 0);
    assert_eq!(store.archived_pointer_count(), 600);

    // Case 5: Hot store shrank dramatically, stays far under 20 MB, and cold archive round-trips exact turn.
    assert!(store.hot_bytes() < hot_before);
    assert!(store.hot_bytes() < HOT_STORE_SOFT_LIMIT_BYTES);
    let ptr = store.lookup_archive_by_source("d15-t7").unwrap().clone();
    let recovered = store.retrieve_archived(&ptr).unwrap();
    assert!(recovered.user.contains("第15天第7轮"));

    let _ = fs::remove_dir_all(dir);
}

#[test]
fn sleep_consolidate_preserves_active_turns_when_archive_unavailable_or_fails() {
    // 1. In-memory store (archive_dir == None) skips rolling instead of dropping turns.
    let mut mem_store = MemoryStore::in_memory();
    let ep_mem = mem_store
        .segment_turn_episode("desktop", "notes", None, 1_000, true)
        .unwrap();
    mem_store
        .push_active_turn(ArchiveTurn {
            source_id: "mem-t1".into(),
            episode_id: Some(ep_mem),
            scope: "owner".into(),
            character_id: "aqua".into(),
            user: "别丢掉这条没有冷归档的对话。".into(),
            assistant: "不会丢，没有冷归档时先留在内存里。".into(),
            timestamp: 1_000,
        })
        .unwrap();
    let r_none = mem_store
        .sleep_consolidate(1_000 + EPISODE_INACTIVITY_GAP_SECS + 60, 4, || false)
        .unwrap();
    assert_eq!(r_none.turns_rolled_to_cold, 0);
    assert_eq!(r_none.episodes_archived, 0);
    assert_eq!(mem_store.active_turn_count(), 1);

    // 2. Real archive IO failure leaves active_turns intact and succeeds on retry.
    let dir = temp_dir("archive-io-fail");
    fs::create_dir_all(&dir).unwrap();
    let blocker = dir.join("archive");
    fs::write(&blocker, "not-a-directory").unwrap();

    let mut store = MemoryStore::at_root(dir.clone()).unwrap();
    let ep = store
        .segment_turn_episode("desktop", "notes", None, 2_000, true)
        .unwrap();
    let turn = ArchiveTurn {
        source_id: "io-t1".into(),
        episode_id: Some(ep),
        scope: "owner".into(),
        character_id: "aqua".into(),
        user: "冷归档失败时必须保留原对话。".into(),
        assistant: "好的，写入成功前不会移除。".into(),
        timestamp: 2_000,
    };
    store.push_active_turn(turn.clone()).unwrap();

    let err = store
        .sleep_consolidate(2_000 + EPISODE_INACTIVITY_GAP_SECS + 60, 4, || false)
        .unwrap_err();
    assert!(matches!(err, MemoryError::Io(_)));
    assert_eq!(store.active_turn_count(), 1);
    assert_eq!(store.archived_pointer_count(), 0);

    // Unblock archive directory and retry cleanly.
    fs::remove_file(&blocker).unwrap();
    let r_ok = store
        .sleep_consolidate(2_000 + EPISODE_INACTIVITY_GAP_SECS + 60, 4, || false)
        .unwrap();
    assert!(!r_ok.preempted);
    assert_eq!(r_ok.turns_rolled_to_cold, 1);
    assert_eq!(r_ok.episodes_archived, 1);
    assert_eq!(store.active_turn_count(), 0);
    let ptr = store.lookup_archive_by_source("io-t1").unwrap().clone();
    assert_eq!(store.retrieve_archived(&ptr).unwrap(), turn);

    let _ = fs::remove_dir_all(dir);
}
