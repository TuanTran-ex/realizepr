// The chat drawer script (chat.client.js) run against a tiny stand-in for the page: what the reader sees for each chat state.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { repoRoot } from './helpers.mjs';
import path from 'node:path';

const SOURCE = fs.readFileSync(path.join(repoRoot, 'chat.client.js'), 'utf8');
const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

function element(id) {
  return {
    id, hidden: false, textContent: '', value: '', style: {}, dataset: {}, onclick: null, onkeydown: null, oninput: null, _html: '', _subs: new Map(),
    classList: { toggle() {}, add() {}, remove() {} },
    get innerHTML() { return this._html; },
    set innerHTML(value) { this._html = value; this._subs = new Map(); },
    insertAdjacentHTML(_, value) { this._html += value; },
    querySelector(selector) { if (!this._subs.has(selector)) this._subs.set(selector, element(selector)); return this._subs.get(selector); },
    querySelectorAll() { return []; },
    focus() {},
  };
}

// runs the script; `respond(url, init)` answers fetch calls; returns the elements and the calls made
function load(respond) {
  const ids = {};
  const get = (id) => (ids[id] ||= element(id));
  const askButton = element('ask'); askButton.dataset.path = 'a.js';
  const calls = [];
  const document = { getElementById: get, querySelectorAll: (selector) => (selector === '.askbtn' ? [askButton] : []), body: { classList: { add() {}, remove() {} } }, addEventListener() {} };
  const window = { __REVIEW__: { repo: 'acme/widgets', pr: 7, sha: 'abc' }, T: (key) => (key === 'c.chat.suggestions' ? [] : key), localStorage: { getItem: () => null, setItem() {} } };
  const fetch = async (url, init) => { calls.push({ url, init }); return respond(url, init); };
  vm.runInNewContext(SOURCE, { window, document, fetch, JSON, Math, Map, console });
  const drawer = get('drawer');
  return { window, calls, askButton, dclose: get('dclose'), consent: get('dconsent'), footer: drawer.querySelector('footer'), log: get('dlog'), send: get('dsend'), input: get('dinput'), drawer };
}
const reply = (body, ok = true) => ({ ok, status: ok ? 200 : 500, json: async () => body });
const notice = (state, extra = {}) => ({ state, selected: 'claude', providers: [{ id: 'claude', builtIn: true, command: ['claude', '-p'] }], data: ['file content', 'diff'], ...extra });

test('every chat state maps to one view, and anything unknown is an error, never the chat box', () => {
  const { window } = load(() => reply({}));
  const view = window.__chatView;
  assert.deepEqual(['ready', 'needs-consent', 'declined', 'not-configured', 'disabled'].map((state) => view({ state })), ['chat', 'consent', 'declined', 'not-configured', 'disabled']);
  for (const bad of [undefined, null, {}, { state: 'weird' }, { state: 'unknown' }]) assert.equal(view(bad), 'error', JSON.stringify(bad));
});

test('opening the drawer asks the server for the chat state and shows nothing until it answers', async () => {
  const page = load(() => new Promise(() => {})); // the answer never comes
  page.askButton.onclick();
  await tick();
  assert.deepEqual(page.calls.map((call) => call.url), ['/__chat']);
  assert.equal(page.footer.hidden, true, 'no input box before the state is known');
  assert.equal(page.consent.hidden, true);
});

test('when the state cannot be read the drawer says so and keeps chat closed', async () => {
  for (const respond of [() => { throw new Error('offline'); }, () => reply({ error: 'x' }, false)]) {
    const page = load(respond);
    page.askButton.onclick(); await tick(); await tick();
    assert.equal(page.footer.hidden, true);
    assert.equal(page.consent.hidden, false);
    assert.match(page.consent.innerHTML, /c\.chat\.stateError\.title/);
    assert.ok(!page.consent.innerHTML.includes('dagree'), 'no way to agree from an error view');
  }
});

test('a project without a chat command, or with chat turned off, gets an explanation and no Agree button', async () => {
  for (const [state, title] of [['not-configured', 'c.chat.notConfigured.title'], ['disabled', 'c.chat.disabled.title']]) {
    const page = load(() => reply(notice(state)));
    page.askButton.onclick(); await tick(); await tick();
    assert.match(page.consent.innerHTML, new RegExp(title.replaceAll('.', '\\.')));
    assert.ok(!page.consent.innerHTML.includes('dagree') && !page.consent.innerHTML.includes('ddecline'), state);
    assert.equal(page.footer.hidden, true);
  }
});

test('before consent the notice is shown, agreeing posts the decision and opens the chat, and nothing is asked in between', async () => {
  const page = load((url) => reply(url === '/__chat/consent' ? notice('ready') : notice('needs-consent')));
  page.askButton.onclick(); await tick(); await tick();
  assert.match(page.consent.innerHTML, /dagree/);
  assert.equal(page.footer.hidden, true);
  page.input.value = 'why?'; page.send.onclick(); await tick();
  assert.ok(!page.calls.some((call) => call.url === '/__ask'), 'no question goes out before consent');
  page.consent.querySelector('#dagree').onclick(); await tick(); await tick();
  const posted = page.calls.find((call) => call.url === '/__chat/consent');
  assert.equal(JSON.parse(posted.init.body).decision, 'accepted');
  assert.equal(page.footer.hidden, false);
  assert.equal(page.consent.hidden, true);
});

test('declining posts the refusal and shows the declined view with a way back', async () => {
  const page = load((url) => reply(url === '/__chat/consent' ? notice('declined') : notice('needs-consent')));
  page.askButton.onclick(); await tick(); await tick();
  page.consent.querySelector('#ddecline').onclick(); await tick(); await tick();
  assert.equal(JSON.parse(page.calls.find((call) => call.url === '/__chat/consent').init.body).decision, 'declined');
  assert.match(page.consent.innerHTML, /c\.chat\.declined\.title/);
  assert.equal(page.footer.hidden, true);
  page.consent.querySelector('#dreview').onclick();
  assert.match(page.consent.innerHTML, /dagree/);
});

test('a ready state from the server opens the chat box and no consent panel', async () => {
  const page = load(() => reply(notice('ready')));
  page.askButton.onclick(); await tick(); await tick();
  assert.equal(page.footer.hidden, false);
  assert.equal(page.consent.hidden, true);
});

test('an old answer about the chat state never overwrites a newer one', async () => {
  const waiting = [];
  const page = load(() => new Promise((resolve) => waiting.push(resolve)));
  page.askButton.onclick(); await tick();                  // request 1 (will say "ready"), then the drawer is closed
  page.dclose.onclick(); await tick();
  page.askButton.onclick(); await tick();                  // request 2 (will say "disabled")
  waiting[1](reply(notice('disabled'))); await tick();
  waiting[0](reply(notice('ready'))); await tick();        // arrives late
  assert.equal(page.footer.hidden, true, 'the late "ready" is ignored');
  assert.match(page.consent.innerHTML, /c\.chat\.disabled\.title/);
});

test('an answer that arrives after the drawer was closed does not touch the page', async () => {
  const waiting = [];
  const page = load(() => new Promise((resolve) => waiting.push(resolve)));
  page.askButton.onclick(); await tick();
  page.dclose.onclick(); await tick();
  waiting[0](reply(notice('ready'))); await tick();
  assert.equal(page.footer.hidden, true);
});
