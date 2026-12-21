//! Local-First Hybrid Omni Router and structured dual-track response parser.
//!
//! Priority:
//! 1. Local / Jetson primary backend
//! 2. Optional configured Cloud Omni escalation ONLY when capability warrants
//!    AND privacy approval is explicitly granted
//! 3. Graceful offline fallback
//!
//! Security invariant: NEVER parses executable shell commands out of chat prose.

use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BackendTarget {
    LocalJetson,
    CloudOmni,
    OfflineFallback,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RouteRequest {
    pub prompt: String,
    pub has_multimodal: bool,
    pub needs_high_reasoning: bool,
    pub contains_private_data: bool,
    pub privacy_approved: bool,
    pub local_available: bool,
    pub cloud_configured: bool,
    pub cloud_available: bool,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RouteDecision {
    pub target: BackendTarget,
    pub reason: &'static str,
    pub privacy_blocked_escalation: bool,
}

pub fn select_route(req: &RouteRequest) -> RouteDecision {
    let warrants_cloud = req.has_multimodal || req.needs_high_reasoning;
    let can_use_cloud = req.cloud_configured && req.cloud_available;
    let privacy_ok = !req.contains_private_data || req.privacy_approved;

    if warrants_cloud && can_use_cloud {
        if privacy_ok {
            return RouteDecision {
                target: BackendTarget::CloudOmni,
                reason: "capability_escalation_approved",
                privacy_blocked_escalation: false,
            };
        }
        // Never leak unapproved private data to Cloud Omni.
        if req.local_available {
            return RouteDecision {
                target: BackendTarget::LocalJetson,
                reason: "privacy_kept_local",
                privacy_blocked_escalation: true,
            };
        }
        return RouteDecision {
            target: BackendTarget::OfflineFallback,
            reason: "privacy_blocked_cloud_and_local_offline",
            privacy_blocked_escalation: true,
        };
    }

    if req.local_available {
        return RouteDecision {
            target: BackendTarget::LocalJetson,
            reason: "local_primary",
            privacy_blocked_escalation: false,
        };
    }

    // If local is down and request is non-private (or explicitly approved), allow cloud fallback.
    if can_use_cloud && privacy_ok {
        return RouteDecision {
            target: BackendTarget::CloudOmni,
            reason: "cloud_fallback_local_down",
            privacy_blocked_escalation: false,
        };
    }

    RouteDecision {
        target: BackendTarget::OfflineFallback,
        reason: if !privacy_ok {
            "privacy_blocked_cloud_and_local_offline"
        } else {
            "all_backends_offline"
        },
        privacy_blocked_escalation: !privacy_ok,
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CareActionHint {
    SneakPeek,
    OfferRest,
    HoldStomach,
    QuietRead,
    Celebrate,
    SpitUndo,
}

impl CareActionHint {
    fn from_tag(tag: &str) -> Option<Self> {
        match tag.trim().to_ascii_lowercase().as_str() {
            "sneak_peek" => Some(Self::SneakPeek),
            "offer_rest" => Some(Self::OfferRest),
            "hold_stomach" => Some(Self::HoldStomach),
            "quiet_read" => Some(Self::QuietRead),
            "celebrate" => Some(Self::Celebrate),
            "spit_undo" => Some(Self::SpitUndo),
            _ => None,
        }
    }
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct DualTrackResponse {
    pub speech_text: String,
    pub motion_prompt: Option<String>,
    pub care_action: Option<CareActionHint>,
}

#[derive(Deserialize)]
struct RawDualTrack {
    speech_text: Option<String>,
    motion_prompt: Option<String>,
    care_action: Option<String>,
}

impl DualTrackResponse {
    pub fn silent() -> Self {
        Self { speech_text: String::new(), motion_prompt: None, care_action: None }
    }
}

/// Only an entire response can be a control envelope. Quoted examples in prose
/// never trigger actions. Broken envelopes fail closed instead of going to TTS.
pub fn parse_dual_track(raw: &str) -> DualTrackResponse {
    let text = raw.trim();
    let candidate = if let Some(fenced) = text.strip_prefix("```") {
        let body = fenced.strip_prefix("json").or_else(|| fenced.strip_prefix("JSON"));
        if body.is_none() && !fenced.trim_start().starts_with('{') {
            return DualTrackResponse { speech_text: text.to_owned(), ..DualTrackResponse::silent() };
        }
        let Some(body) = body.unwrap_or(fenced).strip_suffix("```") else {
            return DualTrackResponse::silent();
        };
        body.trim()
    } else if text.starts_with('{') || text.starts_with("[{") {
        text
    } else {
        return DualTrackResponse { speech_text: text.to_owned(), ..DualTrackResponse::silent() };
    };
    if !candidate.starts_with('{') {
        return DualTrackResponse::silent();
    }
    let Ok(parsed) = serde_json::from_str::<RawDualTrack>(candidate) else {
        return DualTrackResponse::silent();
    };
    DualTrackResponse {
        speech_text: parsed.speech_text.unwrap_or_default().trim().to_owned(),
        motion_prompt: parsed.motion_prompt.map(|s| s.trim().to_owned())
            .filter(|s| !s.is_empty() && s.chars().count() <= 160),
        care_action: parsed.care_action.as_deref().and_then(CareActionHint::from_tag),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn router_prefers_local_and_never_leaks_unapproved_private_data() {
        let basic = RouteRequest {
            prompt: "今天天气真好".into(),
            has_multimodal: false,
            needs_high_reasoning: false,
            contains_private_data: false,
            privacy_approved: false,
            local_available: true,
            cloud_configured: true,
            cloud_available: true,
        };
        assert_eq!(select_route(&basic).target, BackendTarget::LocalJetson);

        // Escalates to Cloud Omni only when capability warrants and privacy permits.
        let multimodal_ok = RouteRequest {
            has_multimodal: true,
            contains_private_data: true,
            privacy_approved: true,
            ..basic.clone()
        };
        assert_eq!(select_route(&multimodal_ok).target, BackendTarget::CloudOmni);

        // Unapproved private multimodal keeps local when available.
        let multimodal_private = RouteRequest {
            has_multimodal: true,
            contains_private_data: true,
            privacy_approved: false,
            ..basic.clone()
        };
        let decision = select_route(&multimodal_private);
        assert_eq!(decision.target, BackendTarget::LocalJetson);
        assert!(decision.privacy_blocked_escalation);

        // Unapproved private with local down falls back offline rather than leaking to cloud.
        let offline_private = RouteRequest {
            local_available: false,
            ..multimodal_private
        };
        let decision2 = select_route(&offline_private);
        assert_eq!(decision2.target, BackendTarget::OfflineFallback);
        assert!(decision2.privacy_blocked_escalation);
    }

    #[test]
    fn dual_track_parser_extracts_motion_and_ignores_unknown_shell_fields() {
        let json = r#"```json
        {
          "speech_text": "我凑过来看看你在写什么～",
          "motion_prompt": "蹑手蹑脚凑到右边偷看，好奇歪头",
          "care_action": "sneak_peek",
          "shell_cmd": "rm -rf /"
        }
        ```"#;
        let parsed = parse_dual_track(json);
        assert_eq!(parsed.speech_text, "我凑过来看看你在写什么～");
        assert_eq!(parsed.motion_prompt.as_deref(), Some("蹑手蹑脚凑到右边偷看，好奇歪头"));
        assert_eq!(parsed.care_action, Some(CareActionHint::SneakPeek));

        // Unknown care_action safely dropped.
        let bad_action = r#"{"speech_text":"好的","care_action":"exec_shell"}"#;
        assert_eq!(parse_dual_track(bad_action).care_action, None);

        // Free-form prose with embedded shell text stays pure speech_text.
        let prose = "你可以手动运行 `del C:\\temp\\a.txt`，我不会自己动。";
        let plain = parse_dual_track(prose);
        assert_eq!(plain.speech_text, prose);
        assert!(plain.motion_prompt.is_none());
        assert!(plain.care_action.is_none());

        let example = parse_dual_track("例如 ```json\n{\"care_action\":\"spit_undo\"}\n```");
        assert_eq!(example.care_action, None);
    }

    #[test]
    fn silence_actions_and_broken_envelopes_never_become_speech() {
        for text in ["", "{}", "{\"speech_text\":null}", "{\"motion_prompt\":42}",
            "{\"speech_text\":", "```json\n{\"care_action\":", "{\"unknown\":true}"] {
            assert_eq!(parse_dual_track(text), DualTrackResponse::silent());
        }
        for text in [r#"{"motion_prompt":" 转身 "}"#, r#"{"speech_text":" ","motion_prompt":"转身"}"#,
            "```json\n{\"motion_prompt\":\"转身\"}\n```"] {
            let reply = parse_dual_track(text);
            assert_eq!(reply.motion_prompt.as_deref(), Some("转身"));
            assert!(reply.speech_text.is_empty());
        }
        assert_eq!(parse_dual_track(r#"{"care_action":"offer_rest"}"#).care_action,
            Some(CareActionHint::OfferRest));
    }
}
