//! Desktop requests use the same life record and real movement receipts.
use super::*;

impl Life {
    pub(crate) fn desktop_menu(&mut self, action: &str, goal: Option<StrollGoal>, context: AutonomyContext, clock: Clock) -> Result<(), String> {
        if !context.visible || !valid_point(context.point) { return Err("当前桌宠不可交互。".into()); }
        if self.motion.is_some() { self.record_motion(context.point, MotionOutcome::Cancelled, clock.now); }
        self.last_decision = None;
        let result = match action {
            "read" => self.desktop_read_request(clock),
            "invite" if self.bedtime_pending() => self.act("cancel", "", self.revision, clock),
            "invite" => self.desktop_invite("nap", self.revision, clock),
            "stroll" => {
                let goal = goal.filter(|goal| context.eligible() && goal.valid()
                    && distance(goal.point, context.point) > MOTION_ARRIVAL_TOLERANCE)
                    .ok_or("当前工作区禁止散步或没有可达目标。")?;
                self.authorize_goal(goal, DecisionSource::Manual, clock);
                self.last_decision = Some(DecisionRecord { source: DecisionSource::Manual, action: crate::autonomy::DecisionAction::Move });
                Ok(())
            }
            "idle" | "sit" | "eat" | "nap" => {
                let activity = match action { "sit" => DesktopSit, "eat" => DesktopEat, "nap" => DesktopNap, _ => Idle };
                self.change(activity, Outcome::Completed, clock, false);
                Ok(())
            }
            _ => Err("未注册的动作。".into()),
        };
        if result.is_ok() && action != "invite" && !self.activity.resting() {
            self.desktop_awake_grace(clock);
        }
        result
    }

    pub(super) fn desktop_read_request(&mut self, clock: Clock) -> Result<(), String> {
        if !clock.can_read { return Err("当前形态不支持阅读。".into()); }
        if self.activity.reading() && self.reading.as_ref().is_some_and(|r| r.phase() == ReadingPhase::Reading) {
            return Ok(());
        }
        let seed = self.draw(clock.now);
        let reading = self.reading.get_or_insert_with(ReadingState::default);
        let book = reading.choose(seed).ok_or("没有未读完的读物。")?;
        // Preparatory posture is visible while actual book/support receipts wait.
        // Changing the pose does not acknowledge either a prop or a bookmark.
        self.change(DesktopSit, Outcome::Accepted, clock, false);
        self.reading_action(&ReadingAction::Select { book }, self.revision, Clock { busy: false, ..clock })
    }

    pub(crate) fn desktop_invite(&mut self, target: &str, revision: u64, clock: Clock) -> Result<(), String> {
        if revision != self.revision || self.bedtime_pending() { return Err("活动已变化，请重新邀请。".into()); }
        self.settle(clock.now);
        let tired = self.energy() <= 25;
        let decline_activity = if self.activity == Stroll { Idle } else { self.activity };
        match target {
            "read" if !tired && !self.activity.resting() => self.desktop_read_request(clock),
            "read" | "nap" if target == "read" || !tired && self.energy() >= 90 => {
                let reading = self.reading.clone();
                self.change(decline_activity, Outcome::Declined, clock, false);
                self.reading = reading;
                Ok(())
            }
            "nap" if matches!(self.activity, Eat | DesktopEat) || self.activity.reading() && !tired => {
                self.change(self.activity, Outcome::Deferred, clock, false);
                Ok(())
            }
            "nap" => {
                self.change(DesktopNap, Outcome::Accepted, clock, false);
                Ok(())
            }
            _ => Err("未注册的生活邀请。".into()),
        }
    }

    pub(super) fn start_rest(&mut self, clock: Clock, desktop: bool) {
        if desktop { self.change(DesktopNap, Outcome::Accepted, clock, false); }
        else { self.start_bedtime(clock); }
    }

    pub(super) fn desktop_awake_grace(&mut self, clock: Clock) {
        self.desktop_awake_until = self.desktop_awake_until.max(
            clock.now.max(self.settled_at).saturating_add(DESKTOP_AWAKE_GRACE));
    }

    // Touch and a foreground conversation wake a real saved nap. No activity
    // replacement for an already awake user, book, route or prop.
    pub(crate) fn desktop_user_awake(&mut self, clock: Clock) -> bool {
        self.desktop_awake_grace(clock);
        if !self.activity.resting() { return false; }
        self.change(Idle, Outcome::Cancelled, clock, false);
        true
    }

    pub(crate) fn open_desktop(&mut self, clock: Clock) -> bool {
        self.desktop_awake_grace(clock);
        self.activity.resting()
    }

    pub(crate) fn recover_desktop(&mut self, clock: Clock) {
        self.recover_with_policy(clock, true);
        if self.activity.resting() {
            // Recovering time spent away may count real rest but opening the
            // desktop is a fresh awake visit, including legacy night saves.
            self.change(Idle, Outcome::Completed, clock, true);
        }
        self.desktop_awake_grace(clock);
    }

    pub(crate) fn poll_desktop(&mut self, clock: Clock) { self.poll_with_policy(clock, false); }

    pub(crate) fn reading_poll_desktop(&mut self, visible: bool, mut clock: Clock) {
        self.prepare_reading_poll(visible, &mut clock);
        self.poll_desktop(clock);
    }
}
