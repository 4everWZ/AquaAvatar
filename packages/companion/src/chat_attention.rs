//! A window encounter offers attention only. The ordinary life scheduler, conversation
//! and persistent memory keep their own authority; this read-only review writes none.
use super::{Chat, ChatRequest, Message};
use crate::reading::ReadingPhase;
use serde::{Deserialize, Serialize};
use std::{
    panic::{catch_unwind, AssertUnwindSafe},
    sync::atomic::{AtomicBool, Ordering},
};
#[derive(Debug, Clone, Copy, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum EdgePreference {
    Ignore,
    Glance,
}
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum AttentionReviewStatus {
    Model,
    NoBackend,
    Superseded,
    Unavailable,
    Invalid,
}
#[derive(Debug, Serialize)]
pub struct AttentionReview {
    pub status: AttentionReviewStatus,
    pub decision: Option<EdgePreference>,
}
impl AttentionReview {
    fn no(status: AttentionReviewStatus) -> Self {
        Self {
            status,
            decision: None,
        }
    }
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Output {
    action: EdgePreference,
}
fn parse(raw: &str) -> Option<EdgePreference> {
    serde_json::from_str::<Output>(raw.trim())
        .ok()
        .map(|v| v.action)
}
const SYSTEM:&str=concat!(include_str!("../../../tools/jetson-chat/persona.txt"),"\n这是一次无声的注意选择。ignore 表示维持原来的视线，glance 表示短暂看向观察到的物体。两种选择都保留你正在做的事。只填写指定的 JSON。");
impl Chat {
    /// One source, one transient geometry-only opportunity. No text or instrument
    /// readings from the user's desktop, book, memories or chat enter this request.
    pub fn consider_window_edge(
        &self,
        id: usize,
        revision: u64,
        cancel: &AtomicBool,
    ) -> AttentionReview {
        self.window_edge_context(id, revision, cancel, None)
    }
    /// Owned-window verification only. The request uses a categorical signal;
    /// its age is returned separately to the fixture, never to the model.
    #[cfg(any(debug_assertions, test))]
    pub fn consider_window_edge_contact(&self, id: usize, revision: u64, cancel: &AtomicBool) -> (AttentionReview, Option<u64>) {
        let mut age = None;
        let review = self.window_edge_context(id, revision, cancel, Some(&mut age));
        (review, age)
    }
    fn window_edge_context(&self, id: usize, revision: u64, cancel: &AtomicBool, sampled: Option<&mut Option<u64>>) -> AttentionReview {
        use AttentionReviewStatus::*;
        let include_contact = sampled.is_some();
        let context = || {
            let state = self.state.lock().ok()?;
            if state.active.is_some()
                || state.invitation.is_some()
                || state.autonomy_run.is_some()
                || cancel.load(Ordering::Acquire)
            {
                return None;
            }
            let session = state.sessions.get(id.checked_sub(1)?)?;
            let w = &session.world;
            let life = w.life.snapshot();
            if life.revision != revision {
                return None;
            }
            let reading = life.reading.as_ref().map(|r| r.phase) == Some(ReadingPhase::Reading);
            let activity = if reading {
                "正在读书"
            } else if life.motion.is_some() {
                "沿已经定下的路线行走"
            } else {
                match life.posture.as_str() {
                    "nap" | "sleep" => "正在休息",
                    "sit" => "坐着",
                    "eat" => "正在吃东西",
                    _ => "空闲",
                }
            };
            let mut observation = serde_json::json!({"当前活动":activity,"精力":match life.energy{0..=25=>"低",26..=50=>"平常",_=>"充足"},"观察":"有一个可见窗沿移到了身边，并停了一会儿。"});
            let age = if include_contact {
                let age=w.recent_direct_contact(std::time::Instant::now()).map(|x| x.as_millis() as u64);
                observation["刚才是否有直接触碰"]=serde_json::json!(if age.is_some() {"有"} else {"无"});
                age
            } else {None};
            Some(((session.epoch,session.revision), observation.to_string(), age))
        };
        let Some((world_id, text, age)) = context() else {
            return AttentionReview::no(Superseded);
        };
        if let Some(out) = sampled { *out = age; }
        let Some(backend) = self.backend.as_deref() else {
            return AttentionReview::no(NoBackend);
        };
        let schema = serde_json::json!({"type":"object","properties":{"action":{"type":"string","enum":["ignore","glance"]}},"required":["action"],"additionalProperties":false});
        let req = ChatRequest {
            messages: vec![Message {
                role: "user".into(),
                text,
            }],
            scene: String::new(),
            summary: None,
            memories: vec![],
            max_tokens: 16,
            reset_cache: false,
        };
        let mut out = String::new();
        let mut overflow = false;
        let ran = catch_unwind(AssertUnwindSafe(|| {
            backend.decide_motion(&req, SYSTEM, &schema, cancel, &mut |chunk| {
                if chunk.len() > 128usize.saturating_sub(out.len()) {
                    overflow = true;
                } else {
                    out.push_str(chunk);
                }
            })
        }));
        if !context().is_some_and(|(now, _, _)| now == world_id) {
            return AttentionReview::no(Superseded);
        }
        if !matches!(ran, Ok(Ok(_))) {
            return AttentionReview::no(Unavailable);
        }
        if !overflow {
            if let Some(reply) = parse(&out) {
                return AttentionReview {
                    status: Model,
                    decision: Some(reply),
                };
            }
        }
        AttentionReview::no(Invalid)
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        autonomy::{Attention, AutonomyContext},
        chat::{Backend, ChatDoneMeta, CompactTurn, Failure, ProbeMeta},
        chat_store::ChatStore,
    };
    use std::sync::{Arc, Mutex};
    struct Fixture {
        out: &'static str,
        inputs: Mutex<Vec<String>>,
    }
    impl Backend for Fixture {
        fn probe(&self, _: &AtomicBool) -> Result<ProbeMeta, Failure> {
            Ok(ProbeMeta::default())
        }
        fn compact(&self, _: &str, _: &[CompactTurn], _: &AtomicBool) -> Result<String, Failure> {
            unreachable!()
        }
        fn run(
            &self,
            req: &ChatRequest,
            _: &AtomicBool,
            emit: &mut dyn FnMut(&str),
        ) -> Result<ChatDoneMeta, Failure> {
            assert!(req.scene.is_empty() && req.memories.is_empty() && req.summary.is_none());
            assert_eq!(req.messages.len(), 1);
            self.inputs
                .lock()
                .unwrap()
                .push(req.messages[0].text.clone());
            emit(self.out);
            Ok(ChatDoneMeta::default())
        }
    }
    fn fixture(model: Option<Arc<dyn Backend>>) -> Chat {
        let c = Chat::new(model, ChatStore::in_memory(), true, Arc::new(|_, _| {}));
        c.enable_desktop_actions(1).unwrap();
        c
    }
    #[test]
    fn only_two_choices_neither_changes_life() {
        let obs = AutonomyContext {
            point: [0.5, 1.],
            visible: true,
            allow_motion: true,
            attention: Attention::Free,
            fullscreen: false,
            category: None,
            pointer: None,
        };
        for (body, expected) in [
            (r#"{"action":"glance"}"#, Some(EdgePreference::Glance)),
            (r#"{"action":"ignore"}"#, Some(EdgePreference::Ignore)),
            (r#"{"action":"glance","speak":"hi"}"#, None),
            (r#"{"action":"move"}"#, None),
        ] {
            let m = Arc::new(Fixture {
                out: body,
                inputs: Mutex::new(vec![]),
            });
            let c = fixture(Some(m.clone()));
            let state = c.desktop_action(1, "stroll", obs).unwrap();
            let quiet = AtomicBool::new(false);
            assert!(state.motion.is_some());
            assert_eq!(
                c.consider_window_edge(1, state.revision, &quiet).decision,
                expected
            );
            assert_eq!(c.world_context(1).unwrap().0.life, state);
            let log = m.inputs.lock().unwrap();
            assert_eq!(log.len(), 1);
            assert!(log[0].contains("行走"));
            assert!(
                !log[0].contains("ignore")
                    && !log[0].contains("glance")
                    && !log[0].contains("坐标")
            );
        }
    }
    #[test]
    fn delayed_body_touch_checks_the_observed_life_revision_before_accounting() {
        let c=fixture(None);
        let before=c.world_context(1).unwrap().0;
        let rev=before.life.revision;
        assert!(!c.record_touch_if_life(1,"poke",Some(rev+1)).unwrap().0);
        assert_eq!(c.world_context(1).unwrap().0.interactions,before.interactions);
        assert!(c.record_touch_if_life(1,"poke",Some(rev)).unwrap().0);
        assert!(!c.record_touch_if_life(1,"poke",Some(rev)).unwrap().0);
        assert_eq!(c.world_context(1).unwrap().0.interactions,vec!["poke"]);
    }
    #[test]
    fn contact_pair_differs_by_one_observation_and_does_not_prescribe_a_choice() {
        let m=Arc::new(Fixture{out:r#"{"action":"ignore"}"#, inputs:Mutex::new(vec![])});
        let c=fixture(Some(m.clone()));
        let rev=c.world_context(1).unwrap().0.life.revision;
        let cancel=AtomicBool::new(false);
        let (a,age)=c.consider_window_edge_contact(1,rev,&cancel);
        assert_eq!((a.decision,age),(Some(EdgePreference::Ignore),None));
        let (accepted,_)=c.record_touch(1,"pet").unwrap();assert!(accepted);
        let (again,_)=c.record_touch(1,"pet").unwrap();assert!(!again);
        assert_eq!(c.world_context(1).unwrap().0.interactions,vec!["pet"]);
        let (b,age)=c.consider_window_edge_contact(1,rev,&cancel);
        assert_eq!(b.decision,Some(EdgePreference::Ignore));assert!(age.is_some());
        c.consider_window_edge(1,rev,&cancel);
        let rows=m.inputs.lock().unwrap();assert_eq!(rows.len(),3);
        let mut first:serde_json::Value=serde_json::from_str(&rows[0]).unwrap();
        let mut second:serde_json::Value=serde_json::from_str(&rows[1]).unwrap();
        let plain:serde_json::Value=serde_json::from_str(&rows[2]).unwrap();
        assert_eq!(first.as_object_mut().unwrap().remove("刚才是否有直接触碰"),Some(serde_json::json!("无")));
        assert_eq!(second.as_object_mut().unwrap().remove("刚才是否有直接触碰"),Some(serde_json::json!("有")));
        assert_eq!(first,second);assert_eq!(second,plain);
        assert_eq!(plain.as_object().unwrap().len(),3);
    }

    #[test]
    fn missing_model_or_stale_state_is_not_a_model_choice() {
        let c = fixture(None);
        let rev = c.world_context(1).unwrap().0.life.revision;
        assert_eq!(
            c.consider_window_edge(1, rev, &AtomicBool::new(false))
                .status,
            AttentionReviewStatus::NoBackend
        );
        assert_eq!(
            c.consider_window_edge(1, rev + 1, &AtomicBool::new(false))
                .status,
            AttentionReviewStatus::Superseded
        );
        assert_eq!(
            c.consider_window_edge(1, rev, &AtomicBool::new(true))
                .status,
            AttentionReviewStatus::Superseded
        );
    }
}
