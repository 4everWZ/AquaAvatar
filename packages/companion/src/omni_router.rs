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

/// Parses structured `{ speech_text, motion_prompt, care_action? }` responses.
/// Silently ignores unknown fields (including any attempted shell/command fields)
/// and falls back cleanly to plain `speech_text` on free-form prose.
pub fn parse_dual_track(raw: &str) -> DualTrackResponse {
    let trimmed = raw.trim();
    if let Some(json_slice) = extract_json_candidate(trimmed) {
        if let Ok(parsed) = serde_json::from_str::<RawDualTrack>(json_slice) {
            if let Some(speech) = parsed.speech_text.map(|s| s.trim().to_owned()).filter(|s| !s.is_empty()) {
                let motion_prompt = parsed
                    .motion_prompt
                    .map(|s| s.trim().to_owned())
                    .filter(|s| !s.is_empty() && s.chars().count() <= 160);
                let care_action = parsed.care_action.as_deref().and_then(CareActionHint::from_tag);
                return DualTrackResponse {
                    speech_text: speech,
                    motion_prompt,
                    care_action,
                };
            }
        }
    }
    DualTrackResponse {
        speech_text: trimmed.to_owned(),
        motion_prompt: None,
        care_action: None,
    }
}

fn extract_json_candidate(text: &str) -> Option<&str> {
    if text.starts_with('{') && text.ends_with('}') {
        return Some(text);
    }
    let fence = "```";
    if let Some(start) = text.find(fence) {
        let after = &text[start + fence.len()..];
        let body = after
            .strip_prefix("json")
            .or_else(|| after.strip_prefix("JSON"))
            .unwrap_or(after);
        if let Some(end) = body.find(fence) {
            let candidate = body[..end].trim();
            if candidate.starts_with('{') && candidate.ends_with('}') {
                return Some(candidate);
            }
        }
    }
    None
}

pub fn offline_fallback_response(has_private_block: bool) -> DualTrackResponse {
    let speech_text = if has_private_block {
        "这条内容里带了私密信息，我先留在本地陪着你，等本地模型连上再细看。".to_owned()
    } else {
        "现在暂时连不上模型，我先安静陪在你旁边翻翻书。".to_owned()
    };
    DualTrackResponse {
        speech_text,
        motion_prompt: Some("安静捧书轻呼吸，偶尔抬头看一眼".into()),
        care_action: Some(CareActionHint::QuietRead),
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

        let fb = offline_fallback_response(true);
        assert_eq!(fb.care_action, Some(CareActionHint::QuietRead));
        assert!(fb.motion_prompt.is_some());
    }
}
