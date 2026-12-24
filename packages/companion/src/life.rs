//! One local clock and one confirmed activity per pet. Both renderers acknowledge
//! steps using (revision, step). They never advance time on their own.
use serde::{Deserialize, Serialize};
use crate::reading::{BookInfo, ReadingAction, ReadingPhase, ReadingSnapshot, ReadingState, ReadingUnit};
use crate::autonomy::{distance, valid_point, AutonomyContext, Decision, DecisionRecord, DecisionSource, MotionOutcome, MotionRecord, StrollGoal, MOTION_ARRIVAL_TOLERANCE};
use std::time::{SystemTime, UNIX_EPOCH};

pub fn now_unix_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

const HOUR: u64 = 3600;
const MAX_ABSENCE: u64 = 24 * HOUR;
const HEARTBEAT: u64 = 120;
// A short walk normally ends on a renderer acknowledgement. If a renderer
// disappears first, the next poll can abandon it without advancing bedtime.
const STROLL_TIMEOUT: u64 = 15;
const MOTION_TIMEOUT: u64 = 75;
const HANDOFF_TIMEOUT: u64 = 45;
const KEEP_MOTION_RESULTS: usize = 6;
const OFFLINE_GAP: u64 = 300;
const ENERGY_UNIT: u64 = 600;
// A newly opened desktop or an accepted direct interaction is an awake visit.
// This is not a restriction on explicit nap requests, nor persisted sleep debt.
const DESKTOP_AWAKE_GRACE: u64 = 5 * 60;
const KEEP_EVENTS: usize = 6;

#[derive(Clone, Copy, Debug)]
pub struct Clock {
    pub now: u64,
    pub hour: u16,
    pub within_hour: u64,
    pub lively: bool,
    pub chibi: bool,
    pub can_read: bool,
    // Reported by the active renderer for this acknowledgement only.
    pub can_put_book: bool,
    /// Foreground inference owns the model, not an already authorized body action.
    pub busy: bool,
    /// Only a renderer poll can grant or withdraw permission to move.
    pub can_stroll: Option<bool>,
}

impl Clock {
    fn night(self) -> bool {
        self.hour >= 23 || self.hour < 6
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct LifeSnapshot {
    pub revision: u64,
    pub posture: String,
    #[serde(default)]
    pub display_posture: String,
    pub location: String,
    pub energy: u8,
    pub step: String,
    pub pending: Option<String>,
    pub outcome: String,
    pub book: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reading: Option<ReadingSnapshot>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub motion: Option<StrollGoal>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub motion_source: Option<DecisionSource>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub toys: Option<toys::ToyRound>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_decision: Option<DecisionRecord>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tail: Option<crate::autonomy::TailIntent>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tail_serial: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tail_until: Option<u64>,
    #[serde(default)]
    pub tail_private: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub recent_motion: Vec<MotionRecord>,
    pub changed_at: u64,
    /// Unix seconds. Bedtime waits for acknowledgement with next_at == 0.
    /// Stroll uses next_at as a recovery deadline.
    pub next_at: u64,
    pub recent_events: Vec<String>,
    pub save_error: bool,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
enum Activity {
    Idle,
    Sit,
    Read,
    Eat,
    Nap,
    CloseBook,
    PutBook,
    Stand,
    Stroll,
    Walk,
    SitBed,
    TuckIn,
    // Resting points after interruption. A cancelled step does not teleport
    // Aqua back to the sofa or complete the rest of the sequence.
    SofaIdle,
    BedsideSit,
    BedSit,
    DesktopSit,
    DesktopEat,
    DesktopNap,
}

use Activity::*;

impl Activity {
    // Only filter newly selected activities. Changing form preserves the
    // current activity, its location and its revision.
    fn selectable(self, clock: Clock) -> bool {
        match self {
            Idle | Nap | Stroll => true,
            Sit | Eat => clock.chibi,
            Read => clock.can_read,
            _ => false,
        }
    }

    fn from_menu(value: &str, clock: Clock) -> Result<Self, String> {
        let activity = match value {
            "idle" => Idle,
            "sit" => Sit,
            "read" => Read,
            "eat" => Eat,
            "nap" => Nap,
            "stroll" => Stroll,
            _ => return Err("不支持的生活动作。".into()),
        };
        if !activity.selectable(clock) {
            return Err("当前形态未装配该动作素材。".into());
        }
        Ok(activity)
    }

    fn frame(self) -> (&'static str, &'static str, &'static str) {
        match self {
            Idle => ("stable", "idle", "room"),
            Sit => ("stable", "sit", "sofa"),
            Read => ("stable", "read", "sofa"),
            Eat => ("stable", "eat", "sofa"),
            Nap => ("stable", "nap", "bed"),
            CloseBook => ("close_book", "read", "sofa"),
            PutBook => ("put_book", "read", "sofa"),
            Stand => ("stand", "idle", "sofa"),
            Stroll => ("stroll", "walk", "room"),
            Walk => ("walk", "walk", "room"),
            SitBed => ("sit_bed", "sit", "bedside"),
            TuckIn => ("tuck_in", "sit", "bed"),
            SofaIdle => ("stable", "idle", "sofa"),
            BedsideSit => ("stable", "sit", "bedside"),
            BedSit => ("stable", "sit", "bed"),
            DesktopSit => ("stable", "sit", "room"),
            DesktopEat => ("stable", "eat", "room"),
            DesktopNap => ("stable", "nap", "room"),
        }
    }

    fn next(self) -> Option<Self> {
        Some(match self {
            CloseBook => PutBook,
            PutBook => Stand,
            Stand => Walk,
            Walk => SitBed,
            SitBed => TuckIn,
            TuckIn => Nap,
            _ => return None,
        })
    }

    fn cancel(self) -> Self {
        match self {
            CloseBook | PutBook => Read,
            Stand => SofaIdle,
            Stroll | Walk => Idle,
            SitBed => BedsideSit,
            TuckIn => BedSit,
            other => other,
        }
    }

    fn description(self) -> &'static str {
        match self {
            Idle => "在房间里休息",
            Sit => "坐在沙发上",
            Read => "在沙发边捧书阅读",
            Eat => "在沙发上吃点心",
            Nap => "在床上睡着了",
            CloseBook => "在沙发边合书",
            PutBook => "正准备把书放在沙发边",
            Stand => "正在沙发边起身",
            Stroll => "正在房间里散步",
            Walk => "正在房间里走向床边",
            SitBed => "到了床边，正在坐下",
            TuckIn => "坐在床上，正在盖被子",
            SofaIdle => "站在沙发边",
            BedsideSit => "坐在床边",
            BedSit => "坐在床上",
            DesktopSit => "在桌面坐下休息",
            DesktopEat => "在桌面吃点心",
            DesktopNap => "在桌面小憩",
        }
    }

    fn resting(self) -> bool { matches!(self, Nap | DesktopNap) }
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
enum Outcome {
    Idle,
    Accepted,
    Declined,
    Deferred,
    Cancelled,
    Completed,
}

impl Outcome {
    fn label(self) -> &'static str {
        match self {
            Self::Idle => "idle",
            Self::Accepted => "accepted",
            Self::Declined => "declined",
            Self::Deferred => "deferred",
            Self::Cancelled => "cancelled",
            Self::Completed => "completed",
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
struct Event {
    at: u64,
    offline: bool,
    activity: Activity,
    #[serde(default)]
    woke_up: bool,
}

impl Event {
    fn label(&self) -> String {
        let source = if self.offline { "离线推演 · " } else { "" };
        let description = if self.woke_up {
            "睡醒了"
        } else if self.activity == PutBook {
            "已把书放在沙发边"
        } else {
            self.activity.description()
        };
        format!("{source}{description}")
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Life {
    revision: u64,
    #[serde(default)]
    seed: u64,
    activity: Activity,
    outcome: Outcome,
    changed_at: u64,
    next_at: u64,
    settled_at: u64,
    // Keep sub-unit precision across frequent actions and restarts.
    energy_ticks: u64,
    #[serde(skip)]
    desktop_awake_until: u64,
    // Older saves have no evidence of the handoff. Never infer one from a
    // standing pose, a menu override or an offline sleep.
    #[serde(default)]
    book_on_sofa: bool,
    // Absent in legacy saves and fixed-pose hosts. Such poses never authorize
    // textual reading progress.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    reading: Option<ReadingState>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    motion: Option<StrollGoal>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    motion_source: Option<DecisionSource>,
    // Physical desktop geometry belongs to this running host. Never replay a toy
    // position against a later workspace or import it into the conversation.
    #[serde(skip)]
    toys: Option<toys::ToyRound>,
    // An observed online wake is a one-shot opportunity, never a job to restore.
    #[serde(skip)]
    toy_wake: Option<(u64, u64)>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    last_play_at: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    last_decision: Option<DecisionRecord>,
    // A restart must never replay a transient aim at a different object.
    #[serde(skip)]
    tail: Option<(crate::autonomy::TailIntent, u64)>,
    #[serde(skip)]
    tail_serial: u64,
    #[serde(skip)]
    tail_private: bool,
    // Native cooldown survives restarts; never persist the gesture itself.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    last_own_tail: Option<(u64, u64)>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    recent_motion: Vec<MotionRecord>,
    #[serde(default)]
    events: Vec<Event>,
}

impl Life {
    pub fn new(now: u64) -> Self {
        Self {
            revision: 1,
            seed: 0,
            activity: Idle,
            outcome: Outcome::Idle,
            changed_at: now,
            settled_at: now,
            next_at: now.saturating_add(45 + now % 46),
            energy_ticks: 70 * ENERGY_UNIT,
            desktop_awake_until: 0,
            book_on_sofa: false,
            reading: None,
            motion: None,
            motion_source: None,
            toys: None,
            toy_wake: None,
            last_play_at: None,
            last_decision: None,
            tail: None,
            tail_serial: 0,
            tail_private: false,
            last_own_tail: None,
            recent_motion: Vec::new(),
            events: Vec::new(),
        }
    }

    pub fn stagger(&mut self, id: usize) {
        self.seed = id as u64 * 17;
        self.reschedule(false);
    }

    pub fn reschedule(&mut self, lively: bool) {
        if self.bedtime_pending() || self.activity.resting() || self.activity == Stroll {
            return;
        }
        self.next_at = self.changed_at.saturating_add(self.stable_duration(lively));
    }

    fn stable_duration(&self, lively: bool) -> u64 {
        let jitter = self.draw(self.changed_at);
        match (self.activity, lively, self.revision) {
            (DesktopSit, true, _) => 60 + jitter % 61,
            (DesktopSit, false, _) => 120 + jitter % 91,
            (DesktopNap, _, _) => 120 + jitter % 121,
            (Idle, true, 1) => 15 + jitter % 16,
            (Idle, false, 1) => 45 + jitter % 46,
            (Idle, true, _) => 20 + jitter % 31,
            (Idle, false, _) => 45 + jitter % 76,
            (_, true, _) => 15 + jitter % 26,
            (_, false, _) => 25 + jitter % 66,
        }
    }

    pub fn valid(&self) -> bool {
        self.energy_ticks <= 100 * ENERGY_UNIT
            && self.changed_at <= self.settled_at
            && self.events.len() <= KEEP_EVENTS
            && self.events.iter().all(|e| e.at <= self.settled_at)
            && !(self.book_on_sofa && self.posture() == "read")
            && (self.activity.next().is_some() == (self.next_at == 0))
            && (self.activity != Stroll
                || self.next_at == self.changed_at.saturating_add(if self.motion.is_some() { MOTION_TIMEOUT } else { STROLL_TIMEOUT }))
            && self.motion.as_ref().is_none_or(|goal| self.activity == Stroll && goal.valid())
            && self.motion.is_some() == self.motion_source.is_some()
            && self.recent_motion.len() <= KEEP_MOTION_RESULTS
            && self.recent_motion.iter().all(|record| valid_point(record.point) && valid_point(record.target)
                && record.at.is_none_or(|at| at <= self.settled_at))
            && (self.outcome != Outcome::Deferred || matches!(self.activity, Read | Eat | DesktopEat))
            && self.revision > 0
            && self.revision < (1 << 53)
            && self.reading.as_ref().is_none_or(|reading| reading.valid()
                && (reading.phase() != ReadingPhase::Reading || self.activity == Read))
    }

    pub fn posture(&self) -> &'static str {
        self.activity.frame().1
    }

    pub fn revision(&self) -> u64 {
        self.revision
    }

    pub fn stride_allowed(&self, revision: u64, now: u64) -> bool {
        self.revision == revision
            && matches!(self.activity, Stroll | Walk)
            && !self.stroll_expired(now)
    }

    pub fn stroll_expired(&self, now: u64) -> bool {
        self.activity == Stroll && !(self.changed_at..self.next_at).contains(&now)
    }

    pub(crate) fn energy(&self) -> u8 {
        ((self.energy_ticks + ENERGY_UNIT / 2) / ENERGY_UNIT) as u8
    }

    fn step(&self) -> &'static str {
        if self.outcome == Outcome::Deferred {
            "deferred"
        } else {
            self.activity.frame().0
        }
    }

    fn bedtime_pending(&self) -> bool {
        self.outcome == Outcome::Deferred || self.activity.next().is_some()
    }

    pub fn snapshot(&self) -> LifeSnapshot {
        LifeSnapshot {
            revision: self.revision,
            posture: self.posture().into(),
            display_posture: if self.reading.as_ref().is_some_and(|r| matches!(r.phase(), ReadingPhase::AwaitingBook | ReadingPhase::AwaitingSeat)) {
                "read".into()
            } else { self.posture().into() },
            location: self.activity.frame().2.into(),
            energy: self.energy(),
            step: self.step().into(),
            pending: self.bedtime_pending().then(|| "nap".into()),
            outcome: self.outcome.label().into(),
            book: if self.posture() == "read"
                || self.reading.as_ref().is_some_and(|r| r.phase() == ReadingPhase::AwaitingSeat) {
                "hand"
            } else if self.book_on_sofa {
                "sofa"
            } else {
                "unknown"
            }
            .into(),
            reading: self.reading.as_ref().and_then(ReadingState::snapshot),
            motion: self.motion.clone(),
            motion_source: self.motion_source,
            toys: self.toys.clone(),
            last_decision: self.last_decision,
            tail: self.tail.map(|(intent, _)| intent),
            tail_serial: self.tail.map(|_| self.tail_serial),
            tail_until: self.tail.map(|(_, until)| until),
            tail_private: self.tail.is_some() && self.tail_private,
            recent_motion: self.recent_motion.clone(),
            changed_at: self.changed_at,
            next_at: self.next_at,
            recent_events: self.events.iter().map(Event::label).collect(),
            save_error: false,
        }
    }

    pub fn directive(&self) -> String {
        self.describe_life(true)
    }

    pub fn turn_directive(&self) -> String {
        self.describe_life(false)
    }

    fn describe_life(&self, include_events: bool) -> String {
        let energy = match self.energy() {
            0..=25 => "有些累",
            26..=75 => "精力平常",
            _ => "精神不错",
        };
        let decision = match self.outcome {
            Outcome::Deferred => "，想稍后再睡",
            Outcome::Declined => "，刚婉拒了邀请",
            Outcome::Cancelled => "，已取消原来的安排",
            _ => "",
        };
        let mut text = format!(
            "当前生活: {}，{energy}{decision}",
            self.activity.description()
        );
        let reading = self.reading.as_ref().and_then(ReadingState::snapshot);
        let evidence = if include_events || reading.as_ref().is_some_and(|r| r.book.bookmark.through > 0) {
            self.reading_evidence_prompt()
        } else { None };
        let include_book = include_events || self.posture() == "read" || evidence.is_some()
            || self.reading.as_ref().is_some_and(ReadingState::accepting);
        if self.book_on_sofa {
            text.push_str("，书在沙发边");
        } else if self.posture() == "read" {
            text.push_str("，书还在手里");
        }
        if let Some(reading) = reading.filter(|_| include_book) {
            let detail = match reading.phase {
                ReadingPhase::AwaitingBook => "准备取书",
                ReadingPhase::AwaitingSeat => "已经取书，等待落座",
                ReadingPhase::Reading => "正在读书",
                ReadingPhase::Paused => "阅读暂时停下，保留书签",
                ReadingPhase::Shelved => "保留之前的书签",
            };
            text.push_str(&format!("，{detail}"));
        }
        if include_events && !self.events.is_empty() {
            let recent = &self.events[self.events.len().saturating_sub(3)..];
            let labels: Vec<_> = recent.iter().map(Event::label).collect();
            text.push_str(&format!(
                "\n过去的生活记录（仅限本人活动）: {}",
                labels.join("、")
            ));
        }
        if let Some(prompt) = evidence {
            text.push('\n');
            text.push_str(&prompt);
        }
        text
    }

    pub fn reading_catalog(&self) -> Vec<BookInfo> {
        self.reading.as_ref().map_or_else(|| ReadingState::default().catalog(), ReadingState::catalog)
    }

    /// Only the active renderer receives the next unit. Dialogue and reasoning
    /// callers should use read_evidence, which excludes unfinished units.
    pub fn reading_unit(&self) -> Option<ReadingUnit> {
        self.reading.as_ref()?.next_unit()
    }

    pub fn read_evidence(&self) -> Vec<ReadingUnit> {
        self.reading.as_ref().map_or_else(Vec::new, ReadingState::evidence)
    }

    pub fn reading_evidence_prompt(&self) -> Option<String> {
        self.reading.as_ref()?.evidence_prompt()
    }

    // A real interruption invalidates the old renderer revision even when
    // the confirmed seated pose and the exact bookmark stay unchanged.
    pub fn pause_reading(&mut self, now: u64) {
        if let Some(reading) = &mut self.reading {
            if reading.accepting() {
                reading.set_phase(ReadingPhase::Paused, now);
                self.revision += 1;
            }
        }
    }

    /// A new form owns a new renderer revision. The confirmed activity and
    /// bookmark continue; old renderer receipts cannot enter the new form.
    pub fn reading_renderer_changed(&mut self) {
        if self.reading.as_ref().is_some_and(ReadingState::accepting) {
            self.revision += 1;
        }
    }

    pub(crate) fn motion_renderer_changed(&mut self) {
        if self.motion.is_some() {
            self.revision += 1;
        }
    }

    fn prepare_reading_poll(&mut self, visible: bool, clock: &mut Clock) {
        if visible && clock.can_read && self.reading.is_none() {
            self.reading = Some(ReadingState::default());
        }
        if !visible {
            self.pause_reading(clock.now);
            clock.can_read = false;
            clock.can_stroll = Some(false);
        }
    }

    pub fn reading_poll(&mut self, visible: bool, mut clock: Clock) {
        self.prepare_reading_poll(visible, &mut clock);
        self.poll(clock);
    }

    pub(crate) fn autonomy_poll(&mut self, context: AutonomyContext, mut clock: Clock) {
        if context.pointer.is_none() && self.tail.is_some_and(|(intent, _)| intent.pointer) {
            self.tail = None;
        }
        if !context.eligible() || !self.autonomy_body_eligible()
            || self.tail.is_some_and(|(_, until)| clock.now >= until) {
            self.tail = None;
        }
        // The modern decision service, rather than the fixed-pose random
        // scheduler, owns the authorization of new desktop displacement.
        let play_blocked = self.toys.as_ref().is_some_and(|r| !context.eligible() || context.fullscreen
            || r.initiator == toys::PlayInitiator::Aqua && (!clock.lively || context.attention == crate::autonomy::Attention::Focused));
        if self.toys.as_ref().is_some_and(|r| r.beside_expired(clock.now) || play_blocked && self.motion.is_none()) {
            self.change(Idle, if play_blocked { Outcome::Cancelled } else { Outcome::Completed }, clock, false);
        }
        let manual = self.motion_source == Some(DecisionSource::Manual);
        clock.can_stroll = Some(self.activity == Stroll && context.eligible());
        if self.activity.next().is_some() && clock.now.saturating_sub(self.changed_at) >= HANDOFF_TIMEOUT {
            // Missing renderer acknowledgement is an interruption, never
            // evidence that a bedtime displacement or handoff finished.
            self.change(self.activity.cancel(), Outcome::Cancelled, clock, false);
            return;
        }
        if self.motion.is_some() && (!context.eligible() || play_blocked || (!manual && self.energy() <= 20) || self.stroll_expired(clock.now)) {
            self.record_motion(context.point, MotionOutcome::Cancelled, clock.now);
            self.change(Idle, Outcome::Cancelled, clock, false);
        }
        self.prepare_reading_poll(context.visible, &mut clock);
        self.poll_with_policy(clock, false);
    }

    pub(crate) fn cancel_private_tail(&mut self) {
        if self.tail_private { self.tail = None; }
        self.tail_private = false;
    }

    pub(crate) fn consider_own_tail(&mut self, context: AutonomyContext, clock: Clock, quiet_seconds: u64) -> bool {
        use crate::autonomy::{Attention, TailIntent};
        if quiet_seconds < 24 || clock.busy || !clock.lively || clock.night() ||
            context.fullscreen || !context.eligible() || context.pointer.is_some() ||
            matches!(context.attention, Attention::Focused | Attention::Engaged) ||
            !self.autonomy_stationary() || !self.autonomy_eligible(clock) || self.energy() < 65 ||
            self.tail.is_some() ||
            self.last_own_tail.is_some_and(|(rev, at)| rev == self.revision || clock.now.checked_sub(at).is_none_or(|age| age < 600))
        { return false; }
        // A quiet timer alone is not a reason to perform. A recent completed outing at this
        // location gives the body one brief opportunity to shift away from the approached side.
        let Some(arrival)=self.recent_motion.last().filter(|r| r.outcome==MotionOutcome::Arrived
            && r.at.and_then(|at|clock.now.checked_sub(at)).is_some_and(|age|age<=150)
            && crate::autonomy::distance(r.point,context.point)<0.035) else { return false; };
        let sign=if arrival.point[0]<0.5 { 1. } else { -1. };
        let intent=TailIntent { lift: 0.008, extension: 0.003, curl: sign * 0.010, pointer: false, seconds: 2 };
        if self.apply_autonomy(Decision::Tail(intent),DecisionSource::Offline,context,clock).is_err() { return false; }
        self.tail_private=true;
        self.last_own_tail=Some((self.revision, clock.now));
        true
    }

    pub(crate) fn autonomy_eligible(&self, clock: Clock) -> bool {
        self.toys.is_none() && !clock.busy && self.autonomy_body_eligible()
    }

    fn autonomy_body_eligible(&self) -> bool {
        self.motion_source != Some(DecisionSource::Manual) && self.energy() > 20
            && !self.bedtime_pending()
            && (self.autonomy_stationary() && !self.reading.as_ref().is_some_and(ReadingState::active)
                || self.activity == Stroll && self.motion.is_some())
    }

    pub(crate) fn autonomy_stationary(&self) -> bool {
        matches!(self.activity, Idle | Sit | SofaIdle | DesktopSit) && self.motion.is_none()
    }

    pub(crate) fn apply_autonomy(&mut self, decision: Decision, source: DecisionSource, context: AutonomyContext, clock: Clock) -> Result<(), String> {
        if !context.eligible() || !self.autonomy_eligible(clock) {
            return Err("当前活动不允许自主移动。".into());
        }
        if decision.action() == crate::autonomy::DecisionAction::Stop && self.motion.is_none() {
            return Err("当前没有等待停止的自主运动。".into());
        }
        if matches!(decision, Decision::Tail(tail) if !tail.valid() || (tail.pointer && context.pointer.is_none())) {
            return Err("尾部运动参数无效。".into());
        }
        self.last_decision = Some(DecisionRecord { source, action: decision.action() });
        match decision {
            Decision::Keep => (),
            Decision::Tail(tail) => {
                self.tail_serial = self.tail_serial.saturating_add(1);
                self.tail_private = false;
                self.tail = Some((tail, clock.now.saturating_add(u64::from(tail.seconds))));
            }
            Decision::Stop => {
                self.record_motion(context.point, MotionOutcome::Cancelled, clock.now);
                self.cancel_autonomous_motion(clock);
            }
            Decision::Move(goal) if goal.valid() && distance(goal.point, context.point) > MOTION_ARRIVAL_TOLERANCE => {
                if self.motion.as_ref() != Some(&goal) {
                    let new_target = self.motion.as_ref().is_none_or(|old| distance(old.point, goal.point) > 0.035);
                    // Small coordinate and wording variations do not abandon
                    // an ongoing trajectory or renew its authorization.
                    if !new_target && self.motion.as_ref().is_some_and(|old| {
                        old.mood == goal.mood && (old.urgency - goal.urgency).abs() <= 0.2
                            && match (old.gaze, goal.gaze) {
                                (Some(a), Some(b)) => distance(a, b) <= 0.05,
                                (None, None) => true,
                                _ => false,
                            }
                    }) {
                        return Ok(());
                    }
                    if new_target && self.motion.is_some() {
                        self.record_motion(context.point, MotionOutcome::Cancelled, clock.now);
                    }
                    self.authorize_goal(goal, source, clock);
                }
            }
            Decision::Move(_) => (),
        }
        Ok(())
    }

    fn authorize_goal(&mut self, goal: StrollGoal, source: DecisionSource, clock: Clock) {
        self.change(Stroll, Outcome::Accepted, clock, false);
        self.motion = Some(goal);
        self.motion_source = Some(source);
        self.next_at = self.changed_at.saturating_add(MOTION_TIMEOUT);
    }

    fn record_motion(&mut self, point: [f64; 2], outcome: MotionOutcome, now: u64) {
        if let Some(goal) = &self.motion {
            if valid_point(point) {
                if self.recent_motion.len() == KEEP_MOTION_RESULTS {
                    self.recent_motion.remove(0);
                }
                self.recent_motion.push(MotionRecord { point, target: goal.point, outcome, at: Some(now) });
            }
        }
    }

    pub(crate) fn motion_receipt(&mut self, revision: u64, point: [f64; 2], outcome: MotionOutcome, clock: Clock) -> Result<(), String> {
        let goal = self.motion.as_ref().ok_or("没有待确认的自主运动。")?;
        if !valid_point(point) || !self.stride_allowed(revision, clock.now)
            || outcome == MotionOutcome::Arrived && distance(goal.point, point) > MOTION_ARRIVAL_TOLERANCE {
            return Err("运动回执与当前目标不匹配。".into());
        }
        let mut toys=self.toys.take();
        self.record_motion(point, outcome, clock.now);
        self.change(Idle, if outcome == MotionOutcome::Arrived { Outcome::Completed } else { Outcome::Cancelled }, clock, false);
        if outcome == MotionOutcome::Arrived {
            if let Some(r)=toys.as_mut() {
                r.arrived(clock.now);
                self.next_at = self.next_at.max(r.dwell_until());
            }
            self.toys=toys;
        }
        Ok(())
    }

    pub(crate) fn cancel_autonomous_motion(&mut self, clock: Clock) {
        self.toy_wake = None;
        self.tail = None;
        if self.motion.is_some() || self.toys.is_some() { self.change(Idle, Outcome::Cancelled, clock, false); }
    }

    pub fn reading_action(&mut self, action: &ReadingAction, revision: u64, clock: Clock) -> Result<(), String> {
        if revision != self.revision { return Err("生活状态已更新，请刷新后再试。".into()); }
        if clock.now < self.settled_at { return Err("阅读回执时钟已失效。".into()); }
        let mut reading = self.reading.clone().unwrap_or_default();
        if let ReadingAction::GiftBook { book } = action {
            reading.gift(book.clone())?;
            self.reading = Some(reading);
            return Ok(());
        }
        if *action == ReadingAction::Interrupt {
            self.pause_reading(clock.now);
            return Ok(());
        }
        if !clock.can_read || (clock.busy && matches!(action, ReadingAction::Select { .. })) {
            return Err("当前不能确认阅读回执。".into());
        }
        let phase = reading.phase();
        let mut new_activity = None;
        match action {
            ReadingAction::Select { book } if phase == ReadingPhase::Shelved
                && matches!(self.activity, Idle | Sit | SofaIdle | DesktopSit) => {
                reading.select(book, clock.now)?;
            }
            ReadingAction::TakeBook if phase == ReadingPhase::AwaitingBook && !reading.expired(clock.now) => {
                reading.set_phase(ReadingPhase::AwaitingSeat, clock.now);
                self.book_on_sofa = false;
            }
            ReadingAction::Seat if phase == ReadingPhase::AwaitingSeat && !reading.expired(clock.now) => {
                reading.set_phase(ReadingPhase::Reading, clock.now);
                new_activity = Some(Read);
            }
            ReadingAction::Progress { unit, offset } if self.activity == Read => {
                reading.progress(*unit, *offset, clock.now)?;
            }
            ReadingAction::Resume if phase == ReadingPhase::Paused && reading.next_unit().is_some() => {
                // Resume is itself a receipt that the renderer has restored the
                // confirmed book and seated contact, and attention is back on the page.
                reading.set_phase(if self.activity == Read { ReadingPhase::Reading } else { ReadingPhase::AwaitingBook }, clock.now);
            }
            ReadingAction::Stop if reading.active() => {
                // The renderer confirms the book has been put down if seated.
                reading.set_phase(ReadingPhase::Shelved, clock.now);
                if self.activity == Read {
                    self.book_on_sofa = true;
                    new_activity = Some(Sit);
                }
            }
            _ => return Err("该阅读回执不适用于当前状态。".into()),
        }
        self.reading = Some(reading);
        if let Some(activity) = new_activity {
            self.change(activity, Outcome::Completed, clock, false);
        } else {
            self.revision += 1;
            if matches!(action, ReadingAction::Select { .. } | ReadingAction::Resume) {
                self.next_at = clock.now.saturating_add(self.stable_duration(clock.lively));
            }
        }
        Ok(())
    }

    fn settle(&mut self, until: u64) {
        let elapsed = until.saturating_sub(self.settled_at).min(MAX_ABSENCE);
        self.energy_ticks = if self.activity.resting() {
            (self.energy_ticks + elapsed * 2).min(100 * ENERGY_UNIT)
        } else {
            self.energy_ticks.saturating_sub(elapsed)
        };
        self.settled_at = self.settled_at.max(until);
    }

    // Jitter prevents independent pets drifting into lockstep while keeping a
    // fixed test clock reproducible. Timing follows the quiet/lively plugin.
    fn draw(&self, now: u64) -> u64 {
        self.revision
            .wrapping_mul(0x9e3779b97f4a7c15)
            .rotate_left(17)
            ^ now
            ^ self.seed
    }

    fn change(&mut self, activity: Activity, outcome: Outcome, clock: Clock, offline: bool) {
        // Natural online wake only: manual overrides complete/interrupt a different activity.
        self.toy_wake = (self.activity == DesktopNap && activity == Idle && outcome == Outcome::Idle && !offline
            && clock.now.saturating_sub(self.changed_at) >= toys::MIN_NAP_SECS).then_some((self.revision, clock.now));
        self.toys = None;
        self.tail = None;
        self.settle(clock.now);
        let now = self.settled_at;
        self.motion = None;
        self.motion_source = None;
        let woke_up = self.activity.resting() && !activity.resting();
        let placed = self.activity == PutBook && activity == Stand;
        let resumed = matches!(self.activity, CloseBook | PutBook) && activity == Read;
        if let Some(reading) = &mut self.reading {
            if activity != Read && reading.active() {
                reading.set_phase(ReadingPhase::Shelved, now);
            } else if activity == Read && outcome == Outcome::Deferred {
                reading.set_phase(ReadingPhase::Paused, now);
            }
        }
        if activity == Read {
            self.book_on_sofa = false;
        } else if placed {
            self.book_on_sofa = true;
        }
        if activity != self.activity
            && !resumed
            && (matches!(activity, Read | Nap | Eat | SitBed | DesktopNap)
                || placed
                || (offline && activity == Idle)
                || woke_up)
        {
            if self.events.len() == KEEP_EVENTS {
                self.events.remove(0);
            }
            self.events.push(Event {
                at: now,
                offline,
                activity: if placed { PutBook } else { activity },
                woke_up,
            });
        }
        self.activity = activity;
        self.outcome = outcome;
        self.changed_at = now;
        self.revision += 1;
        self.next_at = match activity {
            Stroll => now.saturating_add(STROLL_TIMEOUT),
            _ if activity.next().is_some() => 0,
            _ if outcome == Outcome::Deferred => now.saturating_add(20),
            Nap if clock.night() || self.energy() < 25 => now.saturating_add(15 * 60),
            _ => now.saturating_add(self.stable_duration(clock.lively)),
        };
    }

    fn start_bedtime(&mut self, clock: Clock) {
        let step = match self.activity {
            Read if clock.chibi => CloseBook,
            BedsideSit | BedSit if clock.chibi => TuckIn,
            _ => Walk,
        };
        self.change(step, Outcome::Accepted, clock, false);
    }

    fn invite(&mut self, target: Activity, clock: Clock) {
        // Even a declined invitation creates a fresh revision. Do not replay
        // the previous stride from the new physical window position.
        let on_decline = if self.activity == Stroll {
            Idle
        } else {
            self.activity
        };
        let tired = self.energy() <= 25 || clock.night();
        if target == self.activity {
            self.change(target, Outcome::Completed, clock, false);
        } else if target == Read {
            if tired || self.activity == Nap {
                self.change(on_decline, Outcome::Declined, clock, false);
            } else {
                self.change(Read, Outcome::Accepted, clock, false);
            }
        } else if !tired && self.energy() >= 90 {
            self.change(on_decline, Outcome::Declined, clock, false);
        } else if self.activity == Eat || (self.activity == Read && clock.can_read && !tired) {
            self.change(self.activity, Outcome::Deferred, clock, false);
        } else {
            self.start_bedtime(clock);
        }
    }

    pub fn act(
        &mut self,
        source: &str,
        value: &str,
        revision: u64,
        clock: Clock,
    ) -> Result<(), String> {
        if source != "menu" && revision != self.revision {
            return Err("生活状态已更新，请刷新后再试。".into());
        }
        match source {
            "menu" => {
                let activity = Activity::from_menu(value, clock)?;
                if activity == Read && self.reading.is_some() {
                    return self.request_reading(clock);
                }
                let outcome = if activity == Stroll {
                    Outcome::Accepted
                } else {
                    Outcome::Completed
                };
                self.change(activity, outcome, clock, false);
            }
            "invite" if matches!(value, "read" | "nap") && !self.bedtime_pending() => {
                let target = Activity::from_menu(value, clock)?;
                if target == Read && self.reading.is_some() {
                    if !clock.night() && self.energy() > 25 && self.activity != Nap {
                        return self.request_reading(clock);
                    }
                    self.change(self.activity, Outcome::Declined, clock, false);
                    return Ok(());
                }
                self.settle(clock.now);
                self.invite(target, clock);
            }
            "complete"
                if self.activity == Stroll
                    && self.motion.is_none()
                    && value == self.step()
                    && !self.stroll_expired(clock.now) =>
            {
                self.change(Idle, Outcome::Completed, clock, false);
            }
            "complete" if value == self.step() => {
                let next = match self.activity {
                    Walk if !clock.chibi => Nap,
                    CloseBook if clock.chibi && !clock.can_put_book => Stand,
                    PutBook if !clock.can_put_book => return Err("当前素材无法确认放书。".into()),
                    step if clock.chibi => step.next().ok_or("没有等待完成的动作。")?,
                    _ => return Err("当前形态无法完成这段动作。".into()),
                };
                let outcome = if next == Nap {
                    Outcome::Completed
                } else {
                    Outcome::Accepted
                };
                self.change(next, outcome, clock, false);
            }
            "cancel"
                if (self.bedtime_pending() || self.activity == Stroll)
                    && (value.is_empty() || value == self.step()) =>
            {
                self.change(self.activity.cancel(), Outcome::Cancelled, clock, false)
            }
            "autonomous" if value == self.posture() => (), // observed frame, never a new timer
            _ => return Err("该动作不适用于当前生活状态。".into()),
        }
        Ok(())
    }

    fn request_reading(&mut self, clock: Clock) -> Result<(), String> {
        let reading = self.reading.as_ref().ok_or("阅读功能尚未装配。")?;
        if reading.active() { return Ok(()); }
        let book = reading.choose(self.draw(clock.now)).ok_or("没有未读完的读物。")?;
        self.reading_action(&ReadingAction::Select { book }, self.revision, clock)
    }

    fn choose(&self, clock: Clock) -> Activity {
        if self.activity != Idle {
            return Idle;
        }
        let roll = self.draw(clock.now) % 100;
        // Keep the walking and sleep probabilities independent of the
        // available poses. An unavailable activity leaves Aqua idle.
        let stroll_weight = match (clock.chibi, clock.lively) {
            (true, true) => 34,
            (true, false) => 22,
            (false, true) => 28,
            (false, false) => 12,
        };
        let activity = if clock.can_stroll == Some(true) && roll < stroll_weight {
            Stroll
        } else if roll < if clock.lively { 38 } else { 40 } {
            Sit
        } else if roll < if clock.lively { 66 } else { 70 } {
            Read
        } else if roll < if clock.lively { 85 } else { 90 } {
            Nap
        } else {
            Eat
        };
        if activity.selectable(clock) {
            activity
        } else {
            Idle
        }
    }

    pub fn needs_recovery(&self, now: u64) -> bool {
        matches!(self.activity, Stroll | PutBook)
            || self.reading.as_ref().is_some_and(ReadingState::accepting)
            || now.saturating_sub(self.settled_at) >= OFFLINE_GAP
    }

    pub fn poll(&mut self, clock: Clock) {
        self.poll_with_policy(clock, true);
    }

    fn poll_with_policy(&mut self, clock: Clock, night_bedtime: bool) {
        if self.reading.as_ref().is_some_and(|r| !clock.can_read || r.expired(clock.now)) {
            self.pause_reading(clock.now);
        }
        if self.activity == Stroll {
            if clock.can_stroll == Some(false) || self.stroll_expired(clock.now) {
                self.change(Idle, Outcome::Cancelled, clock, false);
            }
            return;
        }
        if clock.now < self.settled_at {
            return;
        }
        if !night_bedtime && clock.busy && self.activity.resting() {
            self.desktop_user_awake(clock);
            return;
        }
        let elapsed = clock.now - self.settled_at;
        let due = self.next_at;
        if due == 0 || clock.now < due || clock.busy {
            if elapsed >= HEARTBEAT {
                self.settle(clock.now);
            }
            return;
        }
        self.settle(clock.now);
        let desktop_can_nap = clock.now >= self.desktop_awake_until;
        if !night_bedtime && self.activity.resting() {
            // A desktop nap ends at its own bounded timer, even at night.
            self.change(Idle, Outcome::Idle, clock, false);
            self.desktop_awake_grace(clock);
        } else if self.activity.resting() && (clock.night() || self.energy() < 40) {
            self.next_at = clock.now.saturating_add(15 * 60);
        } else if !night_bedtime && self.reading.as_ref().is_some_and(ReadingState::accepting) {
            // No autonomous sleep can interrupt a confirmed visible reading session.
            self.next_at = clock.now.saturating_add(self.stable_duration(clock.lively));
        } else if !self.activity.resting()
            && (self.bedtime_pending() || night_bedtime && clock.night()
                || self.energy() <= 20 && (night_bedtime || desktop_can_nap))
        {
            self.start_rest(clock, !night_bedtime);
        } else {
            let mut target = self.choose(clock);
            if !night_bedtime && target == Nap && (!desktop_can_nap || self.energy() > 40) {
                target = Idle;
            }
            if target == Nap {
                self.start_rest(clock, !night_bedtime);
            } else if self.reading.as_ref().is_some_and(ReadingState::accepting) {
                // A current reading receipt keeps a normal session open beyond
                // the short fixed-pose timer. Fatigue and bedtime still win.
                self.next_at = clock.now.saturating_add(self.stable_duration(clock.lively));
            } else if target == Read && self.reading.is_some() {
                if self.reading.as_ref().is_some_and(ReadingState::active)
                    || self.request_reading(clock).is_err() {
                    self.change(Idle, Outcome::Idle, clock, false);
                }
            } else {
                let target = if !night_bedtime { match target { Sit => DesktopSit, Eat => DesktopEat, other => other } } else { target };
                self.change(target, Outcome::Idle, clock, false);
            }
        }
    }

    // At most one sleep and one wake-up. The cursor and the events they
    // produced are saved together, including when the system clock jumps.
    pub fn recover(&mut self, clock: Clock) {
        self.recover_with_policy(clock, false);
    }

    fn recover_with_policy(&mut self, clock: Clock, desktop: bool) {
        if !self.needs_recovery(clock.now) {
            return;
        }
        self.pause_reading(clock.now);
        if !matches!(self.activity, Stroll | PutBook)
            && clock.now.saturating_sub(self.settled_at) < OFFLINE_GAP {
            return;
        }
        // Replay an interrupted handoff in the new renderer, but invalidate
        // any acknowledgement issued by the previous one.
        if self.activity == PutBook && clock.now.saturating_sub(self.settled_at) < OFFLINE_GAP {
            self.revision += 1;
            return;
        }
        // A restarted process owns a new window. Never replay an unfinished
        // displacement. Retain the offline interval for normal sleep/wake.
        if self.activity == Stroll {
            if clock.now.saturating_sub(self.settled_at) < OFFLINE_GAP {
                self.change(Idle, Outcome::Cancelled, clock, false);
                return;
            }
            let stopped = Clock {
                now: self.settled_at,
                ..clock
            };
            self.change(Idle, Outcome::Cancelled, stopped, false);
        }
        // After a long restart, settle an interrupted move at the last safe
        // position. No renderer acknowledged that Aqua ever reached the bed.
        if self.activity.next().is_some() {
            self.change(self.activity.cancel(), Outcome::Cancelled, clock, false);
            return;
        }
        let now = clock.now;
        let gap = (now - self.settled_at).min(MAX_ABSENCE);
        let start = now - gap;
        self.settled_at = start;
        let since_bedtime = ((u64::from(clock.hour) + 1) % 24) * HOUR + clock.within_hour;
        let crossed_bedtime = gap >= since_bedtime;
        if !self.activity.resting() && (self.bedtime_pending() || clock.night() || crossed_bedtime) {
            let at = if self.bedtime_pending() {
                self.next_at.max(start).min(now)
            } else {
                now.saturating_sub(since_bedtime).max(start)
            };
            self.change(if desktop { DesktopNap } else { Nap }, Outcome::Completed, Clock { now: at, ..clock }, true);
        }
        if self.activity.resting() && !clock.night() && now >= self.next_at {
            let awake = now
                .saturating_sub(u64::from(clock.hour.saturating_sub(6)) * HOUR + clock.within_hour);
            let at = if awake > self.settled_at { awake } else { now };
            self.settle(at);
            if self.energy() >= 40 {
                self.change(Idle, Outcome::Completed, Clock { now: at, ..clock }, true);
            }
        } else if !self.activity.resting() && now >= self.next_at {
            self.change(Idle, Outcome::Idle, clock, true);
        }
        self.settle(now);
        if self.next_at <= now {
            self.next_at = now.saturating_add(60);
        }
    }
}

#[path = "life_toys.rs"]
pub mod toys;

#[path = "life_desktop.rs"]
mod desktop;

#[cfg(test)]
#[path = "life_tests.rs"]
mod tests;
