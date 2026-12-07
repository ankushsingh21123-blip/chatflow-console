const { useState, useEffect, useCallback } = React;
const html = htm.bind(React.createElement);

async function api(path, opts) {
  const r = await fetch('/api' + path, opts && { method: opts.method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(opts.body) });
  const data = await r.json();
  if (!r.ok) throw new Error(data.error || 'request failed');
  return data;
}

function App() {
  const [stats, setStats] = useState({});
  const [contacts, setContacts] = useState([]);
  const [rules, setRules] = useState([]);
  const [campaigns, setCampaigns] = useState([]);
  const [convo, setConvo] = useState([]);
  const [phone, setPhone] = useState('');
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    const [s, c, r, k] = await Promise.all([api('/stats'), api('/contacts'), api('/rules'), api('/campaigns')]);
    setStats(s); setContacts(c); setRules(r); setCampaigns(k);
    if (phone) setConvo(await api('/conversations/' + encodeURIComponent(phone)));
  }, [phone]);
  useEffect(() => { load().catch((e) => setErr(e.message)); }, [load]);

  const submit = (path, build, reset) => async (e) => {
    e.preventDefault();
    const f = e.target;
    try { setErr(''); await api(path, { method: 'POST', body: build(f) }); f.reset(); if (reset) reset(); await load(); }
    catch (x) { setErr(x.message); }
  };
  const del = (path) => async () => { await api(path, { method: 'DELETE' }); load(); };
  const v = (f, n) => f.elements[n].value;

  return html`<div>
    <header><h1>ChatFlow Console</h1><span>Contacts, keyword auto-replies and campaign simulation. Nothing is sent to real phones.</span></header>
    <div className="stats">
      ${[['Contacts', stats.contacts], ['Inbound', stats.inbound], ['Auto-replies', stats.autoReplies], ['Reply rate', (stats.autoReplyRate || 0) + '%'], ['Campaigns', stats.campaigns], ['Rules', stats.rules]]
        .map(([k, n]) => html`<div className="stat" key=${k}><b>${n ?? 0}</b><small>${k}</small></div>`)}
    </div>
    <div className="err" style=${{ padding: '6px 20px' }}>${err}</div>
    <main>
      <section><h2>Contacts</h2>
        <form onSubmit=${submit('/contacts', (f) => ({ name: v(f, 'name'), phone: v(f, 'phone'), tags: v(f, 'tags').split(',') }))}>
          <input name="name" placeholder="Name" required /><input name="phone" placeholder="+919876543210" required />
          <input name="tags" placeholder="tags, comma separated" /><button>Add contact</button></form>
        <ul>${contacts.map((c) => html`<li key=${c._id}><span><a href="#" onClick=${(e) => { e.preventDefault(); setPhone(c.phone); }}>${c.name}</a> ${c.phone}${c.tags.map((t) => html`<span className="tag" key=${t}>${t}</span>`)}</span>
          <button className="link" onClick=${del('/contacts/' + c._id)}>delete</button></li>`)}</ul></section>
      <section><h2>Auto-reply rules</h2>
        <form onSubmit=${submit('/rules', (f) => ({ keyword: v(f, 'keyword'), reply: v(f, 'reply') }))}>
          <input name="keyword" placeholder="keyword, e.g. price" required /><textarea name="reply" placeholder="Reply. Use {{name}} for the contact name." required></textarea>
          <button>Add rule</button></form>
        <ul>${rules.map((r) => html`<li key=${r._id}><span><b>${r.keyword}</b> → ${r.reply} <span className="tag">${r.hits} hits</span></span>
          <button className="link" onClick=${del('/rules/' + r._id)}>delete</button></li>`)}</ul></section>
      <section><h2>Simulate inbound message</h2>
        <form onSubmit=${submit('/messages/inbound', (f) => ({ phone: v(f, 'phone'), text: v(f, 'text') }), null)}>
          <input name="phone" placeholder="+919876543210" required onBlur=${(e) => setPhone(e.target.value)} /><input name="text" placeholder="Message text" required />
          <button>Send inbound</button></form>
        <div className="chat">${convo.map((m) => html`<div key=${m._id} className=${'bubble ' + (m.direction === 'in' ? 'in' : 'out')}>${m.text}</div>`)}</div></section>
      <section><h2>Campaigns</h2>
        <form onSubmit=${submit('/campaigns', (f) => ({ name: v(f, 'name'), tag: v(f, 'tag'), template: v(f, 'template') }))}>
          <input name="name" placeholder="Campaign name" required /><input name="tag" placeholder="Target tag" required />
          <textarea name="template" placeholder="Hello {{name}}, ..." required></textarea><button>Run simulated campaign</button></form>
        <ul>${campaigns.map((c) => html`<li key=${c._id}><span><b>${c.name}</b> to #${c.tag}: ${c.recipients} recipients <span className="tag">${c.status}</span></span></li>`)}</ul></section>
    </main></div>`;
}
ReactDOM.createRoot(document.getElementById('root')).render(html`<${App} />`);
