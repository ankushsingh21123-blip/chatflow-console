const { createApp } = require('./app');
const { getDb } = require('./db');

const port = process.env.PORT || 3000;
createApp(getDb).listen(port, () => console.log(`chatflow console on :${port}`));
