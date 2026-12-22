use super::life::{now_unix_secs, Clock, Life, LifeSnapshot};
use serde::{Deserialize, Serialize};
use std::time::{Duration, Instant};
use windows_sys::Win32::Foundation::SYSTEMTIME;

extern "system" {
    fn GetLocalTime(lpSystemTime: *mut SYSTEMTIME);
}

const TOUCH_COOLDOWN: Duration = Duration::from_secs(2);
const DECAY_PER_MIN: f32 = 0.05;

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Scene {
    Chat,
    LateNight,
    QuietWork,
    Rest,
}

impl Scene {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Chat => "chat",
            Self::LateNight => "late_night",
            Self::QuietWork => "quiet_work",
            Self::Rest => "rest",
        }
    }

    pub fn derive(period: &str, posture: &str, energy: u8) -> Self {
        if matches!(posture, "nap" | "eat") {
            Self::Rest
        } else if matches!(posture, "read" | "working" | "thinking") {
            Self::QuietWork
        } else if period == "深夜" && energy <= 40 {
            Self::LateNight
        } else {
            Self::Chat
        }
    }
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct BodyState {
    pub form: String,
    pub autonomy_mode: String,
}

#[derive(Clone, Debug)]
struct AffectBuffer {
    valence: f32,
    arousal: f32,
    annoyance: f32,
    last_updated: Instant,
    last_touch_at: [Option<Instant>; 3],
}

impl AffectBuffer {
    fn new(now: Instant) -> Self {
        Self {
            valence: 0.0,
            arousal: 0.0,
            annoyance: 0.0,
            last_updated: now,
            last_touch_at: [None, None, None],
        }
    }

    fn decay(&mut self, now: Instant) {
        let dt = now.saturating_duration_since(self.last_updated);
        if dt.is_zero() {
            return;
        }
        self.fade(dt);
        self.last_updated = now;
    }

    fn fade(&mut self, dt: Duration) {
        let step = DECAY_PER_MIN * (dt.as_secs_f32() / 60.0);
        self.valence = move_toward_zero(self.valence, step).clamp(-1.0, 1.0);
        self.arousal = (self.arousal - step).clamp(0.0, 1.0);
        self.annoyance = (self.annoyance - step).clamp(0.0, 1.0);
    }

    fn apply_touch(&mut self, kind: &str, now: Instant) -> bool {
        let (idx, dv, da, dn): (usize, f32, f32, f32) = match kind {
            "pet" => (0, 0.20, 0.10, -0.20),
            "poke" => (1, -0.10, 0.15, 0.25),
            "tail" => (2, -0.05, 0.20, 0.25),
            _ => return false,
        };
        if self.last_touch_at[idx].is_some_and(|prev| now.saturating_duration_since(prev) < TOUCH_COOLDOWN) {
            return false;
        }
        self.decay(now);
        self.valence = (self.valence + dv.clamp(-0.25, 0.20)).clamp(-1.0, 1.0);
        self.arousal = (self.arousal + da.clamp(-0.20, 0.20)).clamp(0.0, 1.0);
        self.annoyance = (self.annoyance + dn.clamp(-0.20, 0.25)).clamp(0.0, 1.0);
        self.last_touch_at[idx] = Some(now);
        true
    }

    fn resolve_mood(&self, current_mood: &str, scene: Scene, posture: &str, energy: u8) -> &'static str {
        if posture == "nap" {
            return "sleepy";
        }
        if current_mood == "pouty" {
            if self.annoyance > 0.20 {
                return "pouty";
            }
        } else if self.annoyance >= 0.45 {
            return "pouty";
        }
        if current_mood == "cheerful" && self.valence > 0.15 {
            return "cheerful";
        }
        if self.valence >= 0.35 {
            return "cheerful";
        }
        if energy <= 25 || scene == Scene::LateNight {
            return "sleepy";
        }
        if scene == Scene::QuietWork {
            return "focused";
        }
        "calm"
    }
}

fn move_toward_zero(v: f32, step: f32) -> f32 {
    if v > 0.0 {
        (v - step).max(0.0)
    } else if v < 0.0 {
        (v + step).min(0.0)
    } else {
        0.0
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct WorldStateSnapshot {
    pub form: String,
    pub posture: String,
    pub life: LifeSnapshot,
    pub autonomy_mode: String,
    pub scene: Scene,
    pub period: String,
    pub weekday: String,
    pub mood: String,
    pub interactions: Vec<String>,
    pub epoch: u64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct LifeRecord {
    pub version: u32,
    pub life: Life,
    #[serde(default)]
    affect: [f32; 3],
    #[serde(default)]
    mood: String,
    #[serde(default)]
    saved_at: u64,
}

pub struct WorldState {
    pub body: BodyState,
    has_reading: bool,
    pub life: Life,
    pub save_error: bool,
    pub period: String,
    pub weekday: String,
    pub mood: String,
    pub interactions: Vec<String>,
    pub epoch: u64,
    affect: AffectBuffer,
}

pub fn period_from_hour(hour: u16) -> &'static str {
    match hour {
        5..=6 => "清晨",
        7..=10 => "上午",
        11..=12 => "中午",
        13..=16 => "下午",
        17..=18 => "傍晚",
        19..=22 => "晚上",
        _ => "深夜",
    }
}

pub fn weekday_name(dow: u16) -> &'static str {
    match dow {
        1 => "周一",
        2 => "周二",
        3 => "周三",
        4 => "周四",
        5 => "周五",
        6 => "周六",
        _ => "周日",
    }
}

fn local_clock() -> (u16, u16, u64) {
    // SAFETY: GetLocalTime writes all fields of the provided valid SYSTEMTIME pointer.
    unsafe {
        let mut st: SYSTEMTIME = std::mem::zeroed();
        GetLocalTime(&mut st);
        (st.wHour, st.wDayOfWeek, u64::from(st.wMinute) * 60 + u64::from(st.wSecond))
    }
}

impl WorldState {
    pub fn new(form: &str, has_reading: bool) -> Self {
        let now = Instant::now();
        let (hour, dow, _) = local_clock();
        let period = period_from_hour(hour).to_owned();
        let life = Life::new(now_unix_secs());
        let mood = "calm".to_owned();
        Self {
            body: BodyState {
                form: if form == "mature" { "mature" } else { "q" }.to_owned(),
                autonomy_mode: "quiet".to_owned(),
            },
            has_reading,
            life,
            save_error: false,
            period,
            weekday: weekday_name(dow).to_owned(),
            mood,
            interactions: Vec::new(),
            epoch: 0,
            affect: AffectBuffer::new(now),
        }
    }

    pub fn scene(&self) -> Scene {
        Scene::derive(&self.period, self.life.posture(), self.life.energy())
    }

    fn sync_mood(&mut self) {
        let scene = self.scene();
        self.mood = self.affect.resolve_mood(&self.mood, scene, self.life.posture(), self.life.energy()).to_owned();
    }

    pub fn refresh_clock(&mut self, now: Instant) {
        let (hour, dow, _) = local_clock();
        self.refresh_with_clock(now, hour, dow);
    }

    pub fn refresh_with_clock(&mut self, now: Instant, hour: u16, dow: u16) {
        self.period = period_from_hour(hour).to_owned();
        self.weekday = weekday_name(dow).to_owned();
        self.affect.decay(now);
        self.sync_mood();
    }

    pub fn set_form(&mut self, form: &str) {
        let form = if form == "mature" { "mature" } else { "q" };
        if self.body.form != form {
            self.life.reading_renderer_changed();
            self.life.motion_renderer_changed();
            self.body.form = form.to_owned();
        }
    }

    pub fn set_autonomy(&mut self, mode: &str) {
        self.body.autonomy_mode = if mode == "lively" { "lively" } else { "quiet" }.to_owned();
        self.life.reschedule(mode == "lively");
    }

    pub fn clock(&self, busy: bool) -> Clock {
        let (hour, _, within_hour) = local_clock();
        Clock {
            now: now_unix_secs(),
            hour,
            within_hour,
            lively: self.body.autonomy_mode == "lively",
            chibi: self.body.form == "q",
            can_read: self.body.form == "q" || self.has_reading,
            can_put_book: false,
            busy,
            can_stroll: None,
        }
    }

    pub fn life_record(&self, saved_at: u64) -> LifeRecord {
        LifeRecord {
            version: 1,
            life: self.life.clone(),
            affect: [self.affect.valence, self.affect.arousal, self.affect.annoyance],
            mood: self.mood.clone(),
            saved_at,
        }
    }

    pub fn restore_life(&mut self, record: LifeRecord, now: u64) {
        if record.version != 1 || !record.life.valid() { return; }
        self.life = record.life;
        let [v, a, n] = record.affect;
        self.affect.valence = v.clamp(-1.0, 1.0);
        self.affect.arousal = a.clamp(0.0, 1.0);
        self.affect.annoyance = n.clamp(0.0, 1.0);
        self.affect.fade(Duration::from_secs(now.saturating_sub(record.saved_at)));
        self.mood = record.mood;
        self.sync_mood();
    }

    pub fn life_snapshot(&self) -> LifeSnapshot {
        let mut snapshot = self.life.snapshot();
        snapshot.save_error = self.save_error;
        snapshot
    }

    // Only accepted touches write these monotonic, session-local receipts.
    pub(crate) fn recent_direct_contact(&self, at: Instant) -> Option<Duration> {
        self.last_direct_contact_age(at).filter(|age| *age < TOUCH_COOLDOWN)
    }
    pub(crate) fn last_direct_contact_age(&self, at: Instant) -> Option<Duration> {
        self.affect.last_touch_at.iter().flatten().max().and_then(|&t| at.checked_duration_since(t))
    }

    pub fn record_touch(&mut self, touch_type: &str, now: Instant) -> bool {
        if !self.affect.apply_touch(touch_type, now) {
            return false;
        }
        if self.interactions.len() >= 3 {
            self.interactions.remove(0);
        }
        self.interactions.push(touch_type.to_owned());
        self.sync_mood();
        true
    }

    pub fn consume_interactions(&mut self) {
        self.interactions.clear();
    }

    pub fn snapshot(&self) -> WorldStateSnapshot {
        WorldStateSnapshot {
            form: self.body.form.clone(),
            posture: self.life.posture().into(),
            life: self.life_snapshot(),
            autonomy_mode: self.body.autonomy_mode.clone(),
            scene: self.scene(),
            period: self.period.clone(),
            weekday: self.weekday.clone(),
            mood: self.mood.clone(),
            interactions: self.interactions.clone(),
            epoch: self.epoch,
        }
    }

    pub fn compile_directive(&self, extra_recall: Option<&str>) -> String {
        self.compile_turn_directive(extra_recall, &self.interactions)
    }

    pub fn compile_turn_directive(&self, extra_recall: Option<&str>, interactions: &[String]) -> String {
        let form_zh = if self.body.form == "mature" { "常规版" } else { "Q版" };
        let mut lines = vec![
            "<runtime_directive>".to_owned(),
            format!("时段: {} · {} | 形态: {}", self.weekday, self.period, form_zh),
            self.life.turn_directive(),
        ];
        if !interactions.is_empty() {
            let events: Vec<&'static str> = interactions
                .iter()
                .filter_map(|k| match k.as_str() {
                    "pet" => Some("被轻摸了头"),
                    "poke" => Some("被戳了一下"),
                    "tail" => Some("尾巴被碰了一下"),
                    _ => None,
                })
                .collect();
            if !events.is_empty() {
                lines.push(format!("刚发生: {}", events.join("、")));
            }
        }
        // Life already describes the activity. Don't give the speaker a
        // second animation id to parrot, or narrate a neutral baseline.
        if let Some(label) = match self.mood.as_str() {
            "sleepy" => Some("困倦"),
            "cheerful" => Some("愉快"),
            "focused" => Some("专注"),
            "pouty" => Some("有些不悦"),
            _ => None,
        } {
            lines.push(format!("心情: {label}"));
        }
        if let Some(recall) = extra_recall.map(str::trim).filter(|s| !s.is_empty()) {
            lines.push(format!("[recall] {recall}"));
        }
        lines.push("</runtime_directive>".to_owned());
        lines.join("\n")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recent_contact_requires_an_accepted_unexpired_receipt() {
        let mut w = WorldState::new("q", false);
        let t = Instant::now();
        assert!(!w.record_touch("background", t));
        assert_eq!(w.recent_direct_contact(t), None);
        assert!(w.record_touch("pet", t));
        assert!(!w.record_touch("pet", t + Duration::from_millis(500)));
        assert_eq!(w.recent_direct_contact(t + Duration::from_millis(750)), Some(Duration::from_millis(750)));
        assert_eq!(w.recent_direct_contact(t + TOUCH_COOLDOWN), None);
    }

    #[test]
    fn affect_step_cap_cooldown_hysteresis_and_decay() {
        let t0 = Instant::now();
        let mut ws = WorldState::new("q", false);
        ws.refresh_with_clock(t0, 14, 3);
        assert_eq!(ws.period, "下午");
        assert_eq!(ws.scene(), Scene::Chat);
        assert_eq!(ws.mood, "calm");

        // Cooldown blocks rapid duplicate touches of the same kind within 2s.
        ws.record_touch("pet", t0);
        ws.record_touch("pet", t0 + Duration::from_millis(500));
        assert_eq!(ws.interactions, vec!["pet"]);
        assert_eq!(ws.mood, "calm"); // 0.20 < 0.35 enter threshold

        // Second pet after cooldown crosses 0.35 -> cheerful.
        ws.record_touch("pet", t0 + Duration::from_secs(3));
        assert_eq!(ws.mood, "cheerful"); // valence = 0.40

        // Single poke lowers valence by -0.10 to 0.30 (> 0.15 exit threshold -> stays cheerful).
        ws.record_touch("poke", t0 + Duration::from_secs(4));
        assert_eq!(ws.mood, "cheerful");

        // Poke cooldown prevents immediate double-poke, tail after 1s pushes annoyance to 0.50 >= 0.45 -> pouty.
        ws.record_touch("tail", t0 + Duration::from_secs(5));
        assert_eq!(ws.mood, "pouty");

        // Decay after 10 minutes lowers annoyance by 0.50 -> <= 0.20 -> leaves pouty.
        ws.refresh_with_clock(t0 + Duration::from_secs(5 + 600), 14, 3);
        assert_ne!(ws.mood, "pouty");
        assert_eq!(ws.mood, "calm");

        // Night alone describes the time. The rested body stays awake.
        ws.refresh_with_clock(t0 + Duration::from_secs(6 + 600), 23, 3);
        assert_eq!(ws.period, "深夜");
        assert_eq!(ws.scene(), Scene::Chat);
        assert_eq!(ws.mood, "calm");
        assert_eq!(Scene::derive("深夜", "idle", 35), Scene::LateNight);
        assert_eq!(Scene::derive("深夜", "read", 70), Scene::QuietWork);
    }

    #[test]
    fn scene_derivation_and_directive_compilation_stay_clean() {
        let t0 = Instant::now();
        let mut ws = WorldState::new("mature", true);
        ws.refresh_with_clock(t0, 10, 1);
        assert_eq!(ws.scene(), Scene::Chat);

        let clock = ws.clock(false);
        ws.life.act("menu", "read", 0, clock).unwrap();
        ws.refresh_with_clock(t0, 10, 1);
        assert_eq!(ws.scene(), Scene::QuietWork);
        assert_eq!(ws.mood, "focused");

        ws.set_form("q");
        let clock = ws.clock(false);
        ws.life.act("menu", "eat", 0, clock).unwrap();
        ws.set_form("mature");
        assert_eq!(ws.life.posture(), "eat");
        ws.refresh_with_clock(t0 + Duration::from_secs(1), 10, 1);
        assert_eq!(ws.scene(), Scene::Rest);

        ws.record_touch("pet", t0 + Duration::from_secs(3));
        let dir = ws.compile_directive(Some("之前聊过小鲸鱼"));
        assert!(dir.starts_with("<runtime_directive>\n"));
        assert!(dir.contains("形态: 常规版"));
        assert!(dir.contains("刚发生: 被轻摸了头"));
        assert!(dir.contains("[recall] 之前聊过小鲸鱼"));
        assert!(dir.ends_with("\n</runtime_directive>"));
        // Raw affect floats must never leak into directive or snapshot JSON.
        assert!(!dir.contains("0."));
        let snap_json = serde_json::to_string(&ws.snapshot()).unwrap();
        assert!(!snap_json.contains("relationship"));
        assert!(!snap_json.contains("capabilities"));
        assert!(!snap_json.contains("valence"));
        assert!(!snap_json.contains("annoyance"));
    }

    #[test]
    fn restore_migrates_optional_fields_and_decays_only_saved_affect() {
        let start = Instant::now();
        let mut original = WorldState::new("mature", false);
        original.record_touch("pet", start);
        original.record_touch("pet", start + Duration::from_secs(3));
        assert_eq!(original.mood, "cheerful");
        let saved = original.life_record(100);
        let mut restored = WorldState::new("q", false);
        restored.restore_life(saved.clone(), 103);
        assert_eq!(restored.mood, "cheerful");
        assert_eq!(restored.body.form, "q");
        assert!(restored.interactions.is_empty());
        restored.restore_life(saved.clone(), 3700);
        assert_ne!(restored.mood, "cheerful");
        let mut legacy = serde_json::json!({ "version": 1, "life": saved.life });
        legacy["life"].as_object_mut().unwrap().remove("events");
        legacy["life"].as_object_mut().unwrap().remove("seed");
        restored.restore_life(serde_json::from_value(legacy).unwrap(), 3700);
        assert_eq!(restored.life_snapshot(), original.life_snapshot());
        let mut invalid = serde_json::to_value(saved).unwrap();
        invalid["life"]["energy_ticks"] = serde_json::json!(9000000);
        restored.restore_life(serde_json::from_value(invalid).unwrap(), 3700);
        assert_eq!(restored.life_snapshot(), original.life_snapshot());
    }
}
