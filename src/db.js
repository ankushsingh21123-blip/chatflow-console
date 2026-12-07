// Mongo connection, cached across serverless invocations.
const { MongoClient } = require('mongodb');

let cached = null;

async function getDb() {
  if (cached) return cached;
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error('MONGODB_URI is not set');
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 8000 });
  await client.connect();
  const db = client.db(process.env.MONGODB_DB || 'chatflow');
  await ensureIndexes(db);
  cached = db;
  return db;
}

async function ensureIndexes(db) {
  await db.collection('contacts').createIndex({ phone: 1 }, { unique: true });
  await db.collection('messages').createIndex({ phone: 1, at: 1 });
  await db.collection('rules').createIndex({ keyword: 1 }, { unique: true });
}

module.exports = { getDb, ensureIndexes };
