import assert from 'node:assert/strict';
import { test } from 'node:test';

const base = process.env.HELPDESK_API_URL ?? 'http://127.0.0.1:5081';

async function request(path, { cookie, method = 'GET', data, requestHeader = true } = {}) {
  const headers = new Headers();
  if (cookie) headers.set('Cookie', cookie);
  if (data) headers.set('Content-Type', 'application/json');
  if (method !== 'GET' && requestHeader) headers.set('X-Deskline-Request', '1');
  return fetch(base + '/api' + path, {
    method, headers, body: data ? JSON.stringify(data) : undefined, redirect: 'manual',
  });
}

async function login(username) {
  const response = await request('/login', {
    method: 'POST', data: { username, password: 'deskline-demo' },
  });
  assert.equal(response.status, 200);
  return { cookie: response.headers.get('set-cookie').split(';')[0], viewer: await response.json() };
}

test('ticket lifecycle enforces requester ownership, agent permissions and update versioning', async () => {
  assert.equal((await request('/tickets')).status, 401);
  assert.equal((await request('/login', {
    method: 'POST', data: { username: 'alex', password: 'wrong-password' },
  })).status, 401);
  const alex = await login('alex');
  const jordan = await login('jordan');
  const sam = await login('sam');

  const data = { subject: 'Test VPN incident', description: 'VPN reconnects every five minutes.', category: 'Network' };
  assert.equal((await request('/tickets', { cookie: alex.cookie, method: 'POST', data, requestHeader: false })).status, 400);
  const created = await request('/tickets', { cookie: alex.cookie, method: 'POST', data });
  assert.equal(created.status, 201);
  const { id } = await created.json();
  const path = '/tickets/' + id;

  for (const [session, shouldSee] of [[alex, true], [jordan, false], [sam, true]]) {
    const response = await request('/tickets', { cookie: session.cookie });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).some(ticket => ticket.id === id), shouldSee);
  }
  assert.equal((await request(path, { cookie: jordan.cookie })).status, 404);
  assert.equal((await request('/agents', { cookie: jordan.cookie })).status, 403);
  assert.equal((await request(path + '/replies', { cookie: jordan.cookie, method: 'POST', data: { body: 'Hello' } })).status, 404);

  const initial = await (await request(path, { cookie: sam.cookie })).json();
  const changes = { status: 'In progress', priority: 'High', assigneeId: sam.viewer.id, version: initial.ticket.version };
  const update = (cookie, data) => request(path, { cookie, method: 'PUT', data });
  assert.equal((await update(alex.cookie, changes)).status, 403);
  assert.equal((await update(sam.cookie, { ...changes, assigneeId: jordan.viewer.id })).status, 400);

  const attempts = await Promise.all([
    update(sam.cookie, changes),
    update(sam.cookie, { ...changes, priority: 'Urgent' }),
  ]);
  assert.deepEqual(attempts.map(response => response.status).sort(), [204, 409]);
  const winner = attempts[0].status === 204 ? changes : { ...changes, priority: 'Urgent' };

  assert.equal((await request(path + '/replies', {
    cookie: sam.cookie, method: 'POST', data: { body: 'Please try the new VPN profile.' },
  })).status, 204);
  assert.equal((await request(path + '/replies', {
    cookie: alex.cookie, method: 'POST', data: { body: 'That fixed the problem.' },
  })).status, 204);
  assert.equal((await update(sam.cookie, { ...winner, status: 'Resolved', version: 2 })).status, 204);

  const final = await (await request(path, { cookie: alex.cookie })).json();
  assert.equal(final.ticket.status, 'Resolved');
  assert.equal(final.ticket.priority, winner.priority);
  assert.equal(final.ticket.assignee, 'Sam Patel');
  assert.equal(final.ticket.version, 3);
  assert.deepEqual(final.activity.map(entry => entry.kind), ['created', 'updated', 'reply', 'reply', 'updated']);
  assert.match(final.activity[1].body, /Assigned to Sam Patel/);
  assert.equal(final.activity[3].actor, 'Alex Morgan');
  assert.equal((await request('/logout', { cookie: alex.cookie, method: 'POST' })).status, 204);
});
