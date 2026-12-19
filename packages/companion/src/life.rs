//! One local clock and one confirmed activity per pet. Both renderers acknowledge
//! steps using (revision, step). They never advance time on their own.
use serde::{Deserialize, Serialize};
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
const OFFLINE_GAP: u64 = 300;
const ENERGY_UNIT: u64 = 600;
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
    pub busy: bool,
    /// Only a renderer poll can grant or withdraw permission to move.
    pub can_stroll: Option<bool>,
}

impl Clock {
    fn night(self) -> bool {
        self.hour >= 23 || self.hour < 6
    }
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct LifeSnapshot {
    pub revision: u64,
    pub posture: String,
    pub location: String,
    pub energy: u8,
    pub step: String,
    pub pending: Option<String>,
    pub outcome: String,
    pub book: String,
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
        }
    }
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

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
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
    // Older saves have no evidence of the handoff. Never infer one from a
    // standing pose, a menu override or an offline sleep.
    #[serde(default)]
    book_on_sofa: bool,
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
            book_on_sofa: false,
            events: Vec::new(),
        }
    }

    pub fn stagger(&mut self, id: usize) {
        self.seed = id as u64 * 17;
        self.reschedule(false);
    }

    pub fn reschedule(&mut self, lively: bool) {
        if self.bedtime_pending() || matches!(self.activity, Nap | Stroll) {
            return;
        }
        self.next_at = self.changed_at.saturating_add(self.stable_duration(lively));
    }

    fn stable_duration(&self, lively: bool) -> u64 {
        let jitter = self.draw(self.changed_at);
        match (self.activity, lively, self.revision) {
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
                || self.next_at == self.changed_at.saturating_add(STROLL_TIMEOUT))
            && (self.outcome != Outcome::Deferred || matches!(self.activity, Read | Eat))
            && self.revision > 0
            && self.revision < (1 << 53)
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

    fn energy(&self) -> u8 {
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
            location: self.activity.frame().2.into(),
            energy: self.energy(),
            step: self.step().into(),
            pending: self.bedtime_pending().then(|| "nap".into()),
            outcome: self.outcome.label().into(),
            book: if self.posture() == "read" {
                "hand"
            } else if self.book_on_sofa {
                "sofa"
            } else {
                "unknown"
            }
            .into(),
            changed_at: self.changed_at,
            next_at: self.next_at,
            recent_events: self.events.iter().map(Event::label).collect(),
            save_error: false,
        }
    }

    pub fn directive(&self) -> String {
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
        if self.book_on_sofa {
            text.push_str("，书在沙发边");
        } else if self.posture() == "read" {
            text.push_str("，书还在手里");
        }
        if !self.events.is_empty() {
            let recent = &self.events[self.events.len().saturating_sub(3)..];
            let labels: Vec<_> = recent.iter().map(Event::label).collect();
            text.push_str(&format!(
                "\n过去的生活记录（仅限本人活动）: {}",
                labels.join("、")
            ));
        }
        text
    }

    fn settle(&mut self, until: u64) {
        let elapsed = until.saturating_sub(self.settled_at).min(MAX_ABSENCE);
        self.energy_ticks = if self.activity == Nap {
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
        self.settle(clock.now);
        let now = self.settled_at;
        let woke_up = self.activity == Nap && activity != Nap;
        let placed = self.activity == PutBook && activity == Stand;
        let resumed = matches!(self.activity, CloseBook | PutBook) && activity == Read;
        if activity == Read {
            self.book_on_sofa = false;
        } else if placed {
            self.book_on_sofa = true;
        }
        if activity != self.activity
            && !resumed
            && (matches!(activity, Read | Nap | Eat | SitBed)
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
                let outcome = if activity == Stroll {
                    Outcome::Accepted
                } else {
                    Outcome::Completed
                };
                self.change(activity, outcome, clock, false);
            }
            "invite" if matches!(value, "read" | "nap") && !self.bedtime_pending() => {
                let target = Activity::from_menu(value, clock)?;
                self.settle(clock.now);
                self.invite(target, clock);
            }
            "complete"
                if self.activity == Stroll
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
            || now.saturating_sub(self.settled_at) >= OFFLINE_GAP
    }

    pub fn poll(&mut self, clock: Clock) {
        if self.activity == Stroll {
            if clock.can_stroll == Some(false) || self.stroll_expired(clock.now) {
                self.change(Idle, Outcome::Cancelled, clock, false);
            }
            return;
        }
        if clock.now < self.settled_at {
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
        if self.activity == Nap && (clock.night() || self.energy() < 40) {
            self.next_at = clock.now.saturating_add(15 * 60);
        } else if self.activity != Nap
            && (self.bedtime_pending() || clock.night() || self.energy() <= 20)
        {
            self.start_bedtime(clock);
        } else {
            let target = self.choose(clock);
            if target == Nap {
                self.start_bedtime(clock);
            } else {
                self.change(target, Outcome::Idle, clock, false);
            }
        }
    }

    // At most one sleep and one wake-up. The cursor and the events they
    // produced are saved together, including when the system clock jumps.
    pub fn recover(&mut self, clock: Clock) {
        if !self.needs_recovery(clock.now) {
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
        if self.activity != Nap && (self.bedtime_pending() || clock.night() || crossed_bedtime) {
            let at = if self.bedtime_pending() {
                self.next_at.max(start).min(now)
            } else {
                now.saturating_sub(since_bedtime).max(start)
            };
            self.change(Nap, Outcome::Completed, Clock { now: at, ..clock }, true);
        }
        if self.activity == Nap && !clock.night() && now >= self.next_at {
            let awake = now
                .saturating_sub(u64::from(clock.hour.saturating_sub(6)) * HOUR + clock.within_hour);
            let at = if awake > self.settled_at { awake } else { now };
            self.settle(at);
            if self.energy() >= 40 {
                self.change(Idle, Outcome::Completed, Clock { now: at, ..clock }, true);
            }
        } else if self.activity != Nap && now >= self.next_at {
            self.change(Idle, Outcome::Idle, clock, true);
        }
        self.settle(now);
        if self.next_at <= now {
            self.next_at = now.saturating_add(60);
        }
    }
}

#[cfg(test)]
mod tests {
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
}
