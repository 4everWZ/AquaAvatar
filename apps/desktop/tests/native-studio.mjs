import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { makeStudioWindows } from '../src/studio.mjs';
import { wireDesktopPerception } from '../src/desktop-perception.mjs';

export async function verifyStudioObservation() {
  let responseChoice = 0;
  let granted = false;
  let revokeWhileReviewing = false;
  let redirects = false;
  let reviewCalls = 0;
  let sampleCalls = 0;
  const posts = [];
  const server = createServer(async (request, response) => {
    if (request.url === '/workshop/' && request.method === 'GET') {
      response.writeHead(200, {
        'Content-Type': 'text/html',
        'Set-Cookie': 'demo_owner=synthetic; Path=/workshop/; HttpOnly; SameSite=Lax',
      }).end('<!doctype html><title>Studio validation fixture</title>');
      return;
    }
    if (request.url === '/workshop/api/v1/agent/observations/desktop' && request.method === 'POST') {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      posts.push({ cookie: request.headers.cookie, payload: JSON.parse(Buffer.concat(chunks).toString('utf8')) });
      if (redirects) response.writeHead(307, { Location: '/workshop/redirect-target' }).end();
      else response.writeHead(200, { 'Content-Type': 'application/json' }).end('{"ok":true}');
      return;
    }
    if (request.url === '/workshop/redirect-target') posts.push({ redirected: true });
    response.writeHead(404).end();
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const value = `http://127.0.0.1:${server.address().port}/workshop/`;
  const studio = makeStudioWindows({ show: false, review: async (_win, options) => {
    reviewCalls++;
    assert(options.message.includes('活跃'));
    assert(options.detail.includes(value));
    if (revokeWhileReviewing) granted = false;
    return { response: responseChoice };
  } });
  const perception = wireDesktopPerception({ readIdleState: () => { sampleCalls++; return 'active'; } });
  try {
    await studio.open(1, value);
    const args = { value, sample: (stillOpen) => perception.sample(1, () => stillOpen() && granted), allowed: () => granted };
    assert.equal((await studio.share(1, args)).ok, false);
    assert.equal(reviewCalls, 0);
    assert.equal(sampleCalls, 0);
    granted = true;
    assert.deepEqual(await studio.share(1, args), { ok: true, cancelled: true });
    responseChoice = 1;
    revokeWhileReviewing = true;
    assert.equal((await studio.share(1, args)).ok, false);
    assert.deepEqual(posts, []);

    revokeWhileReviewing = false;
    granted = true;
    assert.deepEqual(await studio.share(1, args), { ok: true });
    assert.equal(posts.length, 1);
    assert.equal(posts[0].cookie, 'demo_owner=synthetic');
    assert.deepEqual(Object.keys(posts[0].payload).sort(), ['event_id', 'state']);
    assert.match(posts[0].payload.event_id, /^[0-9a-f-]{36}$/);
    assert.equal(posts[0].payload.state, 'active');

    redirects = true;
    assert.equal((await studio.share(1, args)).ok, false);
    assert.equal(posts.length, 2);
    assert(posts.every(({ redirected }) => !redirected));
  } finally {
    studio.dispose();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}
