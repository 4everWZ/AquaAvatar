import assert from 'node:assert/strict';
import test from 'node:test';
import { PluginHub, PluginRegistry } from '../../packages/engine/plugin_hub.mjs';
import { createImGateway } from './index.mjs';

function makeFakeAdapter({ id, channel }) {
  return {
    id,
    domain: 'im_channel',
    apiVersion: 1,
    channel,
    start() {},
    async send(msg) { return { ok: true, externalId: msg.conversationId }; },
    stop() {},
  };
}

test('injected Hub controls real gateway selection, revokes old grants and returns new execution receipts', async () => {
  const hub = new PluginHub();
  hub.registerRegistry('im_channel', new PluginRegistry('im_channel'));
  const executions = [];
  const gateway = createImGateway({
    pluginHub: hub,
    ownerAllowlist: ['owner_1'],
    bridge: { executeAction: async ({ card }) => {
      executions.push(card.cardId);
      return { applied: true, receipt: card.cardId };
    } },
  });
  gateway.registerAdapter(makeFakeAdapter({ id: 'im_telegram', channel: 'telegram' }));
  gateway.registerAdapter(makeFakeAdapter({ id: 'im_wecom', channel: 'wecom' }));
  assert.equal(hub.listAllMeta('im_channel').length, 2);
  const issue = () => gateway.issueApprovalCard({
    channel: 'telegram', conversationId: 'owner_1', actionType: 'stomach_organize', summary: 'test',
  });
  const confirm = issued => gateway.confirmApproval({
    channel: 'telegram', senderId: 'owner_1', conversationId: 'owner_1',
    cardId: issued.card.cardId, nonce: issued.nonce, decision: 'approve',
  });
  const beforeDisable = issue();
  const beforeConfig = issue();
  hub.setEnabled('im_channel', 'im_telegram', false);
  const disabled = await gateway.send({ channel: 'telegram', conversationId: 'owner_1', text: 'blocked' });
  assert.equal(disabled.ok, false);
  assert.throws(issue, /No enabled adapter/);
  const sibling = await gateway.send({ channel: 'wecom', conversationId: 'owner_1', text: 'works' });
  assert.equal(sibling.ok, true);
  hub.setEnabled('im_channel', 'im_telegram', true);
  assert.equal((await confirm(beforeDisable)).reason, 'grant_revoked');
  assert.equal((await confirm(beforeConfig)).reason, 'grant_revoked');
  const configured = issue();
  hub.setConfig('im_channel', 'im_telegram', { changed: true });
  assert.equal((await confirm(configured)).reason, 'grant_revoked');
  const replaced = issue();
  gateway.registerAdapter(makeFakeAdapter({ id: 'im_telegram', channel: 'telegram' }), { replace: true });
  assert.equal((await confirm(replaced)).reason, 'grant_revoked');
  assert.deepEqual(executions, []);
  const fresh = issue();
  const result = await confirm(fresh);
  assert.equal(result.ok, true);
  assert.deepEqual(result.result, { applied: true, receipt: fresh.card.cardId });
  assert.deepEqual(executions, [fresh.card.cardId]);
  assert.equal((await confirm(fresh)).reason, 'replayed');
});
