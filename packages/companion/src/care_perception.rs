//! Debounced observations for the decision layer. No window titles, key
//! contents, screenshots, inferred attention or prescribed reactions.

use serde::{Deserialize, Serialize};

pub const DEFAULT_TYPING_THRESHOLD_SECS: u64 = 600;

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AppCategory {
    Document,
    Code,
    Browser,
    Media,
    Chat,
    Other,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct CareSignal {
    pub foreground_app_category: AppCategory,
    pub continuous_typing_secs: u64,
    pub dnd_active: bool,
    pub fullscreen_active: bool,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct CareConfig {
    pub typing_threshold_secs: u64,
}

impl Default for CareConfig {
    fn default() -> Self {
        Self { typing_threshold_secs: DEFAULT_TYPING_THRESHOLD_SECS }
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct CareContext {
    pub category: AppCategory,
    pub fullscreen: bool,
    pub sustained_typing: bool,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct CareEvent {
    pub revision: u64,
    /// None cancels pending observations on privacy pause or do-not-disturb.
    pub context: Option<CareContext>,
}

pub struct CarePerception {
    config: CareConfig,
    current: CareEvent,
    last_tick: Option<u64>,
}

impl CarePerception {
    pub fn new(config: CareConfig) -> Self {
        Self { config, current: CareEvent { revision: 0, context: None }, last_tick: None }
    }

    pub fn is_current(&self, revision: u64) -> bool {
        self.current.revision == revision && self.current.context.is_some()
    }

    fn update(&mut self, context: Option<CareContext>) -> Option<CareEvent> {
        if self.current.context == context {
            return None;
        }
        self.current = CareEvent { revision: self.current.revision + 1, context };
        Some(self.current)
    }

    pub fn pause(&mut self) -> Option<CareEvent> {
        self.update(None)
    }

    pub fn tick(&mut self, signal: CareSignal, now: u64) -> Option<CareEvent> {
        if signal.dnd_active {
            self.last_tick = Some(self.last_tick.unwrap_or(now).max(now));
            return self.pause();
        }
        if self.last_tick.is_some_and(|last| now < last) {
            return None;
        }
        self.last_tick = Some(now);
        self.update(Some(CareContext {
            category: signal.foreground_app_category,
            fullscreen: signal.fullscreen_active,
            sustained_typing: signal.continuous_typing_secs >= self.config.typing_threshold_secs,
        }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn emit_changes_without_prescribing_responses_or_replaying_timers() {
        let mut care = CarePerception::new(CareConfig::default());
        let mut signal = CareSignal {
            foreground_app_category: AppCategory::Document,
            continuous_typing_secs: 599,
            dnd_active: false,
            fullscreen_active: false,
        };
        let first = care.tick(signal, 10).unwrap();
        assert!(!first.context.unwrap().sustained_typing);
        signal.continuous_typing_secs = 600;
        let typing = care.tick(signal, 11).unwrap();
        assert!(typing.context.unwrap().sustained_typing);
        assert!(!care.is_current(first.revision));
        signal.continuous_typing_secs += 100;
        assert_eq!(care.tick(signal, 111), None);
        signal.fullscreen_active = true;
        let full = care.tick(signal, 112).unwrap();
        assert!(full.context.unwrap().fullscreen);
        assert!(!care.is_current(typing.revision));
        signal.dnd_active = true;
        assert!(care.tick(signal, 113).unwrap().context.is_none());
        assert!(!care.is_current(full.revision));
        signal.dnd_active = false;
        assert_eq!(care.tick(signal, 112), None);
        let resumed = care.tick(signal, 114).unwrap();
        assert!(care.is_current(resumed.revision));
        assert!(!care.is_current(full.revision));
        assert!(care.pause().unwrap().context.is_none());
        assert_eq!(care.pause(), None);
    }
}
