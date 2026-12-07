# ChatFlow Console

Chat automation console built for a full-stack internship application (React, Node.js, MongoDB).

- Contacts with tags and a unique-phone index
- Keyword auto-reply rules (longest keyword wins, `{{name}}` templating, hit counters)
- Inbound message simulation that stores the thread and the auto-reply
- Campaign simulation: fans a personalised template out to every contact with a tag (nothing is sent to real phones)
- Stats: contacts, inbound, auto-replies, reply rate

Stack: Express API (`src/app.js`), MongoDB via the official driver, React 18 front end in `public/`.
13 API tests run against a real `mongod` (`npm test`). Set `MONGODB_URI` (and optionally `MONGODB_DB`) to run it.

Built with AI assistance. Data is synthetic.
