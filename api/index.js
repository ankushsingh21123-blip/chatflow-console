const { createApp } = require('../src/app');
const { getDb } = require('../src/db');

module.exports = createApp(getDb);
