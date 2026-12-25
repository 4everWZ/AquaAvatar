//! Reading participation and the durable bookmark boundary for desktop support.
use super::*;

impl Life {
    /// A standing reading support receipt is specific to the live renderer,
    /// never a durable right to resume holding a book. Keep the complete
    /// reading selection/bookmarks/evidence and history, but save a neutral
    /// paused desktop state understood by the previous serialized schema.
    pub(crate) fn rollback_safe_desktop_read(&self) -> Result<Option<Self>, String> {
        if self.activity != DesktopRead { return Ok(None); }
        let mut saved = self.clone();
        let reading = saved.reading.as_mut().ok_or("桌面阅读缺少书签状态。")?;
        reading.set_phase(ReadingPhase::Paused, saved.settled_at);
        saved.activity = Idle;
        saved.outcome = Outcome::Cancelled;
        saved.book_on_sofa = false;
        saved.revision = saved.revision.saturating_add(1);
        saved.next_at = saved.settled_at.saturating_add(saved.stable_duration(false));
        if !saved.valid() { return Err("桌面阅读无法安全保存。".into()); }
        Ok(Some(saved))
    }

    pub fn reading_catalog(&self) -> Vec<BookInfo> {
        self.reading.as_ref().map_or_else(|| ReadingState::default().catalog(), ReadingState::catalog)
    }

    /// Only the active renderer receives the next unit. Dialogue and reasoning
    /// callers should use read_evidence, which excludes unfinished units.
    pub fn reading_unit(&self) -> Option<ReadingUnit> {
        self.reading.as_ref()?.next_unit()
    }

    pub fn read_evidence(&self) -> Vec<ReadingUnit> {
        self.reading.as_ref().map_or_else(Vec::new, ReadingState::evidence)
    }

    pub fn reading_evidence_prompt(&self) -> Option<String> {
        self.reading.as_ref()?.evidence_prompt()
    }

    // A real interruption invalidates the old renderer revision even when
    // the confirmed seated pose and the exact bookmark stay unchanged.
    pub fn pause_reading(&mut self, now: u64) {
        if let Some(reading) = &mut self.reading {
            if reading.accepting() {
                reading.set_phase(ReadingPhase::Paused, now);
                self.revision += 1;
            }
        }
    }

    /// A new form owns a new renderer revision. The confirmed activity and
    /// bookmark continue; old renderer receipts cannot enter the new form.
    pub fn reading_renderer_changed(&mut self) {
        if self.reading.as_ref().is_some_and(ReadingState::accepting) {
            self.revision += 1;
        }
    }

    pub(super) fn prepare_reading_poll(&mut self, visible: bool, clock: &mut Clock) {
        if visible && clock.can_read && self.reading.is_none() {
            self.reading = Some(ReadingState::default());
        }
        if !visible {
            self.pause_reading(clock.now);
            clock.can_read = false;
            clock.can_stroll = Some(false);
        }
    }

    pub fn reading_poll(&mut self, visible: bool, mut clock: Clock) {
        self.prepare_reading_poll(visible, &mut clock);
        self.poll(clock);
    }

    pub fn reading_action(&mut self, action: &ReadingAction, revision: u64, clock: Clock) -> Result<(), String> {
        if revision != self.revision { return Err("生活状态已更新，请刷新后再试。".into()); }
        if clock.now < self.settled_at { return Err("阅读回执时钟已失效。".into()); }
        let mut reading = self.reading.clone().unwrap_or_default();
        if let ReadingAction::GiftBook { book } = action {
            reading.gift(book.clone())?;
            self.reading = Some(reading);
            return Ok(());
        }
        if *action == ReadingAction::Interrupt {
            self.pause_reading(clock.now);
            return Ok(());
        }
        if !clock.can_read || (clock.busy && matches!(action, ReadingAction::Select { .. })) {
            return Err("当前不能确认阅读回执。".into());
        }
        let phase = reading.phase();
        let mut new_activity = None;
        match action {
            ReadingAction::Select { book } if phase == ReadingPhase::Shelved
                && matches!(self.activity, Idle | Sit | SofaIdle | DesktopSit) => {
                reading.select(book, clock.now)?;
            }
            ReadingAction::TakeBook if phase == ReadingPhase::AwaitingBook && !reading.expired(clock.now) => {
                reading.set_phase(ReadingPhase::AwaitingSeat, clock.now);
                self.book_on_sofa = false;
            }
            ReadingAction::Seat | ReadingAction::BeginReading { support: ReadingSupport::Seated }
                if phase == ReadingPhase::AwaitingSeat && !reading.expired(clock.now) => {
                reading.set_phase(ReadingPhase::Reading, clock.now);
                new_activity = Some(Read);
            }
            // Desktop read selects a preparatory DesktopSit/Accepted activity;
            // it does not require the actual model to sit. Keep the original
            // receipt window, permission and revision checks above and never
            // advance the bookmark when confirming the pose.
            ReadingAction::BeginReading { support: ReadingSupport::Standing }
                if self.activity == DesktopSit && self.outcome == Outcome::Accepted
                    && phase == ReadingPhase::AwaitingSeat && !reading.expired(clock.now) => {
                reading.set_phase(ReadingPhase::Reading, clock.now);
                new_activity = Some(DesktopRead);
            }
            ReadingAction::Progress { unit, offset } if self.activity.reading() => {
                reading.progress(*unit, *offset, clock.now)?;
            }
            ReadingAction::Resume if phase == ReadingPhase::Paused && reading.next_unit().is_some() => {
                // Resume is itself a receipt that the renderer has restored the
                // confirmed book and stable reading support, and attention is back on the page.
                reading.set_phase(if self.activity.reading() { ReadingPhase::Reading } else { ReadingPhase::AwaitingBook }, clock.now);
            }
            ReadingAction::Stop if reading.active() => {
                // A stop receipt retires this book. Only the legacy room
                // sequence may claim that the book was put by the sofa.
                reading.set_phase(ReadingPhase::Shelved, clock.now);
                match self.activity {
                    Read => { self.book_on_sofa = true; new_activity = Some(Sit); }
                    DesktopRead => { self.book_on_sofa = false; new_activity = Some(Idle); }
                    _ => (),
                }
            }
            _ => return Err("该阅读回执不适用于当前状态。".into()),
        }
        self.reading = Some(reading);
        if let Some(activity) = new_activity {
            self.change(activity, Outcome::Completed, clock, false);
        } else {
            self.revision += 1;
            if matches!(action, ReadingAction::Select { .. } | ReadingAction::Resume) {
                self.next_at = clock.now.saturating_add(self.stable_duration(clock.lively));
            }
        }
        Ok(())
    }
}
