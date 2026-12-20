//! Non-intrusive "写文档偷摸凑过来" care perception state machine.
//!
//! Privacy invariants:
//! - Accepts ONLY lightweight categorical signals:
//!   `(foreground_app_category, continuous_typing_secs, dnd_active, fullscreen_active)`
//! - Zero screenshot capture, zero keystroke content, zero window title logging.
//! - Suppresses immediately during DND or fullscreen.
//! - Retreats back to quiet reading after ignore timeout (default 20s) and cools down properly.

use serde::{Deserialize, Serialize};

pub const DEFAULT_TYPING_THRESHOLD_SECS: u64 = 600;
pub const DEFAULT_IGNORE_TIMEOUT_SECS: u64 = 20;
pub const DEFAULT_COOLDOWN_SECS: u64 = 1_800;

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
    pub ignore_timeout_secs: u64,
    pub cooldown_secs: u64,
}

impl Default for CareConfig {
    fn default() -> Self {
        Self {
            typing_threshold_secs: DEFAULT_TYPING_THRESHOLD_SECS,
            ignore_timeout_secs: DEFAULT_IGNORE_TIMEOUT_SECS,
            cooldown_secs: DEFAULT_COOLDOWN_SECS,
        }
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CareState {
    QuietReading,
    SneakPeeking { since: u64 },
    CoolingDown { until: u64 },
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub enum CareEvent {
    DocSneakCare {
        motion_prompt: &'static str,
        gentle_line: &'static str,
    },
    IgnoreTimeoutRetreat {
        motion_prompt: &'static str,
    },
    RetreatToQuiet,
    Acknowledged,
}

pub struct CarePerception {
    config: CareConfig,
    state: CareState,
}

impl CarePerception {
    pub fn new(config: CareConfig) -> Self {
        Self {
            config,
            state: CareState::QuietReading,
        }
    }

    pub fn state(&self) -> CareState {
        self.state
    }

    pub fn tick(&mut self, signal: CareSignal, now: u64) -> Option<CareEvent> {
        // Immediate suppression when DND or fullscreen activates.
        if signal.dnd_active || signal.fullscreen_active {
            if matches!(self.state, CareState::SneakPeeking { .. }) {
                self.state = CareState::QuietReading;
                return Some(CareEvent::RetreatToQuiet);
            }
            return None;
        }

        match self.state {
            CareState::CoolingDown { until } => {
                if now >= until {
                    self.state = CareState::QuietReading;
                } else {
                    return None;
                }
            }
            CareState::SneakPeeking { since } => {
                if now.saturating_sub(since) >= self.config.ignore_timeout_secs {
                    self.state = CareState::CoolingDown {
                        until: now.saturating_add(self.config.cooldown_secs),
                    };
                    return Some(CareEvent::IgnoreTimeoutRetreat {
                        motion_prompt: "轻轻缩回去坐好，继续安静捧书",
                    });
                }
                return None;
            }
            CareState::QuietReading => {}
        }

        if signal.foreground_app_category == AppCategory::Document
            && signal.continuous_typing_secs >= self.config.typing_threshold_secs
        {
            self.state = CareState::SneakPeeking { since: now };
            return Some(CareEvent::DocSneakCare {
                motion_prompt: "蹑手蹑脚凑到旁边偷看一眼，好奇歪头",
                gentle_line: "写了好一阵啦，要不要歇口水、伸个懒腰？",
            });
        }
        None
    }

    pub fn acknowledge(&mut self, now: u64) -> Option<CareEvent> {
        if matches!(self.state, CareState::SneakPeeking { .. }) {
            self.state = CareState::CoolingDown {
                until: now.saturating_add(self.config.cooldown_secs),
            };
            return Some(CareEvent::Acknowledged);
        }
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn doc_sneak_respects_threshold_dnd_fullscreen_ignore_timeout_and_cooldown() {
        let mut care = CarePerception::new(CareConfig::default());
        let doc_typing = CareSignal {
            foreground_app_category: AppCategory::Document,
            continuous_typing_secs: 600,
            dnd_active: false,
            fullscreen_active: false,
        };

        // Below threshold -> stays quiet.
        assert_eq!(
            care.tick(CareSignal { continuous_typing_secs: 599, ..doc_typing }, 100),
            None
        );
        // DND blocks trigger.
        assert_eq!(
            care.tick(CareSignal { dnd_active: true, ..doc_typing }, 101),
            None
        );
        // Fullscreen blocks trigger.
        assert_eq!(
            care.tick(CareSignal { fullscreen_active: true, ..doc_typing }, 102),
            None
        );
        // Non-document category does not trigger doc sneak.
        assert_eq!(
            care.tick(CareSignal { foreground_app_category: AppCategory::Media, ..doc_typing }, 103),
            None
        );

        // Triggers once conditions met.
        let ev = care.tick(doc_typing, 1_000).unwrap();
        assert!(matches!(ev, CareEvent::DocSneakCare { .. }));
        assert_eq!(care.state(), CareState::SneakPeeking { since: 1_000 });

        // Still peeking at 19s.
        assert_eq!(care.tick(doc_typing, 1_019), None);
        // Retreats cleanly at 20s ignore timeout and enters cooldown.
        assert!(matches!(
            care.tick(doc_typing, 1_020),
            Some(CareEvent::IgnoreTimeoutRetreat { .. })
        ));
        assert!(matches!(care.state(), CareState::CoolingDown { .. }));

        // Suppressed during cooldown.
        assert_eq!(care.tick(doc_typing, 2_000), None);
        // Can trigger again after cooldown expires.
        assert_eq!(care.tick(doc_typing, 2_820), Some(CareEvent::DocSneakCare {
            motion_prompt: "蹑手蹑脚凑到旁边偷看一眼，好奇歪头",
            gentle_line: "写了好一阵啦，要不要歇口水、伸个懒腰？",
        }));

        // Turning on DND retreats immediately to quiet reading.
        assert_eq!(
            care.tick(CareSignal { dnd_active: true, ..doc_typing }, 2_825),
            Some(CareEvent::RetreatToQuiet)
        );
        assert_eq!(care.state(), CareState::QuietReading);
    }

    #[test]
    fn acknowledge_transitions_to_cooldown() {
        let mut care = CarePerception::new(CareConfig::default());
        let signal = CareSignal {
            foreground_app_category: AppCategory::Document,
            continuous_typing_secs: 700,
            dnd_active: false,
            fullscreen_active: false,
        };
        assert!(matches!(care.tick(signal, 100), Some(CareEvent::DocSneakCare { .. })));
        assert_eq!(care.acknowledge(105), Some(CareEvent::Acknowledged));
        assert_eq!(care.state(), CareState::CoolingDown { until: 1_905 });
    }
}
