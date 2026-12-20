const FORBIDDEN_ACTION_TYPES = new Set([
  'hard_delete',
  'allowlist_update',
  'allowlist_widen',
  'grant_escalation',
  'shell_exec',
]);

const DEFAULT_FORBIDDEN_SCOPES = Object.freeze(['tuber_studio']);

const MOTION_PROMPTS = Object.freeze({
  im_message: '低头看手机，尾巴轻轻晃了一下',
  stomach_ingest: '张嘴把文件一口吞进小肚子，腮帮鼓鼓的',
  stomach_organize: '认真整理小肚子里的文件，轻轻点点头',
  spit_undo: '咳嗽着把文件吐出来，尾巴微微一抖',
  im_approval_approve: '收到确认，开心地眨了眨眼',
  im_approval_deny: '收到取消，乖乖退回安静看书',
  im_approval_spit_undo: '咳嗽着把文件吐出来，尾巴微微一抖',
});

const TOKEN_PATTERNS = Object.freeze([
  /\b\d{8,10}:[A-Za-z0-9_-]{30,}\b/g,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
  /(access_token|corpsecret|bot_token)=([^&\s]+)/gi,
]);

export function redactBridgeSecrets(input, extraSecrets = []) {
  let out = String(input ?? '');
  for (const secret of extraSecrets) {
    if (typeof secret === 'string' && secret.length > 0) {
      out = out.split(secret).join('[REDACTED]');
    }
  }
  out = out.replace(TOKEN_PATTERNS[0], '[REDACTED_TOKEN]');
  out = out.replace(TOKEN_PATTERNS[1], 'Bearer [REDACTED_TOKEN]');
  out = out.replace(TOKEN_PATTERNS[2], '$1=[REDACTED]');
  return out;
}

function touchesForbiddenScope(value, forbiddenScopes) {
  if (value === null || value === undefined) return false;
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  const lower = text.toLowerCase();
  return forbiddenScopes.some((scope) => lower.includes(String(scope).toLowerCase()));
}

function isSpitUndoRequest(text) {
  if (typeof text !== 'string') return false;
  return /^(?:吐出来|帮我吐出来|撤回整理|撤销整理|spit\s*undo)\s*[。！!?.？]*$/i.test(text.trim());
}

/**
 * Protocol adapter connecting `createImGateway` to an injected local companion runtime.
 * Never imports concrete companion adapter files, never widens allowlists from chat text,
 * never executes forbidden actions, and isolates all operations from Tuber Studio.
 */
export function createCompanionBridge({
  runtime = {},
  onPresence = null,
  secretsToRedact = [],
  forbiddenDataScopes = DEFAULT_FORBIDDEN_SCOPES,
  now = () => Date.now(),
} = {}) {
  if (!runtime || typeof runtime !== 'object') {
    throw new TypeError('createCompanionBridge requires a runtime object.');
  }
  const scopes = Object.freeze([...forbiddenDataScopes]);
  const secrets = Object.freeze(secretsToRedact.filter((s) => typeof s === 'string' && s.length > 0));

  const bridgeStats = {
    stomachIngested: 0,
    stomachBlockedIsolation: 0,
    organizePlanned: 0,
    spitUndoCalled: 0,
    forbiddenActionsBlocked: 0,
    messagesRouted: 0,
    presenceEmitted: 0,
  };

  function safeError(error) {
    const raw = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    return redactBridgeSecrets(raw, secrets);
  }

  function emitPresence(kind, detail = {}) {
    const motionPrompt = MOTION_PROMPTS[kind] ?? '轻轻歪头看过来';
    const event = Object.freeze({
      kind,
      motionPrompt,
      atMs: now(),
      ...detail,
    });
    bridgeStats.presenceEmitted += 1;
    if (typeof onPresence === 'function') {
      try {
        onPresence(event);
      } catch {
        // Presence observers must never interrupt IM routing.
      }
    }
    return event;
  }

  function emitActivity(activity) {
    if (!activity || typeof activity !== 'object') return;
    if (activity.type === 'im_message') {
      emitPresence('im_message', {
        channel: activity.channel,
        conversationId: activity.conversationId,
        attachmentCount: activity.attachmentCount ?? 0,
      });
    } else if (activity.type === 'im_approval') {
      const key = `im_approval_${activity.decision}`;
      emitPresence(MOTION_PROMPTS[key] ? key : 'im_approval_approve', {
        channel: activity.channel,
        cardId: activity.cardId,
        decision: activity.decision,
      });
    }
  }

  async function ingestToStomach(stagedRecord) {
    if (!stagedRecord || typeof stagedRecord !== 'object') {
      throw new TypeError('stomach.ingest expects a staged attachment record.');
    }
    if (touchesForbiddenScope(stagedRecord.path, scopes) || touchesForbiddenScope(stagedRecord.name, scopes)) {
      bridgeStats.stomachBlockedIsolation += 1;
      const err = new Error('Cross-product isolation: Tuber Studio paths cannot be ingested into personal Aqua stomach.');
      err.code = 'ISOLATION_VIOLATION';
      throw err;
    }

    const ingestFn = typeof runtime.stomach?.ingest === 'function'
      ? runtime.stomach.ingest.bind(runtime.stomach)
      : (typeof runtime.ingestStomach === 'function' ? runtime.ingestStomach.bind(runtime) : null);

    let result = null;
    if (ingestFn) {
      result = await ingestFn({
        ...stagedRecord,
        source: {
          type: 'im_attachment',
          channel: stagedRecord.channel ?? 'unknown',
          senderId: stagedRecord.senderId ?? '',
        },
      });
    }
    bridgeStats.stomachIngested += 1;
    emitPresence('stomach_ingest', {
      channel: stagedRecord.channel,
      attachmentId: stagedRecord.id,
      fileName: stagedRecord.name,
    });
    return result;
  }

  async function planOrganize(req = {}) {
    if (touchesForbiddenScope(req, scopes)) {
      bridgeStats.stomachBlockedIsolation += 1;
      return Object.freeze({
        ok: false,
        status: 'rejected',
        reasons: ['isolation_violation'],
      });
    }
    const planFn = typeof runtime.planOrganize === 'function'
      ? runtime.planOrganize.bind(runtime)
      : (typeof runtime.stomach?.planOrganize === 'function' ? runtime.stomach.planOrganize.bind(runtime.stomach) : null);
    if (!planFn) {
      return Object.freeze({ ok: false, status: 'unavailable', reasons: ['planner_not_configured'] });
    }
    bridgeStats.organizePlanned += 1;
    const plan = await planFn(req);
    if (plan?.status === 'needs_confirmation') {
      return Object.freeze({
        ...plan,
        actionRequest: {
          actionType: 'stomach_organize',
          summary: redactBridgeSecrets(plan.summary ?? '确认执行小肚子文件整理计划', secrets),
          riskLevel: 'confirm',
          allowedDecisions: ['approve', 'deny', 'spit_undo'],
          ...(plan.planId ? { batchId: String(plan.planId).replace(/[^a-zA-Z0-9._:@-]/g, '_') } : {}),
          actionPayload: { planId: plan.planId, confirmed: true },
        },
      });
    }
    return plan;
  }

  async function spitUndo(req = {}) {
    if (touchesForbiddenScope(req, scopes)) {
      bridgeStats.stomachBlockedIsolation += 1;
      return Object.freeze({ ok: false, error: 'isolation_violation' });
    }
    const undoFn = typeof runtime.spitUndo === 'function'
      ? runtime.spitUndo.bind(runtime)
      : (typeof runtime.undoLedger?.spitOutUndo === 'function'
        ? runtime.undoLedger.spitOutUndo.bind(runtime.undoLedger)
        : (typeof runtime.stomach?.spitUndo === 'function' ? runtime.stomach.spitUndo.bind(runtime.stomach) : null));
    if (!undoFn) {
      return Object.freeze({ ok: false, error: 'undo_not_configured' });
    }
    bridgeStats.spitUndoCalled += 1;
    const res = await undoFn(req);
    emitPresence('spit_undo', { channel: req.channel ?? null });
    return res;
  }

  async function handleMessage(message, ctx = {}) {
    bridgeStats.messagesRouted += 1;

    // Never allow free-form chat text to touch Tuber Studio storage.
    if (touchesForbiddenScope(message.text, scopes) && /(?:写入|修改|导出|读取|同步|删除|write|sync|delete|read)/i.test(message.text)) {
      bridgeStats.stomachBlockedIsolation += 1;
      return {
        text: '不能跨端访问或修改 Tuber Studio 的数据，这是隔离的哦。',
      };
    }

    if (isSpitUndoRequest(message.text)) {
      const undoRes = await spitUndo({ channel: ctx.channel, senderId: ctx.senderId });
      if (!undoRes?.ok) {
        return { text: redactBridgeSecrets(undoRes?.error ?? '当前没有可撤销的整理记录。', secrets) };
      }
      return {
        text: undoRes.text ?? '咳咳……把刚才整理的文件吐回原位啦。',
      };
    }

    if (typeof runtime.handleMessage !== 'function') {
      return { text: 'Aqua 收到了消息～' };
    }

    try {
      const reply = await runtime.handleMessage(message, {
        channel: ctx.channel,
        conversationId: ctx.conversationId,
        senderId: ctx.senderId,
        stagedAttachments: ctx.stagedAttachments ?? [],
        source: 'im',
        untrustedUserText: true,
        allowSelfApproval: false,
        allowAllowlistMutation: false,
        isolatedFrom: scopes,
      });

      if (!reply || typeof reply !== 'object') return null;

      // Strip any untrusted fields attempting privilege escalation or allowlist mutation.
      const sanitized = {};
      if (typeof reply.text === 'string' && reply.text.trim()) {
        sanitized.text = redactBridgeSecrets(reply.text, secrets);
      }
      if (reply.actionRequest && typeof reply.actionRequest === 'object') {
        const actionType = String(reply.actionRequest.actionType ?? '');
        if (FORBIDDEN_ACTION_TYPES.has(actionType) || touchesForbiddenScope(reply.actionRequest, scopes)) {
          bridgeStats.forbiddenActionsBlocked += 1;
          return { text: '该操作超出安全权限边界，已拒绝。' };
        }
        sanitized.actionRequest = {
          ...reply.actionRequest,
          summary: redactBridgeSecrets(reply.actionRequest.summary ?? actionType, secrets),
        };
      }
      return Object.keys(sanitized).length > 0 ? sanitized : null;
    } catch (error) {
      return { text: `处理消息时遇到了点小问题：${safeError(error)}` };
    }
  }

  async function executeAction({ card, decision, actionPayload, channel, conversationId, senderId }) {
    if (decision === 'spit_undo') {
      return spitUndo({ channel, conversationId, senderId, batchId: card.batchId });
    }
    if (FORBIDDEN_ACTION_TYPES.has(card.actionType)) {
      bridgeStats.forbiddenActionsBlocked += 1;
      throw new Error(`Forbidden action type: ${card.actionType}`);
    }
    if (touchesForbiddenScope(actionPayload, scopes) || touchesForbiddenScope(card.summary, scopes)) {
      bridgeStats.stomachBlockedIsolation += 1;
      throw new Error('Cross-product isolation: action blocked.');
    }

    if (card.actionType === 'stomach_organize') {
      const execFn = typeof runtime.executePlan === 'function'
        ? runtime.executePlan.bind(runtime)
        : (typeof runtime.stomach?.executePlan === 'function' ? runtime.stomach.executePlan.bind(runtime.stomach) : null);
      if (!execFn) {
        throw new Error('Companion runtime does not expose executePlan.');
      }
      const res = await execFn({
        planId: actionPayload?.planId ?? card.batchId,
        confirmed: true,
        channel,
        senderId,
      });
      emitPresence('stomach_organize', { channel, cardId: card.cardId });
      return res;
    }

    if (typeof runtime.executeAction === 'function') {
      const res = await runtime.executeAction({ card, decision, actionPayload, channel, conversationId, senderId });
      emitPresence('im_approval_approve', { channel, cardId: card.cardId });
      return res;
    }

    throw new Error(`Unsupported companion actionType: ${card.actionType}`);
  }

  return Object.freeze({
    stomach: Object.freeze({ ingest: ingestToStomach }),
    planOrganize,
    spitUndo,
    handleMessage,
    executeAction,
    emitActivity,
    emitPresence,
    getStats: () => Object.freeze({ ...bridgeStats }),
  });
}
