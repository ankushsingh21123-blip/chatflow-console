const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const { MongoMemoryServer } = require('mongodb-memory-server');
const { MongoClient } = require('mongodb');
const { createApp, cleanPhone, render } = require('../src/app');
const { ensureIndexes } = require('../src/db');

let mongod, client, db, api;

before(async () => {
  mongod = await MongoMemoryServer.create();
  client = new MongoClient(mongod.getUri());
  await client.connect();
  db = client.db('chatflow_test');
  await ensureIndexes(db);
  api = request(createApp(async () => db));
});
after(async () => { await client.close(); await mongod.stop(); });
beforeEach(async () => {
  for (const c of ['contacts', 'messages', 'rules', 'campaigns']) await db.collection(c).deleteMany({});
});

test('health pings the database', async () => {
  const r = await api.get('/api/health');
  assert.equal(r.status, 200);
  assert.equal(r.body.db, 'up');
});

test('cleanPhone and render helpers', () => {
  assert.equal(cleanPhone('+91 98765-43210'), '+919876543210');
  assert.equal(cleanPhone('12ab'), null);
  assert.equal(render('Hi {{ name }}!', { name: 'Asha' }), 'Hi Asha!');
});

test('create contact normalises phone and tags', async () => {
  const r = await api.post('/api/contacts').send({ name: 'Asha', phone: '+91 98765 43210', tags: ['VIP', 'vip', ' lead '] });
  assert.equal(r.status, 201);
  assert.equal(r.body.phone, '+919876543210');
  assert.deepEqual(r.body.tags, ['vip', 'lead']);
});

test('contact validation rejects bad input', async () => {
  assert.equal((await api.post('/api/contacts').send({ phone: '+919876543210' })).status, 400);
  assert.equal((await api.post('/api/contacts').send({ name: 'A', phone: 'abc' })).status, 400);
});

test('duplicate phone returns 409 from the unique index', async () => {
  await api.post('/api/contacts').send({ name: 'A', phone: '+919876543210' });
  const r = await api.post('/api/contacts').send({ name: 'B', phone: '+919876543210' });
  assert.equal(r.status, 409);
});

test('filter contacts by tag and delete one', async () => {
  const a = await api.post('/api/contacts').send({ name: 'A', phone: '+919000000001', tags: ['lead'] });
  await api.post('/api/contacts').send({ name: 'B', phone: '+919000000002', tags: ['vip'] });
  const list = await api.get('/api/contacts?tag=lead');
  assert.equal(list.body.length, 1);
  assert.equal((await api.delete(`/api/contacts/${a.body._id}`)).status, 200);
  assert.equal((await api.delete(`/api/contacts/${a.body._id}`)).status, 404);
  assert.equal((await api.delete('/api/contacts/nope')).status, 400);
});

test('rules: create, duplicate keyword rejected, list', async () => {
  assert.equal((await api.post('/api/rules').send({ keyword: 'Price', reply: 'See pricing' })).status, 201);
  assert.equal((await api.post('/api/rules').send({ keyword: 'price', reply: 'x' })).status, 409);
  assert.equal((await api.post('/api/rules').send({ keyword: '' })).status, 400);
  assert.equal((await api.get('/api/rules')).body.length, 1);
});

test('inbound message gets an auto-reply and the rule hit counter moves', async () => {
  await api.post('/api/contacts').send({ name: 'Asha', phone: '+919876543210' });
  await api.post('/api/rules').send({ keyword: 'price', reply: 'Hi {{name}}, plans start at 499.' });
  const r = await api.post('/api/messages/inbound').send({ phone: '+919876543210', text: 'What is the PRICE?' });
  assert.equal(r.status, 201);
  assert.equal(r.body.matched, true);
  assert.equal(r.body.reply, 'Hi Asha, plans start at 499.');
  const rule = (await api.get('/api/rules')).body[0];
  assert.equal(rule.hits, 1);
  const convo = await api.get('/api/conversations/+919876543210');
  assert.deepEqual(convo.body.map((m) => m.direction), ['in', 'out']);
});

test('longest keyword wins', async () => {
  await api.post('/api/rules').send({ keyword: 'refund', reply: 'short' });
  await api.post('/api/rules').send({ keyword: 'refund policy', reply: 'long' });
  const r = await api.post('/api/messages/inbound').send({ phone: '+919000000009', text: 'tell me the refund policy' });
  assert.equal(r.body.reply, 'long');
});

test('unmatched inbound is stored without a reply and creates the contact', async () => {
  const r = await api.post('/api/messages/inbound').send({ phone: '+919000000010', text: 'hello', name: 'Ravi' });
  assert.equal(r.body.matched, false);
  assert.equal(r.body.reply, null);
  const contacts = (await api.get('/api/contacts')).body;
  assert.equal(contacts[0].name, 'Ravi');
});

test('campaign fans out personalised messages to tagged contacts only', async () => {
  await api.post('/api/contacts').send({ name: 'Asha', phone: '+919000000001', tags: ['lead'] });
  await api.post('/api/contacts').send({ name: 'Ravi', phone: '+919000000002', tags: ['lead'] });
  await api.post('/api/contacts').send({ name: 'Mina', phone: '+919000000003', tags: ['vip'] });
  const r = await api.post('/api/campaigns').send({ name: 'Launch', template: 'Hello {{name}}, we launched.', tag: 'lead' });
  assert.equal(r.status, 201);
  assert.equal(r.body.recipients, 2);
  const msgs = await db.collection('messages').find({ campaignId: { $exists: true } }).toArray();
  assert.deepEqual(msgs.map((m) => m.text).sort(), ['Hello Asha, we launched.', 'Hello Ravi, we launched.']);
  assert.equal((await api.get('/api/campaigns')).body.length, 1);
});

test('campaign with no matching contacts is rejected', async () => {
  const r = await api.post('/api/campaigns').send({ name: 'x', template: 'y', tag: 'none' });
  assert.equal(r.status, 422);
});

test('stats report the auto-reply rate', async () => {
  await api.post('/api/rules').send({ keyword: 'hi', reply: 'hello' });
  await api.post('/api/messages/inbound').send({ phone: '+919000000020', text: 'hi there' });
  await api.post('/api/messages/inbound').send({ phone: '+919000000020', text: 'zzz' });
  const s = (await api.get('/api/stats')).body;
  assert.equal(s.inbound, 2);
  assert.equal(s.autoReplies, 1);
  assert.equal(s.autoReplyRate, 50);
});

test('buildUri composes an Atlas SRV uri from parts and escapes the password', () => {
  const { buildUri } = require('../src/db');
  const keep = { ...process.env };
  delete process.env.MONGODB_URI;
  Object.assign(process.env, { MONGODB_USER: 'app', MONGODB_PASSWORD: 'p@ss/1', MONGODB_HOST: 'c.example.mongodb.net' });
  const uri = buildUri();
  assert.ok(uri.startsWith('mongodb+srv://'));
  assert.ok(uri.includes('%40') && uri.includes('%2F'), 'special characters are percent-encoded');
  assert.ok(!uri.includes('p@ss/1'), 'raw password is not left unescaped');
  delete process.env.MONGODB_USER;
  assert.throws(() => buildUri(), /MONGODB_URI/);
  Object.assign(process.env, keep);
});
