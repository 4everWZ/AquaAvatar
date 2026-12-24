//! Dispatch and completion of one cancellable companion chat operation.
use super::*;

impl Worker {
    fn is_live(&self) -> bool {
        !self.cancel.load(Ordering::Acquire)
    }

    fn run_compaction_pass(&self, id: usize, backend: &Arc<dyn Backend>, budget: CompactionBudget, has_pending: bool) -> Result<bool, Failure> {
        let (epoch, revision, prior_summary, compact_turns, stored_turns, evict_count) = {
            let state = self.state.lock().map_err(|_| Failure::Offline("状态锁定失败。"))?;
            let s = &state.sessions[id - 1];
            let Some((ct, st, ec)) = s.plan_compaction(budget.install_history_cap / 2, has_pending) else {
                return Ok(false);
            };
            (s.epoch, s.revision, s.summary.clone(), ct, st, ec)
        };
        let new_summary = backend.compact(&prior_summary, &compact_turns, &self.cancel)?;
        if !self.is_live() {
            return Ok(false);
        }
        let mut state = self.state.lock().map_err(|_| Failure::Offline("状态锁定失败。"))?;
        if !state.live().is_some_and(|r| Arc::ptr_eq(&self.cancel, &r.cancel)) {
            return Ok(false);
        }
        let s = &mut state.sessions[id - 1];
        if s.epoch != epoch || s.revision != revision {
            return Ok(false);
        }
        let completed_end = s.turns.len().saturating_sub(usize::from(has_pending));
        let retained_tokens = s.turns.iter().take(completed_end).skip(evict_count)
            .filter(|t| t.completed).map(Turn::tokens).sum::<usize>();
        if new_summary.trim().is_empty() || estimate_tokens(&new_summary) + retained_tokens > budget.install_history_cap {
            return Err(Failure::Reply("压缩摘要超出安装预算，保留原始对话。"));
        }
        let retain = |index: usize, turn: &Turn| index >= evict_count || !turn.completed || turn.assistant.trim().is_empty();
        let mut persisted = s.to_persisted();
        persisted.turns = s.turns.iter().enumerate()
            .filter(|(index, turn)| turn.completed && retain(*index, turn))
            .map(|(_, turn)| turn.to_stored()).collect();
        persisted.summary = new_summary.clone();
        persisted.epoch += 1;
        persisted.compaction_count += 1;
        persisted.last_prompt_tokens = 0;
        // Install only after durable source archive and replacement state.
        self.store.install_compaction(id, epoch, &stored_turns, &persisted)
            .map_err(|_| Failure::Offline("无法保存压缩状态。"))?;
        let mut index = 0;
        s.turns.retain(|turn| {
            let keep = retain(index, turn);
            index += 1;
            keep
        });
        s.archived_count += stored_turns.len();
        s.summary = new_summary;
        s.epoch += 1;
        s.world.epoch = s.epoch;
        s.compaction_count += 1;
        s.last_prompt_tokens = 0;
        s.compaction_warning = None;
        s.reset_cache = true;
        Ok(true)
    }

    fn maybe_compact(&self, id: usize, kind: Kind, backend: &Arc<dyn Backend>) -> Result<(), Failure> {
        let has_pending = kind == Kind::Send;
        let (budget, est) = {
            let state = self.state.lock().map_err(|_| Failure::Offline("状态锁定失败。"))?;
            let s = &state.sessions[id - 1];
            (s.compaction_budget(state.ctx_size, state.persona_tokens, has_pending)?,
                s.estimated_tokens(state.ctx_size, state.persona_tokens, has_pending) + reply_reserve(state.ctx_size))
        };
        // Plain dialogue has no tool/vision blocks eligible for L1 pruning.
        if kind != Kind::Compact && !budget.should_compact(est) { return Ok(()); }
        self.run_compaction_pass(id, backend, budget, has_pending)?;
        Ok(())
    }

    pub(super) fn run(&self, id: usize, kind: Kind, backend: Arc<dyn Backend>, image: Option<SelectedPng>) {
        let outcome = catch_unwind(AssertUnwindSafe(|| -> Result<(Option<ProbeMeta>, Option<ChatDoneMeta>), Failure> {
            if !self.is_live() {
                return Ok((None, None));
            }
            // A new host may send before its first explicit status probe.
            let needs_probe = kind != Kind::Probe && self.state.lock()
                .map_err(|_| Failure::Offline("状态锁定失败。"))?.health != Connection::Ready;
            if needs_probe {
                let pm = backend.probe(&self.cancel)?;
                if !self.is_live() { return Ok((None, None)); }
                let mut state = self.state.lock().map_err(|_| Failure::Offline("状态锁定失败。"))?;
                state.apply_probe(pm)?;
            }
            match kind {
                Kind::Probe => Ok((Some(backend.probe(&self.cancel)?), None)),
                Kind::Compact => {
                    self.maybe_compact(id, Kind::Compact, &backend)?;
                    Ok((None, None))
                }
                Kind::Send => {
                    let compact_err = self.maybe_compact(id, Kind::Send, &backend).is_err();
                    if !self.is_live() {
                        return Ok((None, None));
                    }
                    let req = {
                        let mut state = self.state.lock().map_err(|_| Failure::Offline("状态锁定失败。"))?;
                        let ctx_size = state.ctx_size;
                        let persona = state.persona_tokens;
                        let s = &mut state.sessions[id - 1];
                        // Compaction may have taken long enough for an acknowledged
                        // movement. Capture scene and position together at dispatch,
                        // but keep touches received after Send for the next turn.
                        s.world.refresh_clock(Instant::now());
                        let mut directive=s.world.compile_turn_directive(s.pending_recall.as_deref(),&s.pending_interactions);
                        if let Some(desk)=s.desk_directive(backend.accepts_desk_language()){directive=directive.replace("</runtime_directive>",&format!("{desk}\n</runtime_directive>"));}
                        s.pending_directive=Some(directive);
                        let reserve = reply_reserve(ctx_size);
                        let (cards, memory_cost) = s.memory_projection(ctx_size, persona, true);
                        let chosen: Vec<u64> = cards.iter().map(|m| m.id).collect();
                        let memories = cards.iter().map(|m| m.text.clone()).collect();
                        if s.fixed_without_memory(persona, true) + memory_cost + estimate_tokens(&s.summary) + reserve >= ctx_size {
                            return Err(Failure::Reply("当前输入、摘要与固定上下文超出模型窗口。"));
                        }
                        if compact_err && s.estimated_with_memory(persona, memory_cost) + reserve >= ctx_size {
                            s.compaction_warning = Some("自动压缩失败，本次发送已临时裁剪最早历史。".into());
                        }
                        let projection_changed = s.last_memory_projection.as_ref().is_some_and(|old| old != &chosen)
                            || (s.last_memory_projection.is_none() && chosen.len() != s.memories.len());
                        s.last_memory_projection = Some(chosen);
                        let reset_cache = std::mem::take(&mut s.reset_cache) || projection_changed;
                        // Never reuse a media turn's visual KV for a subsequent text or another pet.
                        if image.is_some() { s.reset_cache = true; }
                        ChatRequest {
                            messages: s.build_outbound_projected(ctx_size, persona, true, memory_cost),
                            scene: s.world.scene().as_str().to_owned(),
                            summary: (!s.summary.is_empty()).then(|| s.summary.clone()),
                            memories,
                            max_tokens: reserve,
                            reset_cache,
                        }
                    };
                    let done = if let Some(png) = &image {
                        let mut done = backend.run_image(&req, png, &self.cancel, &mut |delta| self.emit(delta))?;
                        done.life_invites = false;
                        done
                    } else {
                        backend.run(&req, &self.cancel, &mut |delta| self.emit(delta))?
                    };
                    Ok((None, Some(done)))
                }
            }
        }))
        .unwrap_or_else(|_| Err("Jetson 聊天发生异常。".into()));
        self.finish(outcome);
        // The completed reply is already durable and the device slot released.
        // Only a cooperating relay opts in. Failure here cannot undo chat.
        if kind == Kind::Send {
            self.resolve_invitation(id, &*backend);
        }
    }

    fn resolve_invitation(&self, id: usize, backend: &dyn Backend) {
        let text = {
            let Ok(mut state) = self.state.lock() else { return; };
            let Some(invite) = state.invitation.as_ref() else { return; };
            if !invite.belongs_to(id, &self.cancel) || !self.is_live() { return; }
            let session=&mut state.sessions[id-1];
            let Some(turn)=session.turns.back() else{return;};
            let text=turn.user.clone();
            let desk = if backend.accepts_desk_language() { session.desk_classify_snapshot() } else { None };
            (text, desk)
        };
        let (text,desk_before)=text;
        let target = catch_unwind(AssertUnwindSafe(|| backend.invite_with_desk_state(&text,desk_before.map(|d|d.state),&self.cancel)))
            .ok().flatten();
        let snapshot = {
            let Ok(mut state) = self.state.lock() else { return; };
            if !state.invitation.as_ref().is_some_and(|i| i.belongs_to(id, &self.cancel)) { return; }
            let Some(invite) = state.invitation.take() else { return; };
            let Some(target) = target else { return; };
            if !self.is_live() || Instant::now() >= invite.expires_at { return; }
            let s = &mut state.sessions[id - 1];
            if s.world.life.revision()!=invite.revision{return;}
            match target.as_str(){
                "desk_start"|"desk_stop"=>{
                    let required=if target=="desk_start"{"ready"}else{"active"};
                    let Some(before)=desk_before.filter(|d|d.state==required) else{return;};
                    if s.desk_classify_snapshot()!=Some(before){return;}
                    let action=if target=="desk_start"{crate::desk_lease::Action::Invite}else{crate::desk_lease::Action::Stop};
                    let _=s.request_desk(action);
                }
                _=>{
                    let clock=s.world.clock(false);
                    if s.sync_life(&self.store,id,clock,Some(("invite",&target,invite.revision))).is_err(){return;}
                }
            }
            s.world.life_snapshot()
        };
        (self.on_life_update)(id, snapshot);
    }

    fn emit(&self, delta: &str) {
        if delta.is_empty() {
            return;
        }
        let Ok(mut state) = self.state.lock() else {
            return;
        };
        let before = state.connection();
        let Some(active) = state
            .live()
            .filter(|run| run.kind == Kind::Send && Arc::ptr_eq(&self.cancel, &run.cancel))
        else {
            return;
        };
        let id = active.owner;
        let was_speaking = active.phase == ActivityPhase::Speaking;
        let Some(turn) = state.sessions[id - 1].turns.back_mut() else {
            return;
        };
        let room = MAX_REPLY - turn.reply_chars;
        let mut chars = delta.chars();
        for ch in chars.by_ref().take(room) {
            turn.assistant.push(ch);
            turn.reply_chars += 1;
        }
        turn.truncated |= chars.next().is_some();
        if room == 0 {
            return;
        }
        state.health = Connection::Ready;
        if !was_speaking {
            if let Some(active) = &mut state.active {
                active.phase = ActivityPhase::Speaking;
            }
            let _ = self.activity.send((id, ActivityPhase::Speaking));
        }
        state.changed(id, before);
    }

    pub(super) fn finish_error(&self, msg: &'static str) {
        self.finish(Err(Failure::Offline(msg)));
    }

    fn finish(&self, result: Result<(Option<ProbeMeta>, Option<ChatDoneMeta>), Failure>) {
        let Ok(mut state) = self.state.lock() else {
            return;
        };
        let before = state.connection();
        if !state
            .active
            .as_ref()
            .is_some_and(|run| Arc::ptr_eq(&self.cancel, &run.cancel))
        {
            return;
        }
        let Some(active) = state.active.take() else {
            return;
        };
        if active.cancel.load(Ordering::Acquire) {
            return;
        }
        let id = active.owner;
        if active.phase != ActivityPhase::Idle {
            let _ = self.activity.send((id, ActivityPhase::Idle));
        }

        let error = match result {
            Ok((probe_meta, done_meta)) => {
                state.health = Connection::Ready;
                if let Some(pm) = probe_meta {
                    if state.apply_probe(pm).is_err() { state.health = Connection::Offline; }
                }
                let s = &mut state.sessions[id - 1];
                if active.kind == Kind::Send {
                    s.pending_directive = None;
                    s.pending_recall = None;
                }
                let supports_invites = done_meta.as_ref().is_some_and(|dm| dm.life_invites);
                if let Some(dm) = done_meta {
                    if let Some(pt) = dm.prompt_tokens { s.last_prompt_tokens = pt; }
                    if let Some(ct) = dm.cached_tokens { s.last_cached_tokens = ct; }
                }
                let mut err = None;
                if active.kind == Kind::Send {
                    if let Some(turn) = s.turns.back_mut() {
                        if turn.truncated { err = Some("回复过长，已保留前 12000 字。".into()); }
                        else if turn.assistant.trim().is_empty() { err = Some("Jetson 未返回回复正文。".into()); }
                        else { turn.completed = true; }
                    }
                    let _ = self.store.save_state(id, &s.to_persisted());
                    if supports_invites && err.is_none()
                        && s.turns.back().is_some_and(|turn| turn.completed)
                        && s.world.life.revision() == active.life_revision
                        && Instant::now() < active.expires_at
                    {
                        state.invitation = Some(PendingInvitation {
                            owner: id, revision: active.life_revision,
                            expires_at: active.expires_at, cancel: active.cancel.clone(),
                        });
                    }
                }
                err
            }
            Err(Failure::Offline(message)) => { state.health = Connection::Offline; Some(message.to_owned()) }
            Err(Failure::Reply(message)) => { state.health = Connection::Ready; Some(message.to_owned()) }
        };
        let s = &mut state.sessions[id - 1];
        if active.kind == Kind::Send && error.is_some() { s.reset_cache = true; }
        if active.image && error.is_some() { s.drop_unanswered_image(); }
        s.error = error;
        if active.kind == Kind::Send {
            s.pending_directive = None;
            s.pending_interactions.clear();
            s.pending_recall = None;
        }
        state.changed(id, before);
    }
}
