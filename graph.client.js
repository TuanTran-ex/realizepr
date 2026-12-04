// Tabs + interactions of the "File relations" graph.
(() => {
  const graph = window.__GRAPH__; if (!graph) return;
  const review = document.getElementById('tab-review'), graphPane = document.getElementById('tab-graph');
  const tabs = document.querySelectorAll('.tabs button');
  const show = (name) => {
    review.hidden = name !== 'review'; graphPane.hidden = name !== 'graph';
    tabs.forEach((tab) => tab.classList.toggle('on', tab.dataset.tab === name));
    try { history.replaceState(null, '', name === 'graph' ? '#graph' : location.pathname); } catch {}
  };
  tabs.forEach((tab) => { tab.onclick = () => show(tab.dataset.tab); });
  show(location.hash === '#graph' ? 'graph' : 'review');

  const svg = document.getElementById('gsvg'), detail = document.getElementById('gdetail');
  const esc = (text) => String(text).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);
  const short = (filePath) => filePath.split('/').slice(-2).join('/');
  const openDiff = (filePath) => {
    show('review');
    const details = [...document.querySelectorAll('details.file')].find((node) => node.dataset.path === filePath);
    if (details) { details.open = true; details.scrollIntoView({ block: 'start' }); window.scrollBy(0, -110); }
  };
  const select = (filePath) => {
    svg.querySelectorAll('.gn').forEach((node) => node.classList.toggle('sel', node.dataset.path === filePath));
    svg.classList.add('focus');
    const related = new Set([filePath]);
    svg.querySelectorAll('.ge').forEach((edge) => {
      const on = edge.dataset.from === filePath || edge.dataset.to === filePath;
      edge.classList.toggle('hl', on);
      if (on) { related.add(edge.dataset.from); related.add(edge.dataset.to); }
    });
    svg.querySelectorAll('.gn').forEach((node) => node.classList.toggle('rel', related.has(node.dataset.path)));
    const info = graph.nodes[filePath];
    const list = (items) => items.length ? '<ul>' + items.map((item) => '<li><button class="linkbtn" data-go="' + esc(item.path) + '">' + esc(short(item.path)) + '</button>' + (item.label ? ' — ' + esc(item.label) : '') + '</li>').join('') + '</ul>' : '<p class="sub">' + window.T('c.graph.none') + '</p>';
    const decision = info.decision == null ? window.T('c.graph.noDecision') : window.T('c.graph.decision', { n: info.decision + 1, title: esc(graph.titles[info.decision]) });
    detail.innerHTML = '<h3><code>' + esc(filePath) + '</code> <span class="stat"><b class="a">+' + info.add + '</b> <b class="d">-' + info.del + '</b>' + (info.isNew ? window.T('c.graph.newFile') : '') + '</span></h3>'
      + '<p class="sub">' + decision + '</p>' + (info.what ? '<p>' + esc(info.what) + '</p>' : '')
      + '<div class="two"><div><b>' + window.T('c.graph.imports') + '</b>' + list(info.deps) + '</div><div><b>' + window.T('c.graph.usedBy') + '</b>' + list(info.usedBy) + '</div></div>'
      + '<button class="primary opendiff">' + window.T('c.graph.openDiff') + '</button>';
    detail.querySelector('.opendiff').onclick = () => openDiff(filePath);
    detail.querySelectorAll('[data-go]').forEach((button) => { button.onclick = () => select(button.dataset.go); });
  };
  svg.querySelectorAll('.gn').forEach((node) => { node.onclick = () => select(node.dataset.path); });
  svg.addEventListener('click', (event) => { if (!event.target.closest('.gn')) { svg.classList.remove('focus'); svg.querySelectorAll('.hl,.sel,.rel').forEach((el) => el.classList.remove('hl', 'sel', 'rel')); } });
})();
