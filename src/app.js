const express = require('express');
const path = require('path');
const { ObjectId } = require('mongodb');

const PHONE_RE = /^\+?[0-9]{8,15}$/;

function cleanPhone(raw) {
  const p = String(raw || '').replace(/[\s()-]/g, '');
  return PHONE_RE.test(p) ? p : null;
}

function render(template, contact) {
  return template.replace(/\{\{\s*name\s*\}\}/gi, contact.name || 'there');
}

// getDb: async () => Db. Injected so tests can use an in-memory mongod.
function createApp(getDb) {
  const app = express();
  app.use(express.json({ limit: '50kb' }));
  app.use(express.static(path.join(__dirname, '..', 'public')));

  const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

  app.get('/api/health', wrap(async (req, res) => {
    const db = await getDb();
    await db.command({ ping: 1 });
    res.json({ status: 'ok', db: 'up' });
  }));

  // ---- contacts ----
  app.post('/api/contacts', wrap(async (req, res) => {
    const db = await getDb();
    const name = String(req.body.name || '').trim();
    const phone = cleanPhone(req.body.phone);
    if (!name) return res.status(400).json({ error: 'name is required' });
    if (!phone) return res.status(400).json({ error: 'phone must be 8-15 digits, optional leading +' });
    const tags = (Array.isArray(req.body.tags) ? req.body.tags : [])
      .map((t) => String(t).trim().toLowerCase()).filter(Boolean);
    const doc = { name, phone, tags: [...new Set(tags)], createdAt: new Date() };
    try {
      const r = await db.collection('contacts').insertOne(doc);
      res.status(201).json({ ...doc, _id: r.insertedId });
    } catch (e) {
      if (e.code === 11000) return res.status(409).json({ error: 'a contact with this phone already exists' });
      throw e;
    }
  }));

  app.get('/api/contacts', wrap(async (req, res) => {
    const db = await getDb();
    const q = req.query.tag ? { tags: String(req.query.tag).toLowerCase() } : {};
    res.json(await db.collection('contacts').find(q).sort({ createdAt: -1 }).limit(200).toArray());
  }));

  app.delete('/api/contacts/:id', wrap(async (req, res) => {
    const db = await getDb();
    if (!ObjectId.isValid(req.params.id)) return res.status(400).json({ error: 'bad id' });
    const r = await db.collection('contacts').deleteOne({ _id: new ObjectId(req.params.id) });
    if (!r.deletedCount) return res.status(404).json({ error: 'not found' });
    res.json({ deleted: true });
  }));

  // ---- auto-reply rules ----
  app.post('/api/rules', wrap(async (req, res) => {
    const db = await getDb();
    const keyword = String(req.body.keyword || '').trim().toLowerCase();
    const reply = String(req.body.reply || '').trim();
    if (!keyword || !reply) return res.status(400).json({ error: 'keyword and reply are required' });
    try {
      const doc = { keyword, reply, hits: 0, createdAt: new Date() };
      const r = await db.collection('rules').insertOne(doc);
      res.status(201).json({ ...doc, _id: r.insertedId });
    } catch (e) {
      if (e.code === 11000) return res.status(409).json({ error: 'a rule for this keyword already exists' });
      throw e;
    }
  }));

  app.get('/api/rules', wrap(async (req, res) => {
    const db = await getDb();
    res.json(await db.collection('rules').find({}).sort({ createdAt: 1 }).toArray());
  }));

  app.delete('/api/rules/:id', wrap(async (req, res) => {
    const db = await getDb();
    if (!ObjectId.isValid(req.params.id)) return res.status(400).json({ error: 'bad id' });
    const r = await db.collection('rules').deleteOne({ _id: new ObjectId(req.params.id) });
    if (!r.deletedCount) return res.status(404).json({ error: 'not found' });
    res.json({ deleted: true });
  }));

  // ---- inbound message simulation: store, match a rule, store the auto-reply ----
  app.post('/api/messages/inbound', wrap(async (req, res) => {
    const db = await getDb();
    const phone = cleanPhone(req.body.phone);
    const text = String(req.body.text || '').trim();
    if (!phone || !text) return res.status(400).json({ error: 'valid phone and text are required' });

    await db.collection('contacts').updateOne(
      { phone },
      { $setOnInsert: { name: String(req.body.name || 'Unknown').trim() || 'Unknown', phone, tags: ['inbound'], createdAt: new Date() } },
      { upsert: true }
    );
    const contact = await db.collection('contacts').findOne({ phone });
    const now = new Date();
    await db.collection('messages').insertOne({ phone, direction: 'in', text, at: now });

    const lower = text.toLowerCase();
    const rules = await db.collection('rules').find({}).toArray();
    // longest keyword wins so "refund policy" beats "refund"
    const rule = rules.filter((r) => lower.includes(r.keyword)).sort((a, b) => b.keyword.length - a.keyword.length)[0];
    let reply = null;
    if (rule) {
      reply = render(rule.reply, contact);
      await db.collection('messages').insertOne({ phone, direction: 'out', text: reply, auto: true, ruleId: rule._id, at: new Date(now.getTime() + 1) });
      await db.collection('rules').updateOne({ _id: rule._id }, { $inc: { hits: 1 } });
    }
    res.status(201).json({ matched: Boolean(rule), keyword: rule ? rule.keyword : null, reply });
  }));

  app.get('/api/conversations/:phone', wrap(async (req, res) => {
    const db = await getDb();
    const phone = cleanPhone(req.params.phone);
    if (!phone) return res.status(400).json({ error: 'bad phone' });
    res.json(await db.collection('messages').find({ phone }).sort({ at: 1 }).limit(500).toArray());
  }));

  // ---- campaigns: simulated fan-out to every contact with a tag (nothing is actually sent) ----
  app.post('/api/campaigns', wrap(async (req, res) => {
    const db = await getDb();
    const name = String(req.body.name || '').trim();
    const template = String(req.body.template || '').trim();
    const tag = String(req.body.tag || '').trim().toLowerCase();
    if (!name || !template || !tag) return res.status(400).json({ error: 'name, template and tag are required' });
    const contacts = await db.collection('contacts').find({ tags: tag }).toArray();
    if (!contacts.length) return res.status(422).json({ error: 'no contacts carry this tag' });
    const at = new Date();
    const camp = { name, template, tag, recipients: contacts.length, status: 'simulated', createdAt: at };
    const r = await db.collection('campaigns').insertOne(camp);
    await db.collection('messages').insertMany(contacts.map((c) => ({
      phone: c.phone, direction: 'out', text: render(template, c), campaignId: r.insertedId, at,
    })));
    res.status(201).json({ ...camp, _id: r.insertedId });
  }));

  app.get('/api/campaigns', wrap(async (req, res) => {
    const db = await getDb();
    res.json(await db.collection('campaigns').find({}).sort({ createdAt: -1 }).limit(100).toArray());
  }));

  app.get('/api/stats', wrap(async (req, res) => {
    const db = await getDb();
    const [contacts, inbound, auto, campaigns, rules] = await Promise.all([
      db.collection('contacts').countDocuments(),
      db.collection('messages').countDocuments({ direction: 'in' }),
      db.collection('messages').countDocuments({ auto: true }),
      db.collection('campaigns').countDocuments(),
      db.collection('rules').countDocuments(),
    ]);
    res.json({ contacts, inbound, autoReplies: auto, campaigns, rules, autoReplyRate: inbound ? Math.round((auto / inbound) * 100) : 0 });
  }));

  app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
    console.error(err);
    res.status(500).json({ error: 'internal error' });
  });
  return app;
}

module.exports = { createApp, cleanPhone, render };
