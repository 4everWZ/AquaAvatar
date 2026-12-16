use serde::{Deserialize, Serialize};
use std::time::{Duration, Instant};
use windows_sys::Win32::Foundation::SYSTEMTIME;

extern "system" {
    fn GetLocalTime(lpSystemTime: *mut SYSTEMTIME);
}

const MOOD_DECAY: Duration = Duration::from_secs(15 * 60);
const POKE_WINDOW: Duration = Duration::from_secs(10);

#[derive(Clone, Debug, Default, Eq, PartialEq, Serialize, Deserialize)]
pub struct Capabilities {
    pub vision: bool,
    pub audio: bool,
    pub desktop_control: bool,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct WorldStateSnapshot {
    pub form: String,
    pub posture: String,
    pub autonomy_mode: String,
    pub period: String,
    pub weekday: String,
    pub mood: String,
    pub interactions: Vec<String>,
    pub relationship: String,
    pub capabilities: Capabilities,
    pub epoch: u64,
}

pub struct WorldState {
    pub form: String,
    pub posture: String,
    pub autonomy_mode: String,
    pub period: String,
    pub weekday: String,
    pub mood: String,
    pub interactions: Vec<String>,
    pub relationship: String,
    pub capabilities: Capabilities,
    pub epoch: u64,
    last_mood_at: Option<Instant>,
    recent_pokes: Vec<Instant>,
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

fn local_clock() -> (u16, u16) {
    // SAFETY: GetLocalTime writes all fields of the provided valid SYSTEMTIME pointer.
    unsafe {
        let mut st: SYSTEMTIME = std::mem::zeroed();
        GetLocalTime(&mut st);
        (st.wHour, st.wDayOfWeek)
    }
}

impl WorldState {
    pub fn new(form: &str) -> Self {
        let (hour, dow) = local_clock();
        let period = period_from_hour(hour).to_owned();
        let mood = if period == "深夜" { "sleepy" } else { "calm" }.to_owned();
        Self {
            form: if form == "mature" { "mature" } else { "q" }.to_owned(),
            posture: "idle".to_owned(),
            autonomy_mode: "quiet".to_owned(),
            period,
            weekday: weekday_name(dow).to_owned(),
            mood,
            interactions: Vec::new(),
            relationship: "familiar".to_owned(),
            capabilities: Capabilities::default(),
            epoch: 0,
            last_mood_at: None,
            recent_pokes: Vec::new(),
        }
    }

    pub fn refresh_clock(&mut self, now: Instant) {
        let (hour, dow) = local_clock();
        self.refresh_with_clock(now, hour, dow);
    }

    pub fn refresh_with_clock(&mut self, now: Instant, hour: u16, dow: u16) {
        self.period = period_from_hour(hour).to_owned();
        self.weekday = weekday_name(dow).to_owned();
        if let Some(at) = self.last_mood_at {
            if now.duration_since(at) >= MOOD_DECAY {
                self.mood = if self.period == "深夜" || self.posture == "nap" {
                    "sleepy"
                } else {
                    "calm"
                }
                .to_owned();
                self.last_mood_at = None;
            }
        } else if self.period == "深夜" && self.mood == "calm" {
            self.mood = "sleepy".to_owned();
        }
    }

    pub fn set_form(&mut self, form: &str) {
        self.form = if form == "mature" { "mature" } else { "q" }.to_owned();
    }

    pub fn set_autonomy(&mut self, mode: &str) {
        self.autonomy_mode = if mode == "lively" { "lively" } else { "quiet" }.to_owned();
    }

    pub fn set_posture(&mut self, posture: &str, now: Instant) {
        let valid = matches!(
            posture,
            "idle" | "sit" | "nap" | "read" | "eat" | "walk" | "thinking" | "speaking" | "working"
        );
        if !valid {
            return;
        }
        self.posture = posture.to_owned();
        if posture == "nap" {
            self.mood = "sleepy".to_owned();
            self.last_mood_at = Some(now);
        } else if posture == "read" || posture == "working" {
            self.mood = "focused".to_owned();
            self.last_mood_at = Some(now);
        }
    }

    pub fn record_touch(&mut self, touch_type: &str, now: Instant) {
        let kind = match touch_type {
            "pet" | "poke" | "tail" => touch_type,
            _ => return,
        };
        if self.interactions.len() >= 3 {
            self.interactions.remove(0);
        }
        self.interactions.push(kind.to_owned());
        if kind == "pet" {
            self.mood = "cheerful".to_owned();
            self.last_mood_at = Some(now);
            self.recent_pokes.clear();
        } else {
            self.recent_pokes.retain(|&t| now.duration_since(t) <= POKE_WINDOW);
            self.recent_pokes.push(now);
            if self.recent_pokes.len() >= 2 {
                self.mood = "pouty".to_owned();
                self.last_mood_at = Some(now);
            }
        }
    }

    pub fn consume_interactions(&mut self) {
        self.interactions.clear();
    }

    pub fn snapshot(&self) -> WorldStateSnapshot {
        WorldStateSnapshot {
            form: self.form.clone(),
            posture: self.posture.clone(),
            autonomy_mode: self.autonomy_mode.clone(),
            period: self.period.clone(),
            weekday: self.weekday.clone(),
            mood: self.mood.clone(),
            interactions: self.interactions.clone(),
            relationship: self.relationship.clone(),
            capabilities: self.capabilities.clone(),
            epoch: self.epoch,
        }
    }

    pub fn render_delta(
        &self,
        epoch_start: bool,
        prev_snapshot: Option<&WorldStateSnapshot>,
        extra_recall: Option<&str>,
    ) -> (String, WorldStateSnapshot) {
        let cur = self.snapshot();
        let state_line = match (epoch_start, prev_snapshot) {
            (false, Some(prev)) => {
                let mut map = serde_json::Map::new();
                for (k, a, b) in [
                    ("form", &cur.form, &prev.form),
                    ("posture", &cur.posture, &prev.posture),
                    ("autonomy_mode", &cur.autonomy_mode, &prev.autonomy_mode),
                    ("period", &cur.period, &prev.period),
                    ("weekday", &cur.weekday, &prev.weekday),
                    ("mood", &cur.mood, &prev.mood),
                ] {
                    if a != b { map.insert(k.into(), a.clone().into()); }
                }
                if cur.interactions != prev.interactions {
                    map.insert("interactions".into(), serde_json::json!(cur.interactions));
                }
                if cur.epoch != prev.epoch {
                    map.insert("epoch".into(), cur.epoch.into());
                }
                if map.is_empty() { String::new() } else { format!("[state] {}", serde_json::Value::Object(map)) }
            }
            _ => format!("[state] {}", serde_json::to_string(&cur).unwrap_or_default()),
        };

        let recall = extra_recall
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| format!("[recall] {s}"));

        let combined = match (state_line.is_empty(), recall) {
            (true, None) => String::new(),
            (false, None) => state_line,
            (true, Some(r)) => r,
            (false, Some(r)) => format!("{state_line}\n{r}"),
        };
        (combined, cur)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mood_transitions_and_decay_work_deterministically() {
        let t0 = Instant::now();
        let mut ws = WorldState::new("q");
        ws.refresh_with_clock(t0, 14, 3);
        assert_eq!(ws.period, "下午");
        assert_eq!(ws.weekday, "周三");

        ws.record_touch("pet", t0);
        assert_eq!(ws.mood, "cheerful");

        ws.record_touch("poke", t0 + Duration::from_secs(1));
        assert_eq!(ws.mood, "cheerful");
        ws.record_touch("tail", t0 + Duration::from_secs(3));
        assert_eq!(ws.mood, "pouty");
        assert_eq!(ws.interactions, vec!["pet", "poke", "tail"]);

        ws.record_touch("pet", t0 + Duration::from_secs(4));
        assert_eq!(ws.interactions, vec!["poke", "tail", "pet"]);
        assert_eq!(ws.mood, "cheerful");

        ws.refresh_with_clock(t0 + MOOD_DECAY + Duration::from_secs(5), 15, 3);
        assert_eq!(ws.mood, "calm");

        ws.refresh_with_clock(t0 + MOOD_DECAY + Duration::from_secs(6), 23, 3);
        assert_eq!(ws.period, "深夜");
        assert_eq!(ws.mood, "sleepy");
    }

    #[test]
    fn delta_rendering_emits_full_on_epoch_start_and_only_changes_thereafter() {
        let t0 = Instant::now();
        let mut ws = WorldState::new("q");
        ws.refresh_with_clock(t0, 10, 1);
        let (full, snap1) = ws.render_delta(true, None, None);
        assert!(full.starts_with("[state] {"));
        assert!(full.contains("\"relationship\":\"familiar\""));

        let (empty, snap2) = ws.render_delta(false, Some(&snap1), None);
        assert_eq!(empty, "");

        ws.set_posture("sit", t0);
        let (delta, _) = ws.render_delta(false, Some(&snap2), Some("之前聊过小鲸鱼"));
        assert!(delta.contains("[state] {\"posture\":\"sit\"}"));
        assert!(delta.contains("[recall] 之前聊过小鲸鱼"));
    }
}
