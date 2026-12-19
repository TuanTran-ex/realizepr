// "Ask AI": one shared drawer on the right; each file keeps its own conversation (localStorage per commit + file).
(() => {
  const R = window.__REVIEW__;
  // which view the drawer shows for a chat state; anything unknown or failed shows an error and never the chat box
  const viewFor = (notice) => ({ ready: 'chat', 'needs-consent': 'consent', declined: 'declined', 'not-configured': 'not-configured', disabled: 'disabled' })[notice && notice.state] || 'error';
  window.__chatView = viewFor;
  const drawer = document.getElementById('drawer');
  if (!drawer) return;
  const log = document.getElementById('dlog'), intro = document.getElementById('dintro'), input = document.getElementById('dinput');
  const send = document.getElementById('dsend'), fileLabel = document.getElementById('dfile'), chips = intro.querySelector('.chips');
  const store = window.localStorage;
  const load = (key) => { try { return JSON.parse(store.getItem(key)) || []; } catch { return []; } };
  const save = (key, value) => { try { store.setItem(key, JSON.stringify(value.slice(-30))); } catch {} };
  const esc = (text) => text.replace(/[&<>]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[ch]);
  const inline = (text) => esc(text).replace(/`([^`\n]+)`/g, '<code>$1</code>').replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>');

  // small markdown: code fences, headings, bullet/numbered lists, paragraphs
  const markdown = (text) => text.split('```').map((part, index) => {
    if (index % 2) return '<pre><code>' + esc(part.replace(/^[\w-]*\n/, '').replace(/\n$/, '')) + '</code></pre>';
    const out = []; let list = null;
    const close = () => { if (list) { out.push('<' + list.tag + '>' + list.items.join('') + '</' + list.tag + '>'); list = null; } };
    for (const line of part.split('\n')) {
      const bullet = line.match(/^\s*[-*]\s+(.*)$/), number = line.match(/^\s*\d+[.)]\s+(.*)$/), heading = line.match(/^#{1,4}\s+(.*)$/);
      if (bullet || number) { const tag = bullet ? 'ul' : 'ol'; if (list && list.tag !== tag) close(); list ||= { tag, items: [] }; list.items.push('<li>' + inline((bullet || number)[1]) + '</li>'); }
      else if (!line.trim()) close();
      else { close(); out.push(heading ? '<h4>' + inline(heading[1]) + '</h4>' : '<p>' + inline(line) + '</p>'); }
    }
    close(); return out.join('');
  }).join('');

  const SUGGESTIONS = window.T('c.chat.suggestions');
  const conversations = new Map();
  const conversationOf = (filePath) => {
    if (!conversations.has(filePath)) { const key = 'rh:chat:' + R.sha + ':' + filePath; conversations.set(filePath, { key, messages: load(key), pending: false }); }
    return conversations.get(filePath);
  };
  let current = null;

  const buttonOf = (filePath) => [...document.querySelectorAll('.askbtn')].find((button) => button.dataset.path === filePath);
  const refreshButton = (filePath) => {
    const button = buttonOf(filePath); if (!button) return;
    const count = Math.ceil(conversationOf(filePath).messages.length / 2);
    button.textContent = count ? window.T('c.chat.askCount', { n: count }) : window.T('c.chat.ask');
    button.classList.toggle('active', !drawer.hidden && current === filePath);
  };
  const render = () => {
    const conversation = conversationOf(current);
    intro.hidden = conversation.messages.length > 0 || gate.state !== 'ready';
    log.innerHTML = conversation.messages.map((message) => '<div class="msg ' + message.role + (message.error ? ' err' : '') + '">' + (message.role === 'user' ? esc(message.text) : markdown(message.text)) + '</div>').join('')
      + (conversation.pending ? '<div class="msg assistant"><span class="typing" aria-label="' + window.T('c.chat.typing') + '"><i></i><i></i><i></i></span></div>' : '');
    log.scrollTop = log.scrollHeight;
    send.disabled = conversation.pending; send.textContent = conversation.pending ? window.T('c.chat.sending') : window.T('c.chat.send');
  };
  // FR-012 / FR-013: nothing is sent before this person agreed; the notice shows the full command and the data sent
  const consent = document.getElementById('dconsent'), footer = drawer.querySelector('footer');
  const gate = { state: 'unknown' };
  const showChat = (visible) => { intro.hidden = !visible || (current && conversationOf(current).messages.length > 0); log.hidden = !visible; footer.hidden = !visible; };
  const message = (title, text) => { consent.hidden = false; consent.innerHTML = '<h3>' + title + '</h3><p>' + text + '</p>'; };
  const renderGate = (notice) => {
    const view = viewFor(notice);
    gate.state = view === 'chat' ? 'ready' : view;
    if (view === 'chat') { consent.hidden = true; showChat(true); render(); return; }
    consent.hidden = false; showChat(false);
    if (view === 'declined') {
      consent.innerHTML = '<h3>' + window.T('c.chat.declined.title') + '</h3><p>' + window.T('c.chat.declined.text') + '</p><button class="primary" id="dreview">' + window.T('c.chat.declined.again') + '</button>';
      consent.querySelector('#dreview').onclick = () => renderGate({ ...notice, state: 'needs-consent' });
      return;
    }
    if (view === 'not-configured') return message(window.T('c.chat.notConfigured.title'), window.T('c.chat.notConfigured.text'));
    if (view === 'disabled') return message(window.T('c.chat.disabled.title'), window.T('c.chat.disabled.text'));
    if (view === 'error') return message(window.T('c.chat.stateError.title'), window.T('c.chat.stateError.text'));
    const options = notice.providers.map((provider) => '<label class="prov"><input type="radio" name="dprov" value="' + provider.id + '"' + (provider.id === notice.selected ? ' checked' : '') + '> ' + window.T(provider.builtIn ? 'c.chat.consent.claude' : 'c.chat.consent.custom') + '</label>').join('');
    const hint = notice.providers.some((provider) => !provider.builtIn) ? '' : '<p class="sub">' + window.T('c.chat.consent.customHint') + '</p>';
    const commandOf = (id) => (notice.providers.find((provider) => provider.id === id) || notice.providers[0]).command.join(' ');
    consent.innerHTML = '<h3>' + window.T('c.chat.consent.title') + '</h3>' + (notice.reason === 'command-changed' ? '<p class="warn">' + window.T('c.chat.consent.changed') + '</p>' : '')
      + '<p>' + window.T('c.chat.consent.intro') + '</p><b>' + window.T('c.chat.consent.provider') + '</b><div>' + options + '</div>' + hint
      + '<b>' + window.T('c.chat.consent.command') + '</b><pre><code id="dcmd"></code></pre><b>' + window.T('c.chat.consent.data') + '</b><p>' + window.T('c.chat.consent.dataList') + '</p>'
      + '<p class="sub">' + window.T('c.chat.consent.off') + '</p><div class="dsend"><button id="ddecline">' + window.T('c.chat.consent.decline') + '</button><button class="primary" id="dagree">' + window.T('c.chat.consent.agree') + '</button></div>';
    const show = () => { consent.querySelector('#dcmd').textContent = commandOf((consent.querySelector('input[name=dprov]:checked') || {}).value); };
    consent.querySelectorAll('input[name=dprov]').forEach((radio) => { radio.onchange = show; }); show();
    const decide = async (decision) => {
      try {
        const provider = (consent.querySelector('input[name=dprov]:checked') || {}).value;
        const response = await fetch('/__chat/consent', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ decision, provider }) });
        const body = await response.json(); if (!response.ok) throw new Error(body.error || String(response.status));
        renderGate(body); if (body.state === 'ready') input.focus();
      } catch (error) { consent.insertAdjacentHTML('beforeend', '<p class="warn">' + esc(window.T('c.chat.consent.failed', { error: error.message })) + '</p>'); }
    };
    consent.querySelector('#dagree').onclick = () => decide('accepted'); consent.querySelector('#ddecline').onclick = () => decide('declined');
  };
  let gateRequest = 0; // only the newest answer counts: an older one must not overwrite what the drawer shows now
  const checkGate = async () => {
    const mine = ++gateRequest;
    let notice = null;
    try { const response = await fetch('/__chat'); if (!response.ok) throw new Error(String(response.status)); notice = await response.json(); }
    catch { notice = null; }
    if (mine !== gateRequest || drawer.hidden) return;
    renderGate(notice);
  };
  const open = (filePath) => {
    const previous = current; current = filePath;
    drawer.hidden = false; document.body.classList.add('drawer-open');
    gate.state = 'unknown'; consent.hidden = true; showChat(false); // nothing is shown until the state is known
    fileLabel.textContent = filePath; render();
    if (previous) refreshButton(previous); refreshButton(filePath);
    checkGate();
  };
  const close = () => { gateRequest++; drawer.hidden = true; document.body.classList.remove('drawer-open'); if (current) refreshButton(current); };

  const ask = async (question) => {
    const filePath = current, conversation = conversationOf(filePath);
    if (!question.trim() || conversation.pending || gate.state !== 'ready') return;
    const history = conversation.messages.filter((message) => !message.error).slice(-8);
    conversation.messages.push({ role: 'user', text: question }); conversation.pending = true; input.value = ''; render();
    try {
      const response = await fetch('/__ask', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ repo: R.repo, pr: R.pr, path: filePath, question, history }) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || String(response.status));
      conversation.messages.push({ role: 'assistant', text: body.answer });
    } catch (error) {
      conversation.messages.push({ role: 'assistant', error: true, text: window.T('c.chat.error', { error: error.message }) });
    }
    conversation.pending = false; save(conversation.key, conversation.messages);
    if (current === filePath) render(); refreshButton(filePath);
  };

  chips.innerHTML = SUGGESTIONS.map((text) => '<button class="chip">' + text + '</button>').join('');
  chips.querySelectorAll('.chip').forEach((chip) => { chip.onclick = () => ask(chip.textContent); });
  send.onclick = () => ask(input.value);
  input.onkeydown = (event) => { if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); ask(input.value); } };
  input.oninput = () => { input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, 160) + 'px'; };
  document.getElementById('dclose').onclick = close;
  document.getElementById('dclear').onclick = () => { if (!current) return; const conversation = conversationOf(current); conversation.messages = []; save(conversation.key, []); render(); refreshButton(current); };
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && !drawer.hidden) close(); });
  document.querySelectorAll('.askbtn').forEach((button) => {
    refreshButton(button.dataset.path);
    button.onclick = () => (!drawer.hidden && current === button.dataset.path ? close() : open(button.dataset.path));
  });
})();
