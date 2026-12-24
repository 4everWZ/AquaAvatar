//! Bounded decisions for desktop movement. Only Life can authorize motion.
use crate::{care_perception::AppCategory, chat::{Backend, ChatRequest, Message}, world_state::WorldStateSnapshot};
use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicBool, Ordering};

const MOODS: &[&str] = &["calm", "curious", "cheerful", "focused", "playful", "sleepy", "pouty", "surprised"];
/// Maximum Euclidean error of a confirmed arrival in normalized workspace
/// coordinates. The native desktop navigation measures against this distance.
pub const MOTION_ARRIVAL_TOLERANCE: f64 = 0.02;
const AUTONOMY_SYSTEM: &str = concat!(
    include_str!("../../../tools/jetson-chat/persona.txt"), "\n",
    "你在自主控制桌面身体。按自己的活动愿望、当前精力、驻留时长和已确认的探索重新决定下一步，顾及用户专注与需要的休息。",
    "时段反映生活节奏，夜间也可按真实精力选择活动。只依据观察到的信息；避免重复刚完成或受阻的路线。",
    "工作区横纵坐标均为0到100的整数，左上为原点，纵坐标100为地面。move 的 point 是与当前点距离大于2的新目的地。",
    "prompt 是简短身体意图，urgency 为0到1的数值，gaze 可为空或提供独立的整数注视坐标，mood 可为空或使用 calm/curious/cheerful/focused/playful/sleepy/pouty/surprised。",
    "tail 独立控制鲸尾，保留脚步和活动。lift 是抬升，extension 是舒展，两者0到1。curl 是有向卷曲，绝对值越接近1越趋向绕成弧线。seconds 是持续秒数。pointer 为 true 时以身边可见的指针为目标，false 时自由伸展或侧摆。接近不等于触碰。只输出符合约束的JSON身体意图。"
);

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Attention { Free, Focused, Engaged, Unknown }

// Only a coarse, transient affordance crosses the desktop boundary. Screen
// coordinates, the ray intersection and pointer samples stay in the renderer.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PointerCue { Passing, Nearby, AtReach }

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct AutonomyContext {
    pub point: [f64; 2],
    pub visible: bool,
    pub allow_motion: bool,
    pub attention: Attention,
    pub fullscreen: bool,
    pub category: Option<AppCategory>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pointer: Option<PointerCue>,
}

impl AutonomyContext {
    pub(crate) fn eligible(self) -> bool {
        self.visible && self.allow_motion && self.attention != Attention::Engaged
    }

    pub(crate) fn changed(self, prior: Self) -> bool {
        self.eligible() != prior.eligible() || self.attention != prior.attention
            || self.fullscreen != prior.fullscreen || self.category != prior.category
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct StrollGoal {
    pub point: [f64; 2],
    pub prompt: String,
    pub urgency: f64,
    pub gaze: Option<[f64; 2]>,
    pub mood: Option<String>,
}

impl StrollGoal {
    pub(crate) fn valid(&self) -> bool {
        valid_point(self.point) && (0.0..=1.0).contains(&self.urgency)
            && self.gaze.is_none_or(valid_point)
            && !self.prompt.trim().is_empty() && self.prompt.chars().count() <= 160
            && self.mood.as_ref().is_none_or(|mood| MOODS.contains(&mood.as_str()))
    }
}

pub(crate) fn valid_point(point: [f64; 2]) -> bool {
    point.iter().all(|v| (0.0..=1.0).contains(v))
}

fn point_to_grid(point: [f64; 2]) -> [u8; 2] {
    debug_assert!(valid_point(point));
    point.map(|coord| (coord * 100.0).round() as u8)
}

fn point_from_grid(point: [u8; 2]) -> Option<[f64; 2]> {
    point.iter().all(|coord| *coord <= 100).then(|| point.map(|coord| f64::from(coord) / 100.0))
}

pub(crate) fn distance(a: [f64; 2], b: [f64; 2]) -> f64 {
    (a[0] - b[0]).hypot(a[1] - b[1])
}

// The native workspace bottom is only a candidate for support. The renderer
// must still observe its grounded locomotion and real current hand geometry.
pub(crate) fn workspace_floor(point: [f64;2]) -> bool {
    valid_point(point) && point[1]>=0.998
}

// The device can choose to keep still. When it chooses *move*, expose
// precisely those grid points which Life can accept as a new destination.
// Group columns by their allowed rows rather than enumerating 10k pairs.
fn destination_schema(current: [f64; 2]) -> serde_json::Value {
    let mut groups = std::collections::BTreeMap::<Vec<u8>, Vec<u8>>::new();
    for x in 0..=100u8 {
        let rows = (0..=100u8).filter(|&y| {
            let point = point_from_grid([x, y]).unwrap();
            distance(point, current) > MOTION_ARRIVAL_TOLERANCE
        }).collect::<Vec<_>>();
        groups.entry(rows).or_default().push(x);
    }
    let options: Vec<_> = groups.into_iter().map(|(rows, columns)| serde_json::json!({
        "type":"array", "minItems":2, "maxItems":2,
        "prefixItems":[{"type":"integer","enum":columns},{"type":"integer","enum":rows}]
    })).collect();
    serde_json::json!({"anyOf": options})
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MotionOutcome { Arrived, Cancelled, Blocked }

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DecisionSource { Jetson, Offline, Manual }

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DecisionAction { Keep, Stop, Move, Tail }

/// A transient movement request. Never contains a pointer position or an OS operation.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TailIntent {
    pub lift: f64,
    pub extension: f64,
    pub curl: f64,
    pub pointer: bool,
    pub seconds: u8,
}

impl TailIntent {
    pub(crate) fn valid(self) -> bool {
        (0.0..=1.0).contains(&self.lift) && (0.0..=1.0).contains(&self.extension)
            && (-1.0..=1.0).contains(&self.curl) && (1..=12).contains(&self.seconds)
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct DecisionRecord {
    pub source: DecisionSource,
    pub action: DecisionAction,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct MotionRecord {
    pub point: [f64; 2],
    pub target: [f64; 2],
    pub outcome: MotionOutcome,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub at: Option<u64>,
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) enum Decision { Keep, Stop, Move(StrollGoal), Tail(TailIntent) }

impl Decision {
    pub(crate) fn action(&self) -> DecisionAction {
        match self {
            Self::Keep => DecisionAction::Keep, Self::Stop => DecisionAction::Stop,
            Self::Move(_) => DecisionAction::Move, Self::Tail(_) => DecisionAction::Tail,
        }
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ModelDecision {
    action: String,
    point: Option<[u8; 2]>,
    prompt: Option<String>,
    urgency: Option<f64>,
    gaze: Option<[u8; 2]>,
    mood: Option<String>,
    tail: Option<TailIntent>,
    // Older local models sometimes append a short explanation despite the
    // schema instructions. It conveys no authority and is never retained.
    #[serde(rename = "reason")]
    _reason: Option<String>,
}

fn parse_decision(output: &str) -> Option<Decision> {
    let text = output.trim();
    let text = text.strip_prefix("```json").and_then(|body| body.strip_suffix("```")).map(str::trim).unwrap_or(text);
    let body: ModelDecision = serde_json::from_str(text).ok()?;
    match body.action.as_str() {
        // A non-moving action may carry the other known schema fields from a
        // legacy model. They have no movement authority.
        "keep" => Some(Decision::Keep),
        "stop" => Some(Decision::Stop),
        "tail" => body.tail.filter(|intent| intent.valid()).map(Decision::Tail),
        "move" => {
            let gaze = match body.gaze {
                Some(point) => Some(point_from_grid(point)?),
                None => None,
            };
            let goal = StrollGoal {
                point: point_from_grid(body.point?)?, prompt: body.prompt?,
                urgency: body.urgency.unwrap_or(0.5), gaze, mood: body.mood,
            };
            goal.valid().then_some(Decision::Move(goal))
        }
        _ => None,
    }
}

pub(crate) fn model_decision(
    backend: &dyn Backend, world: &WorldStateSnapshot, context: AutonomyContext,
    residence_seconds: u64, now: u64, cancel: &AtomicBool,
) -> Option<Decision> {
    if cancel.load(Ordering::Acquire) { return None; }
    let energy = match world.life.energy { 0..=25 => "低", 26..=50 => "平常", _ => "充足" };
    let moving = world.life.motion.is_some();
    let lively = world.autonomy_mode == "lively";
    // Only coarse permissioned observations and the actual movement geometry.
    let current_target = world.life.motion.as_ref().filter(|motion| motion.valid()).map(|motion| {
        serde_json::json!({"point":point_to_grid(motion.point), "gaze":motion.gaze.map(point_to_grid), "mood":motion.mood})
    });
    let recent_motion: Vec<_> = world.life.recent_motion.iter()
        .filter(|record| valid_point(record.point) && valid_point(record.target))
        .map(|record| serde_json::json!({
            "point":point_to_grid(record.point),"target":point_to_grid(record.target),"outcome":record.outcome,
            "距今秒数":record.at.and_then(|at| now.checked_sub(at))
        })).collect();
    let latest_exploration = world.life.recent_motion.iter().rev()
        .find(|record| record.outcome == MotionOutcome::Arrived);
    let current_point = point_to_grid(context.point);
    let state = serde_json::json!({
        "形态":if world.form == "q" { "Chibi" } else { "Mature" }, "活动方式":if lively { "活跃" } else { "安静" }, "活动":world.posture,
        "注意":context.attention, "精力":energy, "心情":world.mood, "时段":world.period, "当前场景":world.scene.as_str(),
        "当前位置":{"横坐标":current_point[0],"纵坐标":current_point[1]},
        "身体位置":if context.point[1] >= 0.95 { "地面附近" } else { "空中" },
        "连续驻留秒数":residence_seconds, "当前移动已持续秒数":moving.then(|| now.saturating_sub(world.life.changed_at)),
        "当前运动目标":current_target,
        "身体附近的指针":match context.pointer {
            Some(PointerCue::Passing) => "在尾巴活动范围内移动",
            Some(PointerCue::Nearby) => "在尾巴可绕到的近处停留",
            Some(PointerCue::AtReach) => "停在尾巴伸展范围边缘",
            None => "未观察到可及目标",
        },
        "尾部意图":match world.life.tail {
            Some(tail) if tail.pointer => "正在尝试接近指针",
            Some(_) => "正在主动活动",
            None if world.life.last_decision.is_some_and(|r| r.action == DecisionAction::Tail) => "刚活动过",
            None => "自由随动",
        },
        "最近实际运动结果":recent_motion,
        "最近记录中已有完成探索":latest_exploration.is_some(),
        "距最近完成探索秒数":latest_exploration.and_then(|record| record.at).and_then(|at| now.checked_sub(at)),
        "全屏":context.fullscreen, "情境类别":context.category
    });
    let preference = if lively {
        "现在是活跃模式，你有自由探索桌面的活动愿望。好奇时可以在工作区到处走、跑、跃起或游动，自主挑选新的方向和感兴趣的目的地；需要停留、专注陪伴或休息时也可以保持。"
    } else {
        "现在是安静模式，你可以按自己的节奏保持当前活动；有探索意愿且精力、环境适合时，也可以自行发起移动。"
    };
    let actions = if moving {
        "move 选择新目标，keep 继续当前运动，stop 结束当前运动。"
    } else if lively {
        "move 开始自主探索，keep 表达此刻保持当前活动的选择。"
    } else {
        "keep 保持当前活动，move 发起自主移动。"
    };
    let text = format!("这是你的当前桌面生活状态：{state}。{preference}本次观察不要求你做出反应。{actions}tail 表示你自己想活动尾巴或探索附近目标。保持当前姿势、继续专注或暂时不想参与时用 keep，身体仍会自然呼吸和随动。按自己的意愿判断这次是否值得改变当前状态。");
    let req = ChatRequest {
        messages: vec![Message { role: "user".into(), text }],
        // Conversation-scene templates encourage talking. The autonomy
        // request supplies permissioned context itself instead.
        scene: String::new(), summary: None, memories: Vec::new(),
        max_tokens: 220, reset_cache: false,
    };
    let mut output = String::new();
    let mut overflow = false;
    // Explicit enumerated integers constrain the model grammar itself. Float
    // minimum/maximum in older llama.cpp builds are not reliably enforced.
    let coordinate = serde_json::json!({
        "type":"array","items":{"type":"integer","enum":(0..=100).collect::<Vec<u8>>()},"minItems":2,"maxItems":2
    });
    let mut moods: Vec<_> = MOODS.iter().map(|m| serde_json::json!(m)).collect();
    moods.push(serde_json::Value::Null);
    let stationary_actions = if moving { vec!["keep", "stop"] } else { vec!["keep"] };
    let schema = serde_json::json!({"oneOf":[
        {"type":"object","properties":{
            "action":{"const":"move"}, "point":destination_schema(context.point),
            "prompt":{"type":"string"}, "urgency":{"enum":[0.0,0.15,0.35,0.6,0.85,1.0]},
            "gaze":{"anyOf":[coordinate,{"type":"null"}]}, "mood":{"enum":moods}
        },"required":["action","point","prompt","urgency","gaze","mood"],"additionalProperties":false},
        {"type":"object","properties":{"action":{"const":"tail"},"tail":{"type":"object",
            "properties":{"lift":{"enum":[0,0.25,0.5,0.75,1]},"extension":{"enum":[0,0.25,0.5,0.75,1]},
                "curl":{"enum":[-1,-0.75,-0.5,-0.25,0,0.25,0.5,0.75,1]},
                "pointer":{"enum":if context.pointer.is_some() {vec![false,true]} else {vec![false]}},"seconds":{"enum":[2,4,6,8,10,12]}},
            "required":["lift","extension","curl","pointer","seconds"],"additionalProperties":false}},
            "required":["action","tail"],"additionalProperties":false},
        {"type":"object","properties":{"action":{"enum":stationary_actions}},
         "required":["action"],"additionalProperties":false}
    ]});
    backend.decide_motion(&req, AUTONOMY_SYSTEM, &schema, cancel, &mut |chunk| {
        if chunk.len() <= 4096usize.saturating_sub(output.len()) {
            output.push_str(chunk);
        } else {
            overflow = true;
        }
    }).ok()?;
    if overflow || cancel.load(Ordering::Acquire) { return None; }
    parse_decision(&output).filter(|decision| match decision {
        Decision::Stop => moving,
        Decision::Tail(intent) => !intent.pointer || context.pointer.is_some(),
        _ => true,
    })
}

/// A deterministic local policy explores several two-dimensional candidates
/// while avoiding recently visited points. It retains motion until a receipt.
pub(crate) fn offline_decision(world: &WorldStateSnapshot, context: AutonomyContext, seed: u64) -> Decision {
    if world.life.motion.is_some() { return Decision::Keep; }
    if world.life.energy <= 25 || context.attention == Attention::Focused || context.fullscreen {
        return Decision::Keep;
    }
    if seed.is_multiple_of(5) || world.period == "深夜" && !seed.is_multiple_of(3) { return Decision::Keep; }
    exploration_goal(world, context, seed).map_or(Decision::Keep, Decision::Move)
}

// An already selected local Move may favor the existing floor candidates
// when a demonstrated local toy can physically be played there. Keep is
// unchanged and all model/manual decisions bypass this function.
pub(crate) fn prefer_floor_for_local_move(world:&WorldStateSnapshot,context:AutonomyContext,seed:u64,decision:Decision,affordance:bool)->Decision {
    if !affordance || !matches!(decision,Decision::Move(_)) || world.autonomy_mode!="lively"
        || world.life.energy<70 || world.life.motion.is_some() || world.life.posture!="idle"
        || world.period=="深夜" || !context.eligible() || context.fullscreen
        || context.pointer.is_some() || matches!(context.attention,Attention::Focused|Attention::Engaged)
        || !workspace_floor(context.point) {
        return decision;
    }
    exploration_goal_matching(world,context,seed,true).map_or(decision,Decision::Move)
}

/// Candidate selector for autonomous two-dimensional exploration.
pub(crate) fn exploration_goal(world: &WorldStateSnapshot, context: AutonomyContext, seed: u64) -> Option<StrollGoal> {
    exploration_goal_matching(world,context,seed,false)
}

const EXPLORATION_STEP: f64 = 2.399_963;
fn exploration_angle(seed: u64) -> f64 {
    ((seed % 1_000_003) as f64 * EXPLORATION_STEP).rem_euclid(std::f64::consts::TAU)
}
fn exploration_radius(world: &WorldStateSnapshot) -> f64 {
    if world.autonomy_mode == "lively" { 0.30 } else { 0.20 }
}

/// An explicit desktop stroll at the measured workspace floor is a lateral
/// ground destination. This is a target choice, not proof of planted feet.
/// The native navigation/body engine still owns motion, support and arrival.
/// In the air keep the same exploration destination and describe swimming or
/// returning to the floor; never snap the window/root down or invent an arrival.
pub(crate) fn manual_stroll_goal(
    world: &WorldStateSnapshot, context: AutonomyContext, seed: u64,
) -> Option<StrollGoal> {
    if !context.eligible() || !valid_point(context.point) { return None; }
    if !workspace_floor(context.point) {
        let mut goal = exploration_goal(world, context, seed)?;
        goal.prompt = if goal.point[1] == 1.0 { "轻轻游回地面" } else { "轻轻游向空闲处" }.into();
        return Some(goal);
    }

    // Same radius and seeded directions as local exploration, projected onto
    // the real workspace bottom. A short and long choice in both directions
    // ensure an inward destination even if clamping collapses all other
    // candidates at a corner. Do not fall back to an airborne point.
    let radius = exploration_radius(world);
    let start = exploration_angle(seed);
    let preferred = if start.cos() >= 0.0 { 1.0 } else { -1.0 };
    let x = context.point[0];
    let mut candidates: Vec<[f64; 2]> = Vec::with_capacity(11);
    for offset in [preferred * radius, -preferred * radius, preferred * radius * 0.5, -preferred * radius * 0.5]
        .into_iter().chain((0..7).map(|i| (start + i as f64 * EXPLORATION_STEP).cos() * radius)) {
        let point = [(x + offset).clamp(0.02, 0.98), 1.0];
        if (point[0] - x).abs() >= 0.07
            && candidates.iter().all(|p| distance(*p, point) > MOTION_ARRIVAL_TOLERANCE) {
            candidates.push(point);
        }
    }

    // A repeated explicit request can choose another real path rather than
    // minting the same goal again. Use the same near-target distinction as
    // Life's retargeting. Prefer a fresh destination when one exists, but a
    // full travel history must never masquerade as a pause or denial.
    const SAME_TARGET: f64 = 0.035;
    if let Some(old) = world.life.motion.as_ref().filter(|g| g.valid()) {
        if candidates.iter().any(|p| distance(*p, old.point) > SAME_TARGET) {
            candidates.retain(|p| distance(*p, old.point) > SAME_TARGET);
        }
    }
    let separation = |point: [f64; 2]| world.life.recent_motion.iter()
        .flat_map(|r| [r.point, r.target]).filter(|p| valid_point(*p))
        .map(|p| distance(p, point)).fold(1.0, f64::min);
    if candidates.iter().any(|p| separation(*p) > SAME_TARGET) {
        candidates.retain(|p| separation(*p) > SAME_TARGET);
    }
    let score = |point: [f64; 2]| separation(point) + distance(context.point, point) * 0.5;
    let point = candidates.into_iter().max_by(|a,b| {
        let sa = score(*a);
        let sb = score(*b);
        // A symmetric empty history should follow the seed, not the side
        // with a rounding advantage of one floating-point ulp.
        if (sa-sb).abs() <= 1e-12 {
            (((a[0]-x)*preferred) > 0.0).cmp(&(((b[0]-x)*preferred) > 0.0))
        } else {
            sa.total_cmp(&sb)
        }
    })?;
    Some(StrollGoal {
        point, prompt: "慢慢走去看看".into(), urgency: 0.35,
        gaze: Some(point), mood: Some("curious".into()),
    })
}

fn exploration_goal_matching(world:&WorldStateSnapshot,context:AutonomyContext,seed:u64,floor_only:bool)->Option<StrollGoal>{
    let start = exploration_angle(seed);
    let radius = exploration_radius(world);
    let candidates = (0..7).map(|index| {
        let angle = start + index as f64 * EXPLORATION_STEP;
        [
            (context.point[0] + angle.cos() * radius).clamp(0.02, 0.98),
            (context.point[1] + angle.sin() * radius).clamp(0.05, 1.0),
        ]
    });
    let score = |point: [f64; 2]| {
        let explored = world.life.recent_motion.iter()
            .map(|record| distance(record.point, point))
            .fold(1.0, f64::min);
        explored + distance(context.point, point) * 0.5
    };
    // Edge clamping can collapse a candidate onto the current location.
    // Rank only reachable displacements, even with a busy travel history.
    let point = candidates.filter(|p| distance(context.point, *p) >= 0.07
        && (!floor_only || p[1]==1.0 && (p[0]-context.point[0]).abs()>=0.07))
        .max_by(|a, b| score(*a).total_cmp(&score(*b)))?;
    Some(StrollGoal {
        point, prompt: if point[1] < 0.95 { "轻轻游向空闲处" } else { "慢慢走去看看" }.into(),
        urgency: 0.35, gaze: Some(point), mood: Some("curious".into()),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn move_schema_matches_life_tolerance_including_edges_and_fractional_window_positions() {
        for current in [[0.,1.], [0.5,0.5], [0.423,0.508], [1.,0.]] {
            let mut points = [[false;101];101];
            let schema = destination_schema(current);
            for option in schema["anyOf"].as_array().unwrap() {
                let pair = &option["prefixItems"];
                for x in pair[0]["enum"].as_array().unwrap() {
                    for y in pair[1]["enum"].as_array().unwrap() {
                        points[x.as_u64().unwrap() as usize][y.as_u64().unwrap() as usize] = true;
                    }
                }
            }
            for (x, rows) in points.iter().enumerate() {
                for (y, &allowed) in rows.iter().enumerate() {
                    let point = point_from_grid([x as u8, y as u8]).unwrap();
                    assert_eq!(allowed, distance(point, current) > MOTION_ARRIVAL_TOLERANCE);
                }
            }
        }
    }

    #[test]
    fn activity_preference_shapes_prompt_without_overriding_a_keep_decision() {
        use crate::chat::{ChatDoneMeta, CompactTurn, Failure, ProbeMeta};
        use std::sync::Mutex;
        struct KeepModel(Mutex<Vec<String>>);
        impl Backend for KeepModel {
            fn probe(&self, _: &AtomicBool) -> Result<ProbeMeta, Failure> { unreachable!() }
            fn run(&self, req: &ChatRequest, _: &AtomicBool, emit: &mut dyn FnMut(&str)) -> Result<ChatDoneMeta, Failure> {
                self.0.lock().unwrap().push(req.messages[0].text.clone());
                emit(r#"{"action":"keep"}"#);
                Ok(ChatDoneMeta::default())
            }
            fn compact(&self, _: &str, _: &[CompactTurn], _: &AtomicBool) -> Result<String, Failure> { unreachable!() }
        }
        let model = KeepModel(Mutex::new(Vec::new()));
        let mut world = crate::world_state::WorldState::new("q", true).snapshot();
        world.life.last_decision = Some(DecisionRecord { source: DecisionSource::Jetson, action: DecisionAction::Keep });
        world.autonomy_mode = "lively".into();
        world.period = "深夜".into();
        world.life.energy = 35;
        let context = AutonomyContext {
            point: [0.5, 1.0], visible: true, allow_motion: true,
            attention: Attention::Focused, fullscreen: false, category: Some(AppCategory::Document), pointer: None,
        };
        let cancel = AtomicBool::new(false);
        assert_eq!(model_decision(&model, &world, context, 90, 100, &cancel), Some(Decision::Keep));
        world.autonomy_mode = "quiet".into();
        assert_eq!(model_decision(&model, &world, context, 90, 100, &cancel), Some(Decision::Keep));
        let prompts = model.0.lock().unwrap();
        assert!(prompts[0].contains("自由探索桌面") && prompts[0].contains("走、跑、跃起或游动"));
        assert!(prompts[0].contains("自主挑选新的方向") && prompts[0].contains(r#""活动方式":"活跃""#));
        assert!(prompts[0].contains(r#""注意":"focused""#) && prompts[0].contains(r#""时段":"深夜""#));
        assert!(prompts[0].contains("需要停留、专注陪伴或休息时也可以保持"));
        assert!(prompts[1].contains("安静模式") && !prompts[1].contains("自由探索桌面"));
        assert!(prompts.iter().all(|prompt| !prompt.contains("上次决策")));
    }

    #[test]
    fn model_schema_exposes_stop_only_during_motion() {
        use crate::chat::{ChatDoneMeta, CompactTurn, Failure, ProbeMeta};
        use std::sync::Mutex;
        struct StopModel(Mutex<Vec<serde_json::Value>>);
        impl Backend for StopModel {
            fn probe(&self, _: &AtomicBool) -> Result<ProbeMeta, Failure> { unreachable!() }
            fn run(&self, _: &ChatRequest, _: &AtomicBool, _: &mut dyn FnMut(&str)) -> Result<ChatDoneMeta, Failure> { unreachable!() }
            fn compact(&self, _: &str, _: &[CompactTurn], _: &AtomicBool) -> Result<String, Failure> { unreachable!() }
            fn decide_motion(&self, _: &ChatRequest, _: &str, schema: &serde_json::Value, _: &AtomicBool, emit: &mut dyn FnMut(&str)) -> Result<ChatDoneMeta, Failure> {
                self.0.lock().unwrap().push(schema.clone());
                emit(r#"{"action":"stop"}"#);
                Ok(ChatDoneMeta::default())
            }
        }
        let model = StopModel(Mutex::new(Vec::new()));
        let mut world = crate::world_state::WorldState::new("q", true).snapshot();
        let context = AutonomyContext {
            point: [0.5, 1.0], visible: true, allow_motion: true,
            attention: Attention::Free, fullscreen: false, category: None, pointer: None,
        };
        let cancel = AtomicBool::new(false);
        assert_eq!(model_decision(&model, &world, context, 90, 100, &cancel), None);
        world.life.motion = Some(StrollGoal {
            point: [0.9,0.4], prompt: "看看".into(), urgency: 0.5, gaze: None, mood: None,
        });
        assert_eq!(model_decision(&model, &world, context, 0, 100, &cancel), Some(Decision::Stop));
        let schemas = model.0.lock().unwrap();
        for (schema, expected) in schemas.iter().zip([vec!["keep"], vec!["keep", "stop"]]) {
            let branches = schema["oneOf"].as_array().unwrap();
            assert!(branches.iter().any(|b| b["properties"]["action"]["enum"] == serde_json::json!(expected)));
            assert!(branches.iter().any(|b| b["properties"]["action"]["const"] == "tail"
                && b["properties"]["tail"]["properties"]["pointer"]["enum"] == serde_json::json!([false])));
        }
    }

    #[test]
    fn accepts_only_a_complete_bounded_decision() {
        let tail = r#"{"action":"tail","tail":{"lift":0.5,"extension":1,"curl":-0.7,"pointer":true,"seconds":4}}"#;
        assert!(matches!(parse_decision(tail), Some(Decision::Tail(TailIntent { pointer: true, .. }))));
        assert!(parse_decision(&tail.replace("-0.7", "-2")).is_none());
        assert!(parse_decision(&tail.replace(":4", ":99")).is_none());
        assert!(parse_decision(&tail.replace("true", "[1,2]")).is_none());
        assert_eq!(parse_decision(r#"{"action":"keep"}"#), Some(Decision::Keep));
        assert_eq!(parse_decision(r#"{"action":"keep","reason":"保持注意"}"#), Some(Decision::Keep));
        assert_eq!(parse_decision(r#"{"action":"keep","point":[20,100],"prompt":"保持","urgency":0.3,"gaze":null,"mood":"calm"}"#), Some(Decision::Keep));
        assert_eq!(parse_decision(r#"{"action":"stop"}"#), Some(Decision::Stop));
        let Some(Decision::Move(goal)) = parse_decision(r#"{"action":"move","point":[23,61],"prompt":"看看上面","urgency":0.2,"gaze":[20,50],"mood":"curious"}"#) else { panic!("valid grid move rejected"); };
        assert_eq!(goal.point, [0.23,0.61]);
        assert_eq!(goal.gaze, Some([0.2,0.5]));
        for invalid in ["null", "hello", r#"{"action":"move","point":[101,0],"prompt":"走"}"#,
            r#"{"action":"move","point":[20,50],"prompt":"走","gaze":[50,101]}"#,
            r#"{"action":"move","point":[0.2,0.8],"prompt":"走"}"#,
            r#"{"point":[20,80],"prompt":"走过去"}"#,
            r#"{"action":null,"point":[20,80],"prompt":"走过去"}"#,
            r#"{"action":"keep","command":"private"}"#, r#"{"action":"move","point":[0,0],"prompt":"走","urgency":2}"#] {
            assert!(parse_decision(invalid).is_none());
        }
    }

    #[test]
    fn exploration_at_an_edge_still_has_a_destination_after_recent_travel() {
        let mut world = crate::world_state::WorldState::new("q", true).snapshot();
        for point in [[0.,1.],[1.,1.],[0.5,1.],[1.,0.],[0.,0.]] {
            let context = AutonomyContext {
                point, visible:true, allow_motion:true, attention:Attention::Free,
                fullscreen:false, category:None, pointer:None,
            };
            world.life.recent_motion = [[0.25,0.92],[0.75,0.92],[0.48,0.71],[0.9,0.76]].map(|target|
                MotionRecord { point:target,target,outcome:MotionOutcome::Arrived,at:Some(1) }).to_vec();
            for seed in (0..128).chain([u64::MAX]) {
                let goal = exploration_goal(&world, context, seed).unwrap();
                assert!(goal.valid() && distance(point,goal.point) >= 0.07);
            }
        }
    }

    #[test]
    fn explicit_floor_stroll_has_a_lateral_goal_at_edges_and_near_points() {
        let mut world = crate::world_state::WorldState::new("q", true).snapshot();
        for mode in ["quiet", "lively"] {
            world.autonomy_mode = mode.into();
            let radius = exploration_radius(&world);
            for point in [[0.,1.],[0.02,1.],[0.069,1.],[0.5,1.],[0.931,1.],[0.98,1.],[1.,1.],[0.5,0.998],[0.999,0.999]] {
                let context = AutonomyContext {
                    point, visible:true, allow_motion:true, attention:Attention::Free,
                    fullscreen:false, category:None, pointer:None,
                };
                // Including recent failed destinations and actual arrival
                // positions; accumulated travel may not create a false pause.
                world.life.recent_motion = [[0.02,1.],[0.25,1.],[0.47,1.],[0.5,1.],[0.75,1.],[0.98,1.]]
                    .map(|target| MotionRecord { point, target, outcome: MotionOutcome::Blocked, at:Some(1) }).to_vec();
                for seed in (0..256).chain([u64::MAX]) {
                    let goal = manual_stroll_goal(&world, context, seed).unwrap();
                    assert!(goal.valid());
                    assert_eq!(goal.point[1], 1.0);
                    assert!((goal.point[0]-point[0]).abs() >= 0.07);
                    assert!((goal.point[0]-point[0]).abs() <= radius + 1e-12);
                    assert!((0.02..=0.98).contains(&goal.point[0]));
                    assert_eq!(goal.gaze, Some(goal.point));
                    assert!(goal.prompt.contains("走"));
                    if point[0] <= 0.069 { assert!(goal.point[0] > point[0]); }
                    if point[0] >= 0.931 { assert!(goal.point[0] < point[0]); }
                }
            }
        }
    }

    #[test]
    fn explicit_floor_stroll_ranks_distinct_current_and_recent_targets() {
        let mut world = crate::world_state::WorldState::new("q", true).snapshot();
        world.autonomy_mode = "lively".into();
        let context = AutonomyContext {
            point:[0.5,1.0],visible:true,allow_motion:true,attention:Attention::Free,
            fullscreen:false,category:None,pointer:None,
        };
        let mut left = false;
        let mut right = false;
        for seed in 0..128 {
            world.life.motion = None;
            world.life.recent_motion.clear();
            let first = manual_stroll_goal(&world,context,seed).unwrap();
            left |= first.point[0] < context.point[0];
            right |= first.point[0] > context.point[0];
            world.life.motion = Some(first.clone());
            let second = manual_stroll_goal(&world,context,seed).unwrap();
            assert!(distance(first.point,second.point)>0.035);
            world.life.motion = None;
            world.life.recent_motion.push(MotionRecord {
                point:context.point,target:first.point,outcome:MotionOutcome::Blocked,at:Some(1),
            });
            let third = manual_stroll_goal(&world,context,seed).unwrap();
            assert!(distance(first.point,third.point)>0.035);
        }
        assert!(left && right);
    }

    #[test]
    fn explicit_floor_stroll_does_not_pause_when_six_record_history_covers_every_candidate() {
        let mut world=crate::world_state::WorldState::new("q",true).snapshot();
        world.autonomy_mode="quiet".into();
        let c=AutonomyContext { point:[0.,1.],visible:true,allow_motion:true,
            attention:Attention::Free,fullscreen:false,category:None,pointer:None };
        // The existing six-record quota covers every normalized inward
        // candidate in [.07,.20], even after using the blocked target rather
        // than only the actual stopped point. A fresh destination is impossible.
        world.life.recent_motion=(0..6).map(|i| {
            let x=0.07+i as f64*0.026;
            MotionRecord{point:[0.,1.],target:[x,1.],outcome:MotionOutcome::Blocked,at:Some(1)}
        }).collect();
        for seed in 0..128 {
            let goal=manual_stroll_goal(&world,c,seed).unwrap();
            assert_eq!(goal.point[1],1.0);
            assert!(goal.point[0]>=0.07 && goal.point[0]<=0.20+1e-12);
            assert!(world.life.recent_motion.iter().any(|r| distance(r.target,goal.point)<=0.035));
        }
        assert_eq!(world.life.recent_motion.len(),6);
    }

    #[test]
    fn airborne_manual_destination_and_autonomous_exploration_stay_independent() {
        let mut world = crate::world_state::WorldState::new("q", true).snapshot();
        world.autonomy_mode = "lively".into(); world.period = "下午".into(); world.life.energy = 80;
        let c = AutonomyContext {
            point:[0.5,1.0],visible:true,allow_motion:true,attention:Attention::Free,
            fullscreen:false,category:None,pointer:None,
        };
        let mut still_swims = false;
        for seed in 1..128 {
            assert_eq!(manual_stroll_goal(&world,c,seed).unwrap().point[1],1.0);
            if let Decision::Move(goal)=offline_decision(&world,c,seed) {
                still_swims |= goal.point[1]<0.95;
            }
            for point in [[0.5,0.997],[0.5,0.4],[0.0,0.0],[1.0,0.0]] {
                let air = AutonomyContext { point, ..c };
                let original = exploration_goal(&world,air,seed).unwrap();
                let explicit = manual_stroll_goal(&world,air,seed).unwrap();
                assert_eq!(explicit.point,original.point);
                assert_eq!(explicit.gaze,original.gaze);
                assert_eq!(explicit.urgency,original.urgency);
                assert_eq!(explicit.mood,original.mood);
                assert!(explicit.prompt.contains("游"));
            }
        }
        assert!(still_swims, "manual floor choice must not constrain autonomous exploration");
        for denied in [AutonomyContext{allow_motion:false,..c},AutonomyContext{visible:false,..c},
            AutonomyContext{attention:Attention::Engaged,..c},AutonomyContext{point:[f64::NAN,1.0],..c}] {
            assert!(manual_stroll_goal(&world,denied,1).is_none());
        }
    }

    #[test]
    fn demonstrated_floor_affordance_ranks_only_existing_lateral_moves() {
        let mut world=crate::world_state::WorldState::new("q",true).snapshot();
        world.period="下午".into();world.autonomy_mode="lively".into();world.life.energy=80;
        for point in [[0.0,1.0],[0.5,1.0],[1.0,1.0],[0.5,0.999]] {
            let context=AutonomyContext{point,visible:true,allow_motion:true,attention:Attention::Free,fullscreen:false,category:None,pointer:None};
            world.life.recent_motion=[[0.24,1.0],[0.7,1.0],[0.45,0.7]].map(|target|MotionRecord{point:target,target,outcome:MotionOutcome::Arrived,at:Some(1)}).to_vec();
            for seed in (0..128).chain([u64::MAX]){
                let baseline=offline_decision(&world,context,seed);
                let actual=prefer_floor_for_local_move(&world,context,seed,baseline.clone(),true);
                assert_eq!(prefer_floor_for_local_move(&world,context,seed,baseline.clone(),false),baseline);
                if matches!(baseline,Decision::Keep){assert_eq!(actual,Decision::Keep);continue;}
                let start=((seed%1_000_003) as f64*2.399_963).rem_euclid(std::f64::consts::TAU);
                let mut original=(0..7).map(|i| {
                    let angle=start+i as f64*2.399_963;
                    [(point[0]+angle.cos()*0.30).clamp(0.02,0.98),(point[1]+angle.sin()*0.30).clamp(0.05,1.0)]
                }).filter(|p|p[1]==1.0&&(p[0]-point[0]).abs()>=0.07).collect::<Vec<_>>();
                let score=|p:[f64;2]|world.life.recent_motion.iter().map(|m|distance(m.point,p)).fold(1.0,f64::min)+distance(point,p)*0.5;
                original.sort_by(|a,b|score(*a).total_cmp(&score(*b)));
                let Some(expected)=original.last() else {
                    assert_eq!(actual,baseline,"no existing floor candidate: retain original move");continue;
                };
                let Decision::Move(goal)=actual else {panic!("move was discarded");};
                assert!(goal.valid()&&goal.point[1]==1.0&&(goal.point[0]-context.point[0]).abs()>=0.07);
                assert_eq!(goal.point,*expected,"the original scored candidate wins, not a new teleport");
            }
        }
    }

    #[test]
    fn demonstrated_floor_affordance_has_no_effect_in_ineligible_contexts(){
        let mut world=crate::world_state::WorldState::new("q",true).snapshot();
        world.period="下午".into();world.autonomy_mode="lively".into();world.life.energy=80;
        let c=AutonomyContext{point:[0.5,1.0],visible:true,allow_motion:true,attention:Attention::Free,fullscreen:false,category:None,pointer:None};
        for blocked in [
            AutonomyContext{point:[0.5,0.729],..c},
            AutonomyContext{pointer:Some(PointerCue::Passing),..c},
            AutonomyContext{attention:Attention::Focused,..c},
            AutonomyContext{allow_motion:false,..c},
            AutonomyContext{fullscreen:true,..c},
        ]{
            for seed in 1..10{let original=offline_decision(&world,blocked,seed);assert_eq!(prefer_floor_for_local_move(&world,blocked,seed,original.clone(),true),original);}
        }
        for (mode,energy) in [("quiet",80),("lively",69)] {
            world.autonomy_mode=mode.into();world.life.energy=energy;
            for seed in 1..10{let original=offline_decision(&world,c,seed);assert_eq!(prefer_floor_for_local_move(&world,c,seed,original.clone(),true),original);}
        }
        assert!(!workspace_floor([0.372,0.729]));
        assert!(workspace_floor([0.5,0.999]));
    }

    #[test]
    fn local_policy_explores_both_axes_and_respects_attention() {
        let mut world = crate::world_state::WorldState::new("q", true).snapshot();
        world.period = "下午".into();
        let mut context = AutonomyContext {
            point: [0.5, 0.7], visible: true, allow_motion: true,
            attention: Attention::Free, fullscreen: false, category: None, pointer: None,
        };
        let goals: Vec<_> = (1..20).filter_map(|seed| match offline_decision(&world, context, seed) {
            Decision::Move(goal) => Some(goal),
            _ => None,
        }).collect();
        assert!(goals.iter().all(StrollGoal::valid));
        assert!(goals.iter().any(|goal| goal.point[0] < context.point[0]));
        assert!(goals.iter().any(|goal| goal.point[0] > context.point[0]));
        assert!(goals.iter().any(|goal| goal.point[1] < context.point[1]));
        assert!(goals.iter().any(|goal| goal.point[1] > context.point[1]));
        context.attention = Attention::Focused;
        assert_eq!(offline_decision(&world, context, 1), Decision::Keep);
    }
}
