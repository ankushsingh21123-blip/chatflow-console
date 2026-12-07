// Mongo connection, cached across serverless invocations.
const { MongoClient } = require('mongodb');

let cached = null;

async function getDb() {
  if (cached) return cached;
  const uri = buildUri();
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 8000 });
  await client.connect();
  const db = client.db(process.env.MONGODB_DB || 'chatflow');
  await ensureIndexes(db);
  cached = db;
  return db;
}

// Either a full MONGODB_URI, or MONGODB_USER + MONGODB_PASSWORD + MONGODB_HOST (Atlas SRV host).
function buildUri() {
  if (process.env.MONGODB_URI) return process.env.MONGODB_URI;
  const { MONGODB_USER: u, MONGODB_PASSWORD: p, MONGODB_HOST: h } = process.env;
  if (!u || !p || !h) throw new Error('Set MONGODB_URI, or MONGODB_USER, MONGODB_PASSWORD and MONGODB_HOST');
  return `mongodb+srv://${encodeURIComponent(u)}:${encodeURIComponent(p)}@${h}/?retryWrites=true&w=majority`;
}

async function ensureIndexes(db) {
  await db.collection('contacts').createIndex({ phone: 1 }, { unique: true });
  await db.collection('messages').createIndex({ phone: 1, at: 1 });
  await db.collection('rules').createIndex({ keyword: 1 }, { unique: true });
}

module.exports = { getDb, ensureIndexes, buildUri };
