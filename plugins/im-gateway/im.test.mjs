import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  TokenBucketLimiter,
  createImGateway,
  createQqOneBotAdapter,
  createTelegramAdapter,
  createWeComAdapter,
  parseCqSegments,
  parseReplyConfirmation,
  parseWeComXml,
  sanitizeAttachmentName,
  stageAttachmentToInbox,
  verifyHmacSignature,
  verifyWeComSignature,
} from './index.mjs';

function makeJsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function makeTempInbox(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aqua-im-test-'));
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

function makeFakeAdapter({ id, channel, sendImpl, startImpl, downloadImpl }) {
  return {
    id,
    domain: 'im_channel',
    apiVersion: 1,
    channel,
    meta: {
      id,
      domain: 'im_channel',
      name: `Fake ${channel}`,
      version: '1.0.0',
      default_enabled: true,
      capabilities: ['text', 'attachments'],
      origin: 'builtin',
    },
    start(ctx) {
      return startImpl ? startImpl(ctx) : undefined;
    },
    async send(msg) {
      return sendImpl ? sendImpl(msg) : { ok: true, externalId: `ext_${msg.conversationId}` };
    },
    ...(downloadImpl ? { downloadAttachment: downloadImpl } : {}),
    stop() {},
  };
}

test('default-deny allowlist drops strangers, empty lists, and wildcard "*" across all 3 adapters', async () => {
  const received = [];
  const activities = [];
  const stomachItems = [];

  for (const allowlistConfig of [
    [],
    ['*'],
    { telegram: ['*'], qq_onebot_v11: [], wecom: ['owner_wc'] },
  ]) {
    const gateway = createImGateway({
      ownerAllowlist: allowlistConfig,
      bridge: {
        handleMessage: async (msg) => {
          received.push(msg);
          return { text: 'should not happen' };
        },
        stomach: { ingest: async (item) => stomachItems.push(item) },
      },
      onActivity: (evt) => activities.push(evt),
    });

    const tg = createTelegramAdapter({
      botToken: 'test-token-tg',
      ownerAllowlist: Array.isArray(allowlistConfig) ? allowlistConfig : allowlistConfig.telegram,
      autoPoll: false,
      fetch: async () => {
        throw new Error('fetch must not be called for unauthorized messages');
      },
    });
    const qq = createQqOneBotAdapter({
      ownerAllowlist: Array.isArray(allowlistConfig) ? allowlistConfig : allowlistConfig.qq_onebot_v11,
      autoConnect: false,
      fetch: async () => {
        throw new Error('fetch must not be called for unauthorized messages');
      },
    });
    const wc = createWeComAdapter({
      corpId: 'corp-test',
      corpSecret: 'secret-test',
      agentId: 1001,
      ownerAllowlist: Array.isArray(allowlistConfig) ? allowlistConfig : allowlistConfig.wecom,
      fetch: async () => {
        throw new Error('fetch must not be called for unauthorized messages');
      },
    });

    gateway.registerAdapter(tg);
    gateway.registerAdapter(qq);
    gateway.registerAdapter(wc);
    await gateway.startAll();

    const tgRes = await tg.processUpdate({
      update_id: 1,
      message: { message_id: 10, from: { id: 99999 }, chat: { id: 99999 }, date: 1700000000, text: 'hi' },
    });
    assert.equal(tgRes.dropped, true);
    assert.equal(tgRes.reason, 'unauthorized');

    const qqRes = await qq.processEvent({
      post_type: 'message',
      message_type: 'private',
      message_id: 20,
      user_id: 88888,
      time: 1700000000,
      raw_message: 'hi',
    });
    assert.equal(qqRes.dropped, true);
    assert.equal(qqRes.reason, 'unauthorized');

    const wcRes = await wc.processCallback({
      FromUserName: 'stranger_wc',
      MsgId: '30',
      MsgType: 'text',
      Content: 'hi',
      CreateTime: 1700000000,
    });
    assert.equal(wcRes.dropped, true);
    assert.equal(wcRes.reason, 'unauthorized');

    // Router-level guard also silently drops even if called directly.
    const directDrop = await gateway.routeInbound('im_telegram', {
      channel: 'telegram',
      messageId: 'm-stranger',
      conversationId: 'c-1',
      senderId: 'stranger_1',
      text: 'bypass attempt',
      receivedAtMs: 1700000000000,
    });
    assert.equal(directDrop.dropped, true);
    assert.equal(directDrop.reason, 'unauthorized');
    assert.equal(gateway.getStats().inboundDroppedUnauthorized, 1);

    await gateway.stopAll();
  }

  assert.equal(received.length, 0);
  assert.equal(activities.length, 0);
  assert.equal(stomachItems.length, 0);
});

test('single adapter throw and timeout isolate only that adapter while siblings stay healthy', async () => {
  const sent = [];
  const gateway = createImGateway({
    ownerAllowlist: ['owner_1'],
    isolationTimeoutMs: 60,
    bridge: {
      handleMessage: async (msg) => ({ text: `echo:${msg.channel}:${msg.text}` }),
    },
  });

  gateway.registerAdapter(makeFakeAdapter({
    id: 'im_telegram',
    channel: 'telegram',
    sendImpl: async () => {
      throw new Error('telegram boom');
    },
  }));
  gateway.registerAdapter(makeFakeAdapter({
    id: 'im_qq_onebot',
    channel: 'qq_onebot_v11',
    sendImpl: async (msg) => {
      await new Promise((r) => setTimeout(r, 200));
      return { ok: true, externalId: msg.conversationId };
    },
  }));
  gateway.registerAdapter(makeFakeAdapter({
    id: 'im_wecom',
    channel: 'wecom',
    sendImpl: async (msg) => {
      sent.push(msg);
      return { ok: true, externalId: 'wc_ok_1' };
    },
  }));

  await gateway.startAll();

  const rTg = await gateway.send({ channel: 'telegram', conversationId: 'owner_1', text: 'hello' });
  assert.equal(rTg.ok, false);

  const rQq = await gateway.send({ channel: 'qq_onebot_v11', conversationId: 'owner_1', text: 'hello' });
  assert.equal(rQq.ok, false);
  assert.match(rQq.error, /TimeoutError/i);

  const rWc = await gateway.send({ channel: 'wecom', conversationId: 'owner_1', text: 'still alive' });
  assert.equal(rWc.ok, true);
  assert.equal(rWc.externalId, 'wc_ok_1');
  assert.equal(sent.length, 1);

  const healthById = Object.fromEntries(gateway.getHealth().map((h) => [h.plugin_id, h]));
  assert.equal(healthById.im_telegram.status, 'degraded');
  assert.equal(healthById.im_qq_onebot.status, 'degraded');
  assert.equal(healthById.im_qq_onebot.reason, 'timeout');
  assert.equal(healthById.im_wecom.status, 'ready');

  await gateway.stopAll();
});

test('phone attachments stage safely into inbox and stomach hook; traversal and oversized rejected', async (t) => {
  const inboxDir = makeTempInbox(t);
  const stomachItems = [];
  const activities = [];
  const audits = [];
  const sampleBytes = Buffer.from('hello-aqua-photo-bytes');

  // Direct sanitization checks for path traversal vectors.
  for (const badName of [
    '../secret.txt',
    '..\\evil.exe',
    '%2e%2e/etc/passwd',
    'foo/../../bar.png',
    'C:\\Windows\\win.ini',
    '/etc/shadow',
    'null\0byte.txt',
  ]) {
    assert.throws(() => sanitizeAttachmentName(badName), /path|traversal|absolute|null/i);
  }
  assert.equal(sanitizeAttachmentName('课堂笔记.pdf'), '课堂笔记.pdf');
  assert.equal(sanitizeAttachmentName('CON.txt'), '_CON.txt');

  // Direct oversized check.
  assert.throws(() => stageAttachmentToInbox({
    inboxDir,
    attachmentId: 'big_1',
    originalName: 'big.bin',
    data: Buffer.alloc(128),
    maxBytes: 64,
  }), /size cap/i);

  const mockFetch = async (url) => {
    if (String(url).includes('/getFile')) {
      return makeJsonResponse({ ok: true, result: { file_id: 'f_1', file_size: sampleBytes.length, file_path: 'documents/note.txt' } });
    }
    if (String(url).includes('/file/bot')) {
      return new Response(sampleBytes, { status: 200, headers: { 'content-type': 'text/plain' } });
    }
    if (String(url).includes('/sendMessage')) {
      return makeJsonResponse({ ok: true, result: { message_id: 77 } });
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  };

  const gateway = createImGateway({
    ownerAllowlist: ['10001'],
    inboxDir,
    maxAttachmentBytes: 64,
    bridge: {
      stomach: { ingest: async (item) => stomachItems.push(item) },
      handleMessage: async (msg, ctx) => ({ text: `got ${ctx.stagedAttachments.length} files` }),
    },
    onActivity: (evt) => activities.push(evt),
    onAudit: (evt) => audits.push(evt),
  });

  const tg = createTelegramAdapter({
    botToken: 'test-token-stage',
    ownerAllowlist: ['10001'],
    autoPoll: false,
    maxAttachmentBytes: 64,
    fetch: mockFetch,
  });
  gateway.registerAdapter(tg);

  // Also register a fake adapter returning traversal filename and oversized file.
  gateway.registerAdapter(makeFakeAdapter({
    id: 'im_qq_onebot',
    channel: 'qq_onebot_v11',
    downloadImpl: async (att) => {
      if (att.id === 'att_trav') {
        return { data: Buffer.from('x'), name: '../escape.txt' };
      }
      return { data: Buffer.alloc(200), name: 'too_big.bin' };
    },
  }));

  await gateway.startAll();

  await tg.processUpdate({
    update_id: 50,
    message: {
      message_id: 101,
      from: { id: 10001 },
      chat: { id: 10001 },
      date: 1700000100,
      caption: '帮我收进小肚子',
      document: { file_id: 'f_1', file_name: '海洋笔记.txt', file_size: sampleBytes.length, mime_type: 'text/plain' },
    },
  });

  assert.equal(stomachItems.length, 1);
  assert.equal(stomachItems[0].name, '海洋笔记.txt');
  assert.equal(stomachItems[0].sizeBytes, sampleBytes.length);
  assert.match(stomachItems[0].digest, /^sha256:[0-9a-f]{64}$/);
  assert.equal(fs.readFileSync(stomachItems[0].path, 'utf8'), 'hello-aqua-photo-bytes');
  assert.ok(path.resolve(stomachItems[0].path).startsWith(path.resolve(inboxDir)));
  assert.equal(activities.length, 1);
  assert.equal(activities[0].type, 'im_message');
  assert.equal(activities[0].attachmentCount, 1);

  await gateway.routeInbound('im_qq_onebot', {
    channel: 'qq_onebot_v11',
    messageId: 'q_bad_1',
    conversationId: '10001',
    senderId: '10001',
    text: 'bad files',
    receivedAtMs: 1700000200000,
    attachments: [
      { id: 'att_trav', kind: 'file', name: 'safe_looking.txt', sizeBytes: 1 },
      { id: 'att_big', kind: 'file', name: 'too_big.bin', sizeBytes: 10 },
    ],
  });

  assert.equal(stomachItems.length, 1);
  assert.equal(gateway.getStats().attachmentsStaged, 1);
  assert.equal(gateway.getStats().attachmentsRejected, 2);
  assert.ok(audits.some((a) => a.type === 'attachment_rejected'));

  await gateway.stopAll();
});

test('ApprovalCard confirms once via Telegram inline button & QQ reply code; rejects replay, expiry, stranger', async () => {
  let clockMs = 1_700_000_000_000;
  const executed = [];
  const tgCalls = [];
  const qqSent = [];

  const gateway = createImGateway({
    ownerAllowlist: { telegram: ['10001'], qq_onebot_v11: ['20002'] },
    approvalTtlMs: 30_000,
    now: () => clockMs,
    bridge: {
      executeAction: async (evt) => {
        executed.push(evt);
        return { moved: 2 };
      },
      handleMessage: async (msg) => {
        if (msg.text === '整理桌面') {
          return {
            actionRequest: {
              actionType: 'stomach_organize',
              summary: '移动 2 个文件到归档目录',
              riskLevel: 'confirm',
              allowedDecisions: ['approve', 'deny', 'spit_undo'],
              batchId: 'batch_9',
              actionPayload: { batchId: 'batch_9' },
            },
          };
        }
        return { text: 'ok' };
      },
    },
  });

  const tg = createTelegramAdapter({
    botToken: 'tg-secret-value',
    ownerAllowlist: ['10001'],
    autoPoll: false,
    fetch: async (url, init) => {
      const body = init?.body ? JSON.parse(init.body) : {};
      tgCalls.push({ url: String(url), body });
      if (String(url).includes('/sendMessage')) return makeJsonResponse({ ok: true, result: { message_id: 201 } });
      if (String(url).includes('/answerCallbackQuery')) return makeJsonResponse({ ok: true, result: true });
      throw new Error(`Unexpected URL: ${url}`);
    },
  });

  const qq = createQqOneBotAdapter({
    ownerAllowlist: ['20002'],
    httpUrl: 'http://127.0.0.1:3000',
    autoConnect: false,
    fetch: async (url, init) => {
      const body = init?.body ? JSON.parse(init.body) : {};
      qqSent.push({ url: String(url), body });
      return makeJsonResponse({ status: 'ok', retcode: 0, data: { message_id: 301 } });
    },
  });

  gateway.registerAdapter(tg);
  gateway.registerAdapter(qq);
  await gateway.startAll();

  // Trigger high-risk action on Telegram -> emits inline keyboard ApprovalCard.
  await tg.processUpdate({
    update_id: 1,
    message: { message_id: 11, from: { id: 10001 }, chat: { id: 10001 }, date: 1700000000, text: '整理桌面' },
  });
  const cardSend = tgCalls.find((c) => c.body.reply_markup?.inline_keyboard);
  assert.ok(cardSend);
  const buttons = cardSend.body.reply_markup.inline_keyboard[0];
  assert.equal(buttons.length, 3);
  for (const btn of buttons) {
    assert.ok(Buffer.byteLength(btn.callback_data, 'utf8') <= 64);
  }
  const approveData = buttons[0].callback_data;

  // Stranger confirmation rejected without consuming the card.
  const strangerCb = await tg.processUpdate({
    update_id: 2,
    callback_query: { id: 'cq_bad', from: { id: 99999 }, message: { chat: { id: 99999 } }, data: approveData },
  });
  assert.equal(strangerCb.dropped, true);
  assert.equal(executed.length, 0);

  // Router-level stranger confirmation also leaves card pending.
  const routerStranger = await gateway.confirmApproval({
    channel: 'telegram',
    cardId: approveData.split('|')[2],
    nonce: approveData.split('|')[3],
    decision: 'approve',
    senderId: '99999',
  });
  assert.equal(routerStranger.ok, false);
  assert.equal(routerStranger.reason, 'unauthorized');

  // Owner confirms once -> executes once.
  const ownerCb = await tg.processUpdate({
    update_id: 3,
    callback_query: { id: 'cq_ok', from: { id: 10001 }, message: { chat: { id: 10001 } }, data: approveData },
  });
  assert.equal(ownerCb.outcome.ok, true);
  assert.equal(ownerCb.outcome.decision, 'approve');
  assert.equal(ownerCb.outcome.revision, 2);
  assert.equal(executed.length, 1);

  // Replay rejected.
  const replayCb = await tg.processUpdate({
    update_id: 4,
    callback_query: { id: 'cq_replay', from: { id: 10001 }, message: { chat: { id: 10001 } }, data: approveData },
  });
  assert.equal(replayCb.outcome.ok, false);
  assert.equal(replayCb.outcome.reason, 'replayed');
  assert.equal(executed.length, 1);

  // Expiry check.
  const expIssued = gateway.issueApprovalCard({
    channel: 'telegram',
    conversationId: '10001',
    actionType: 'stomach_organize',
    summary: '过期测试',
    ttlMs: 5_000,
  });
  clockMs += 6_000;
  const expiredRes = await gateway.confirmApproval({
    channel: 'telegram',
    cardId: expIssued.card.cardId,
    nonce: expIssued.nonce,
    decision: 'approve',
    senderId: '10001',
  });
  assert.equal(expiredRes.ok, false);
  assert.equal(expiredRes.reason, 'expired');

  // QQ reply-text confirmation code flow (`确认 <code4>`).
  const qqIssued = gateway.issueApprovalCard({
    channel: 'qq_onebot_v11',
    conversationId: '20002',
    actionType: 'stomach_organize',
    summary: '整理 3 个笔记',
    allowedDecisions: ['approve', 'deny', 'spit_undo'],
  });
  const sendCardRes = await gateway.sendApprovalCard('qq_onebot_v11', '20002', qqIssued.card, { code4: qqIssued.code4 });
  assert.equal(sendCardRes.ok, true);
  assert.ok(qqSent[0].body.message.includes(`确认 ${qqIssued.code4}`));

  // Mismatched code4 with matching cardId and nonce: null must be rejected without consuming the card.
  const wrongCode = qqIssued.code4 === '0000' ? '9999' : '0000';
  const badCodeRes = await gateway.confirmApproval({
    channel: 'qq_onebot_v11',
    cardId: qqIssued.card.cardId,
    code4: wrongCode,
    nonce: null,
    decision: 'approve',
    senderId: '20002',
  });
  assert.equal(badCodeRes.ok, false);
  assert.equal(badCodeRes.reason, 'invalid_nonce');
  assert.equal(executed.length, 1);

  const qqConfirm = await qq.processEvent({
    post_type: 'message',
    message_type: 'private',
    message_id: 500,
    user_id: 20002,
    raw_message: `确认 ${qqIssued.code4}`,
  });
  assert.equal(qqConfirm.type, 'confirmation');
  assert.equal(qqConfirm.outcome.ok, true);
  assert.equal(executed.length, 2);

  // Replay QQ code rejected.
  const qqReplay = await qq.processEvent({
    post_type: 'message',
    message_type: 'private',
    message_id: 501,
    user_id: 20002,
    raw_message: `确认 ${qqIssued.code4}`,
  });
  assert.equal(qqReplay.outcome.ok, false);
  assert.equal(qqReplay.outcome.reason, 'not_found');

  await gateway.stopAll();
});

test('QQ rate limiter throttles bursts cleanly and CQ segments parse properly', async () => {
  let clockMs = 1_000_000;
  const limiter = new TokenBucketLimiter({ capacity: 2, refillPerSec: 1, now: () => clockMs });
  assert.equal(limiter.tryConsume('u1').allowed, true);
  assert.equal(limiter.tryConsume('u1').allowed, true);
  const blocked = limiter.tryConsume('u1');
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterMs > 0);
  clockMs += 1_000;
  assert.equal(limiter.tryConsume('u1').allowed, true);

  const cq = parseCqSegments('看这个[CQ:image,file=a.png,url=https://example.com/a.png?k=1&amp;v=2][CQ:file,file=note.pdf,file_size=42]', '77');
  assert.equal(cq.text, '看这个');
  assert.equal(cq.attachments.length, 2);
  assert.equal(cq.attachments[0].kind, 'image');
  assert.equal(cq.refs[0].url, 'https://example.com/a.png?k=1&v=2');
  assert.equal(cq.attachments[1].name, 'note.pdf');
  assert.equal(cq.attachments[1].sizeBytes, 42);

  assert.deepEqual(parseReplyConfirmation('取消 4829'), { decision: 'deny', code4: '4829' });
  assert.deepEqual(parseReplyConfirmation('吐出 ab12'), { decision: 'spit_undo', code4: 'ab12' });

  const qq = createQqOneBotAdapter({
    ownerAllowlist: ['20002'],
    httpUrl: 'http://127.0.0.1:3000',
    autoConnect: false,
    rateLimit: { capacity: 2, refillPerSec: 1 },
    outboundRateLimit: { capacity: 1, refillPerSec: 1 },
    now: () => clockMs,
    fetch: async () => makeJsonResponse({ status: 'ok', retcode: 0, data: { message_id: 1 } }),
  });

  // Group messages dropped by default.
  const grp = await qq.processEvent({ post_type: 'message', message_type: 'group', group_id: 99, user_id: 20002, raw_message: 'hi' });
  assert.equal(grp.dropped, true);
  assert.equal(grp.reason, 'group_disabled');

  assert.equal((await qq.processEvent({ post_type: 'message', message_type: 'private', message_id: 1, user_id: 20002, raw_message: 'm1' })).handled, true);
  assert.equal((await qq.processEvent({ post_type: 'message', message_type: 'private', message_id: 2, user_id: 20002, raw_message: 'm2' })).handled, true);
  const throttled = await qq.processEvent({ post_type: 'message', message_type: 'private', message_id: 3, user_id: 20002, raw_message: 'm3' });
  assert.equal(throttled.dropped, true);
  assert.equal(throttled.reason, 'rate_limited');

  assert.equal((await qq.send({ channel: 'qq_onebot_v11', conversationId: '20002', text: 'out1' })).ok, true);
  const outThrottled = await qq.send({ channel: 'qq_onebot_v11', conversationId: '20002', text: 'out2' });
  assert.equal(outThrottled.ok, false);
  assert.equal(outThrottled.error, 'rate_limited');
});

test('WeCom caches/refreshes access token, retries on 42001, verifies signatures, and parses XML/JSON', async () => {
  let clockMs = 1_700_000_000_000;
  let tokenIssueCount = 0;
  let sendAttempts = 0;
  const received = [];

  const wc = createWeComAdapter({
    corpId: 'corp_demo',
    corpSecret: 'secret_demo_value',
    agentId: 1000002,
    callbackToken: 'cb_token_demo',
    ownerAllowlist: ['owner_wc'],
    tokenRefreshSkewSec: 300,
    now: () => clockMs,
    fetch: async (url, init) => {
      const s = String(url);
      if (s.includes('/cgi-bin/gettoken')) {
        tokenIssueCount += 1;
        return makeJsonResponse({ errcode: 0, errmsg: 'ok', access_token: `tok_${tokenIssueCount}`, expires_in: 7200 });
      }
      if (s.includes('/cgi-bin/message/send')) {
        sendAttempts += 1;
        if (sendAttempts === 2) {
          return makeJsonResponse({ errcode: 42001, errmsg: 'access_token expired' });
        }
        return makeJsonResponse({ errcode: 0, errmsg: 'ok', msgid: `wc_msg_${sendAttempts}`, body: JSON.parse(init.body) });
      }
      throw new Error(`Unexpected WeCom URL: ${s}`);
    },
  });
  wc.start({ onMessage: (m) => received.push(m) });

  // Concurrent token fetches deduplicate into 1 HTTP call.
  const [t1, t2] = await Promise.all([wc.getAccessToken(), wc.getAccessToken()]);
  assert.equal(t1, 'tok_1');
  assert.equal(t2, 'tok_1');
  assert.equal(tokenIssueCount, 1);

  // Send succeeds using cached token.
  const s1 = await wc.send({ channel: 'wecom', conversationId: 'owner_wc', text: 'hello' });
  assert.equal(s1.ok, true);
  assert.equal(tokenIssueCount, 1);

  // 42001 triggers automatic refresh and retry.
  const s2 = await wc.send({ channel: 'wecom', conversationId: 'owner_wc', text: 'retry test' });
  assert.equal(s2.ok, true);
  assert.equal(tokenIssueCount, 2);

  // Advance clock near expiry skew -> refreshes proactively.
  clockMs += 7000 * 1000;
  const t3 = await wc.getAccessToken();
  assert.equal(t3, 'tok_3');
  assert.equal(tokenIssueCount, 3);

  // Signature verification (official SHA-1 and HMAC-SHA256).
  const ts = '1700000000';
  const nonce = 'nonce42';
  const sigParts = ['cb_token_demo', ts, nonce].sort().join('');
  const validSig = crypto.createHash('sha1').update(sigParts).digest('hex');
  assert.equal(verifyWeComSignature({ token: 'cb_token_demo', timestamp: ts, nonce, signature: validSig }), true);
  assert.equal(verifyWeComSignature({ token: 'cb_token_demo', timestamp: ts, nonce, signature: 'bad' }), false);

  const hmacSig = crypto.createHmac('sha256', 'hmac_key').update('payload-1').digest('hex');
  assert.equal(verifyHmacSignature({ secret: 'hmac_key', payload: 'payload-1', signature: `sha256=${hmacSig}` }), true);

  // XML callback parsing + XXE rejection.
  const xml = `<xml><FromUserName><![CDATA[owner_wc]]></FromUserName><CreateTime>1700000005</CreateTime><MsgType><![CDATA[text]]></MsgType><Content><![CDATA[在吗]]></Content><MsgId>8801</MsgId></xml>`;
  assert.equal(parseWeComXml(xml).Content, '在吗');
  assert.throws(() => parseWeComXml('<!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><xml/>'), /DOCTYPE|ENTITY/i);

  // Bad signature dropped.
  const badSigRes = await wc.processCallback(xml, { signature: 'wrong', timestamp: ts, nonce });
  assert.equal(badSigRes.dropped, true);
  assert.equal(badSigRes.reason, 'invalid_signature');

  // Valid signature delivers inbound message.
  const goodRes = await wc.processCallback(xml, { signature: validSig, timestamp: ts, nonce });
  assert.equal(goodRes.handled, true);
  assert.equal(received.length, 1);
  assert.equal(received[0].text, '在吗');
});

test('Telegram redacts botToken from error messages', async () => {
  const secretToken = '123456:TEST_SYNTHETIC_BOT_TOKEN';
  const tg = createTelegramAdapter({
    botToken: secretToken,
    ownerAllowlist: ['10001'],
    autoPoll: false,
    fetch: async () => {
      throw new Error(`network fail at https://api.telegram.org/bot${secretToken}/sendMessage`);
    },
  });
  const res = await tg.send({ channel: 'telegram', conversationId: '10001', text: 'hi' });
  assert.equal(res.ok, false);
  assert.equal(res.error.includes(secretToken), false);
  assert.match(res.error, /\[REDACTED_TOKEN\]/);
});

test('hygiene: plugins/im-gateway contains no hardcoded machine paths or real-looking tokens', () => {
  const dir = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
  const files = ['index.mjs', 'router.mjs', 'adapters/telegram.mjs', 'adapters/qq-onebot.mjs', 'adapters/wecom.mjs'];
  for (const rel of files) {
    const content = fs.readFileSync(path.join(dir, rel), 'utf8');
    assert.equal(/[A-Za-z]:\\/.test(content), false, `${rel} must not contain Windows absolute paths`);
    assert.equal(/\b\d{8,10}:[A-Za-z0-9_-]{35}\b/.test(content), false, `${rel} must not contain live Telegram bot tokens`);
    assert.equal(content.includes('packages/companion'), false, `${rel} must not import concrete packages/companion code`);
  }
});
