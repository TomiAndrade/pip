'use strict';
{
const $ = id => document.getElementById(id);
const pip = window.pip;

const ST = { working: ['Trabajando', 'var(--work)'], question: ['Tiene una pregunta', 'var(--ask)'], permission: ['Pide permiso', 'var(--ask)'], done: ['Terminó', 'var(--done)'], idle: ['En espera', 'var(--idle)'], stale: ['Sin actividad', 'var(--idle)'] };
const ASK = ['AskUserQuestion', 'ExitPlanMode', 'request_user_input'];   // la última es de Codex
const APP = { claude: 'Claude', codex: 'Codex' };
let hooks = 'off', codexHooks = 'none', sawCodex = false, nodeOk = true, maxH = 800;
// Sesiones terminadas que quitaste de la lista: id → cuándo (segundos). Se recuerdan porque
// al abrir Pip se relee todo el log; si la sesión vuelve a tener actividad, reaparece.
let dismissed = new Map();
let mini = false, lastW = 0;   // modo mini: solo la mascota
let menuOpen = false;          // desplegable de Opciones del pie
let sessions = new Map(), open = false, detailId = null, pend = '', main = null, last = {}, lastH = 0, lastAtt = -1;

const now = () => Date.now() / 1000;
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clean = (s, n = 160) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);
const proj = s => (s.cwd || '').split(/[\\/]/).filter(Boolean).pop() || '';
// Codex puede mandar el comando como string o como argv.
const cmdOf = inp => Array.isArray(inp && inp.command) ? inp.command.join(' ') : (inp && inp.command) || '';
const ago = ts => { const d = now() - ts; return d < 45 ? 'recién' : d < 3600 ? `hace ${Math.round(d / 60)} min` : `hace ${Math.round(d / 3600)} h`; };
// localStorage puede fallar (perfil bloqueado, etc.): Pip tiene que andar igual sin él.
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (_) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} },
};
const say = t => { $('msg').textContent = t; fit(); if (t) setTimeout(() => { if ($('msg').textContent === t) { $('msg').textContent = ''; fit(); } }, 6000); };
const set = (id, html) => { if (last[id] !== html) { last[id] = html; $(id).innerHTML = html; } };

/* Pip pixel art: cuerpo 16×16, extras alrededor */
const GRID = ['..........bb....', '..........bb....', '.........a......', '........a.......', '.....oooooo.....', '...oooooooooo...', '..oowooooooooo..', '..owwooooooooo..', '.oooooooooooooo.', '.oooooooooooooo.', '.oooooooooooooo.', '.occoooooooocco.', '.oooooommoooooo.', '..dooooooooood..', '...dddddddddd...', '....ff....ff....'];
const COL = { o: 'var(--px-o)', w: 'var(--px-w)', a: 'var(--px-f)', f: 'var(--px-f)', d: 'var(--px-d)', c: 'var(--px-c)', m: 'var(--px-e)', b: 'var(--bulb)' };
const R = (x, y, f, w = 1, h = 1) => `<rect x="${x}" y="${y}" width="${w + .02}" height="${h + .02}" fill="${f}"/>`;
const PIX = (() => {
  let body = '', bulb = '';
  GRID.forEach((row, y) => [...row].forEach((ch, x) => { if (ch === '.') return; const r = R(x, y, COL[ch]); if (ch === 'b') bulb += r; else body += r; }));
  const E = 'var(--px-e)';
  const eo = R(4, 9, E, 2, 2) + R(10, 9, E, 2, 2) + R(5, 9, '#fff') + R(11, 9, '#fff');
  const eh = R(3, 10, E) + R(4, 9, E, 2, 1) + R(6, 10, E) + R(9, 10, E) + R(10, 9, E, 2, 1) + R(12, 10, E);
  const ez = R(4, 10, E, 2, 1) + R(10, 10, E, 2, 1);
  const q = R(12, -1, 'var(--ask)', 5, 7) + R(13, 0, E, 3, 1) + R(15, 1, E) + R(14, 2, E) + R(14, 4, E);
  const z = R(13, 1, '#8a8a8a', 3, 1) + R(14, 2, '#8a8a8a') + R(13, 3, '#8a8a8a', 3, 1);
  const plus = (x, y) => R(x, y - 1, 'var(--done)') + R(x - 1, y, 'var(--done)', 3, 1) + R(x, y + 1, 'var(--done)');
  return `<g class="bod">${body}<g class="bulb">${bulb}</g><g class="eo">${eo}</g><g class="eh">${eh}</g><g class="ez">${ez}</g></g><g class="q">${q}</g><g class="z">${z}</g><g class="sp">${plus(1, 3) + plus(16, 6)}</g>`;
})();
const pix = (st, cls = '') => `<svg class="pip ${cls}" viewBox="-0.5 -1.5 18 18" data-s="${st}" aria-hidden="true">${PIX}</svg>`;

/* ---------- estados ---------- */
function apply(rec, isLive) {
  const e = rec && rec.e || {}, ts = +rec.ts || now(), id = e.session_id, ev = e.hook_event_name;
  if (!id || !ev) return;
  const cx = rec.src === 'codex';
  if (cx) sawCodex = true;
  if (ev === 'SessionEnd') { sessions.delete(id); if (detailId === id) detailId = null; return; }
  // En Codex, lo que hace un subagente llega con agent_id y el session_id del padre:
  // no debe pisar el título ni el plan de la sesión principal.
  const fromSub = cx && !!e.agent_id;
  if (fromSub && ev === 'UserPromptSubmit') return;
  let s = sessions.get(id);
  if (!s) { s = { id, src: cx ? 'codex' : 'claude', title: '', cwd: '', status: 'idle', todos: [], sub: 0, tool: '', msg: '', cmd: '', cmdDesc: '', since: ts, last: ts, seen: true }; sessions.set(id, s); }
  const prev = s.status, tool = e.tool_name || '', inp = e.tool_input;
  s.last = ts; if (e.cwd) s.cwd = e.cwd;
  if (dismissed.has(id) && ts > dismissed.get(id)) { dismissed.delete(id); saveDismissed(); }
  if (ev === 'UserPromptSubmit') {
    const p = clean(e.prompt); if (!s.title) s.title = p;
    s.status = 'working'; s.since = ts; s.msg = ''; s.tool = ''; s.seen = true;
    if (s.todos.every(t => t.s === 'completed')) s.todos = [];
  } else if (ev === 'PreToolUse') {
    if (ASK.includes(tool)) {
      if (inp) {
        s.status = 'question'; s.seen = false;
        s.msg = tool === 'ExitPlanMode' ? 'Tiene un plan para que lo apruebes' : clean(inp.questions && inp.questions[0] && inp.questions[0].question) || 'Tiene una pregunta';
      }
    } else {
      s.tool = tool;
      if (tool === 'TodoWrite' && inp && Array.isArray(inp.todos)) s.todos = inp.todos.map(t => ({ c: clean(t.content), a: clean(t.activeForm || t.content), s: t.status }));
      // Codex: update_plan({ explanation?, plan: [{ step, status }] }), mismos estados que TodoWrite.
      if (tool === 'update_plan' && !fromSub && inp && Array.isArray(inp.plan)) s.todos = inp.plan.map(t => ({ c: clean(t.step), a: clean(t.step), s: t.status }));
      if (tool === 'Bash' && inp) { s.cmd = clean(cmdOf(inp), 300); s.cmdDesc = clean(inp.description, 120); }
      // En Codex los subagentes se cuentan con SubagentStart/Stop, no por la tool.
      if (!cx && (tool === 'Task' || tool === 'Agent') && inp) s.sub++;
      if (s.status !== 'question') s.status = 'working';
    }
  } else if (ev === 'PostToolUse') {
    if (ASK.includes(tool)) { s.status = 'working'; s.msg = ''; }
    else {
      if (!cx && (tool === 'Task' || tool === 'Agent')) s.sub = Math.max(0, s.sub - 1);
      if (s.status === 'permission' || s.status === 'idle') { s.status = 'working'; s.msg = ''; }
    }
  } else if (ev === 'Notification') {
    const m = clean(e.message), t = e.notification_type || '';
    if (t === 'permission_prompt' || (!t && /permission/i.test(m))) { s.status = 'permission'; s.msg = m; s.seen = false; }
  } else if (ev === 'PermissionRequest') {
    // Codex: evento propio de aprobación, con la tool y su input.
    const c = clean(cmdOf(inp), 120);
    s.status = 'permission'; s.seen = false;
    s.msg = clean(inp && inp.description) || (c ? '$ ' + c : tool ? 'Quiere usar ' + tool : 'Pide permiso');
  } else if (ev === 'SubagentStart') {
    s.sub++;
  } else if (ev === 'SubagentStop') {
    s.sub = Math.max(0, s.sub - 1);
  } else if (ev === 'Interrupt') {
    // Cortaste el turno en Codex: queda esperando tu próximo mensaje.
    s.status = 'idle'; s.sub = 0; s.msg = ''; s.seen = true;
  } else if (ev === 'Stop') {
    s.status = 'done'; s.sub = 0; s.msg = ''; s.doneAt = ts; s.seen = false;
  }
  if (isLive && s.status !== prev && ['question', 'permission', 'done'].includes(s.status)) {
    $('pill').classList.remove('ping'); void $('pill').offsetWidth; $('pill').classList.add('ping');
    pip.notify({ title: s.title || proj(s) || 'Agente', body: ST[s.status][0] + (s.msg ? ' · ' + s.msg : ''), id: s.id });
  }
}
function feed(text, isLive) {
  for (const ln of text.split('\n')) {
    if (ln.startsWith('{"ts":')) pend = ln; else if (pend) pend += '\n' + ln; else continue;
    try { apply(JSON.parse(pend), isLive); pend = ''; } catch (e) { if (pend.length > 4e5) pend = ''; }
  }
}
function prune() {
  for (const s of sessions.values()) {
    if (now() - s.last > 12 * 3600) sessions.delete(s.id);
    else if (now() - s.last > 1800) s.seen = true;
  }
  let changed = false;
  for (const [id, t] of dismissed) if (now() - t > 12 * 3600) { dismissed.delete(id); changed = true; }
  if (changed) saveDismissed();
}
function saveDismissed() { store.set('pip.dismissed', [...dismissed]); }
function dismiss(ids) {
  const t = now();
  for (const id of ids) { dismissed.set(id, t); if (detailId === id) detailId = null; }
  saveDismissed(); render();
}
const visible = () => [...sessions.values()].filter(s => !dismissed.has(s.id));

/* ---------- vistas ---------- */
function view(s) {
  let st = s.status; if (st === 'working' && now() - s.last > 900) st = 'stale';
  const tot = s.todos.length, dn = s.todos.filter(t => t.s === 'completed').length, cur = s.todos.find(t => t.s === 'in_progress');
  const p = st === 'done' ? 1 : tot ? dn / tot : null;
  let sub = st === 'question' || st === 'permission' ? s.msg || ST[st][0]
    : st === 'working' ? (cur ? cur.a : s.tool ? 'Usando ' + s.tool : 'Pensando…')
    : st === 'done' ? 'Terminó ' + ago(s.doneAt || s.last) : st === 'stale' ? 'Sin novedades ' + ago(s.last) : 'Esperando tu mensaje';
  if (st === 'working' && s.sub > 0) sub += ` · ${s.sub} subagente${s.sub > 1 ? 's' : ''}`;
  const el = Math.floor((now() - s.since) / 60);
  return { st, p, sub, tot, dn, proj: proj(s), title: s.title || proj(s) || 'Sesión nueva',
    tm: tot && st !== 'done' ? `${dn}/${tot}` : st === 'working' ? (el < 1 ? '<1 min' : el + ' min') : '' };
}
const rank = s => { const st = view(s).st; return st === 'question' || st === 'permission' ? 0 : st === 'done' && !s.seen ? 1 : st === 'working' ? 2 : st === 'done' ? 3 : 4; };
const barHTML = v => `<span class="bar${v.p == null && v.st === 'working' ? ' ind' : ''}"><i style="--p:${v.p == null ? 0 : Math.round(v.p * 100)}%"></i></span>`;
function row(s) {
  const v = view(s), info = (s.src === 'codex' ? 'Codex · ' : '') + (v.proj && v.proj !== v.title ? v.proj + ' · ' : '') + v.sub;
  const x = v.st === 'done' ? `<button class="x" data-dismiss="${esc(s.id)}" title="Quitar de la lista" aria-label="Quitar ${esc(v.title)} de la lista">×</button>` : '';
  return `<li${x ? ' class="can-x"' : ''}><button class="row${v.st === 'done' && !s.seen ? ' new' : ''}" data-id="${esc(s.id)}" style="--c:${ST[v.st][1]}"><span class="dot"></span><span class="tx"><b>${esc(v.title)}</b><small>${esc(info)}</small>${barHTML(v)}</span><span class="tm">${esc(v.tm)}</span></button>${x}</li>`;
}
function detailHTML(s) {
  const v = view(s), info = (s.src === 'codex' ? 'Codex · ' : '') + (v.proj && v.proj !== v.title ? v.proj + ' · ' : '') + v.sub;
  let h = `<div class="dtop"><button data-act="back">‹ Agentes</button><button class="dgo" data-go="${esc(s.id)}">Ir a ${APP[s.src] || 'Claude'} ↗</button></div>
  <div class="dhead" style="--c:${ST[v.st][1]}">${pix(v.st, 'big')}<div class="dinfo"><b>${esc(v.title)}</b><small>${esc(info)}</small>
  <span class="dcount">${v.tot ? `${v.dn}/${v.tot} <em>tareas</em>` : `<em>${esc(ST[v.st][0])}</em>`}</span>${barHTML(v)}</div></div>`;
  if ((v.st === 'question' || v.st === 'permission') && s.msg) h += `<div class="dask">${esc(s.msg)}</div>`;
  h += v.tot ? `<ul class="todos">${s.todos.map(t => `<li class="t-${t.s === 'completed' ? 'ok' : t.s === 'in_progress' ? 'now' : 'wait'}"><span class="ti"></span><span>${esc(t.s === 'in_progress' ? t.a : t.c)}</span></li>`).join('')}</ul>`
    : '<p class="dnone">Este agente todavía no armó una lista de tareas.</p>';
  if (s.cmd) h += `<div class="term"><span class="tlabel">Terminal</span><code><span>$</span> ${esc(s.cmd)}</code>${s.cmdDesc ? `<small>${esc(s.cmdDesc)}</small>` : ''}</div>`;
  return h;
}
const btn = (a, t) => `<button class="btn" data-act="${a}">${t}</button>`;
const card = (t, b) => `<div class="card">${t}${b ? '<br>' + b : ''}</div>`;
function setupHTML() {
  let h = '';
  if (hooks === 'off') h += card('Falta conectar Claude Code. Voy a sumar hooks a <code>~/.claude/settings.json</code> que anotan en <code>~/.claude/agent-tracker/</code> cuando un agente arranca, usa herramientas, pregunta o termina. Antes guardo una copia de tu settings.json.', btn('hooks', 'Agregar hooks'));
  if (hooks === 'old') h += card('Hay hooks de una versión anterior de Pip. Los reemplazo por los nuevos (un script de Node, sin depender de Git Bash) y dejo una copia de tu settings.json.', btn('hooks', 'Actualizar hooks'));
  if (hooks === 'err') h += card('No pude leer <code>~/.claude/settings.json</code>. Revisá que sea JSON válido y volvé a abrir Pip.', '');
  if (hooks !== 'off' && hooks !== 'err' && !nodeOk) h += card('No encuentro <code>node</code> en el PATH: los hooks lo necesitan para anotar la actividad. Instalá Node.js y reiniciá Claude Code.', '');
  // Codex: solo si está instalado ('none' = no hay ~/.codex).
  if (codexHooks === 'off') h += card('Codex también puede avisarle a Pip. Sumo hooks a <code>~/.codex/hooks.json</code> (antes guardo una copia). Después Codex te pide aprobarlos.', btn('cxhooks', 'Conectar Codex'));
  if (codexHooks === 'old') h += card('Los hooks de Pip en <code>~/.codex/hooks.json</code> son de una versión anterior. Los reemplazo y dejo una copia; después Codex te pide aprobarlos de nuevo.', btn('cxhooks', 'Actualizar hooks de Codex'));
  if (codexHooks === 'err') h += card('No pude leer <code>~/.codex/hooks.json</code>. Revisá que sea JSON válido y volvé a abrir Pip.', '');
  // Codex saltea los hooks nuevos hasta que los apruebes; mientras no llegue nada de Codex, lo recordamos.
  if (codexHooks === 'on' && !sawCodex) h += card('Todavía no llegó nada de Codex. Codex no corre hooks nuevos hasta que los aprobás: <code>/hooks</code> en la terminal, o <b>Settings › Hooks</b> en la app. Después arrancá una sesión nueva.', '');
  return h;
}
// Pie: una pista y un único botón "Opciones" que despliega el menú.
function footHTML() {
  const nDone = visible().filter(s => view(s).st === 'done').length;
  const items = [];
  if (nDone) items.push(['cleardone', `Quitar terminadas (${nDone})`]);
  items.push(['mini', 'Achicar a la mascota'], ['hide', 'Ocultar Pip']);
  const danger = [];
  if (hooks === 'on' || hooks === 'old') danger.push(['unhooks', 'Desconectar Claude Code']);
  if (codexHooks === 'on' || codexHooks === 'old') danger.push(['uncxhooks', 'Desconectar Codex']);
  const item = ([a, t], cls = '') => `<button role="menuitem" class="mi${cls}" data-act="${a}">${esc(t)}</button>`;
  let h = `<span class="fhint">Tocá un agente para ver sus tareas.</span>
    <button class="optbtn" data-act="menu" aria-haspopup="menu" aria-expanded="${menuOpen}" aria-controls="optmenu">Opciones<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 6l4 4 4-4" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round"/></svg></button>`;
  if (menuOpen) {
    h += `<div class="menu" id="optmenu" role="menu" aria-label="Opciones">${items.map(i => item(i)).join('')}`;
    if (danger.length) h += `<div class="msep" role="separator"></div>${danger.map(i => item(i, ' warn')).join('')}`;
    h += '</div>';
  }
  return h;
}
function render() {
  const list = visible().sort((a, b) => rank(a) - rank(b) || b.last - a.last);
  main = list[0] || null; const v = main && view(main);
  if (detailId && (!sessions.has(detailId) || dismissed.has(detailId))) detailId = null;
  set('pipBox', pix(v ? v.st : 'idle'));
  $('pill').style.setProperty('--c', v ? ST[v.st][1] : 'var(--idle)');
  $('mTitle').textContent = v ? v.title : 'Sin agentes activos';
  $('mSub').textContent = v ? (v.proj && v.proj !== v.title ? v.proj + ' · ' : '') + v.sub : codexHooks === 'on' ? 'Arrancá una sesión en Claude Code o Codex' : 'Arrancá una sesión en Claude Code';
  const mb = $('mBar'); mb.classList.toggle('ind', !!v && v.p == null && v.st === 'working'); mb.firstChild.style.setProperty('--p', v && v.p != null ? Math.round(v.p * 100) + '%' : '0%');
  const att = list.filter(s => { const x = view(s).st; return x === 'question' || x === 'permission'; }).length;
  $('count').textContent = list.length; $('tog').classList.toggle('att', att > 0); $('tog').setAttribute('aria-expanded', open);
  if (!open || detailId) menuOpen = false;
  $('panel').hidden = !open;
  set('setup', setupHTML());
  const d = detailId && sessions.get(detailId);
  set('detail', d ? detailHTML(d) : '');
  set('list', d ? '' : list.length ? list.map(row).join('') : '<li class="empty">Cuando arranques un agente, aparece acá.</li>');
  set('foot', d ? '' : footHTML()); $('foot').hidden = !!d;
  if (att !== lastAtt) { lastAtt = att; pip.attention(att); }
  fit();
}
// Ajusta la ventana al contenido. En mini también achica el ancho: si no, el área
// transparente de la ventana seguiría tapando los clics a lo que hay debajo.
function fit() {
  requestAnimationFrame(() => {
    const pillH = $('pill').getBoundingClientRect().height;
    document.documentElement.style.setProperty('--maxp', Math.max(120, maxH - pillH - 16 - 6) + 'px');
    const r = $('widget').getBoundingClientRect();
    const h = Math.ceil(r.height) + 16, w = mini ? Math.ceil(r.width) + 16 : 0;
    if (h !== lastH || w !== lastW) { lastH = h; lastW = w; pip.resize(h, w || undefined); }
  });
}
function setMini(on, save = true) {
  mini = !!on;
  if (mini) { open = false; detailId = null; }
  document.body.classList.toggle('mini', mini);
  $('pipBtn').setAttribute('aria-label', mini ? 'Agrandar Pip' : 'Achicar Pip');
  $('pipBtn').title = mini ? 'Agrandar' : 'Achicar';
  if (save) store.set('pip.mini', mini);
  lastH = 0; render();
}
function showDetail(s) { if (!s) return; if (mini) setMini(false); s.seen = true; open = true; detailId = s.id; render(); }
async function openSession(s) {
  if (!s) return; s.seen = true; render();
  const app = s.src === 'codex' ? 'codex' : 'claude';
  const r = await pip.focusApp(app);
  say(r.ok ? `Buscá «${clean(s.title || proj(s), 50)}» en la barra lateral de ${APP[app]}.` : r.msg);
}
async function act(a, el) {
  if (a === 'menu') {
    menuOpen = !menuOpen; render();
    if (menuOpen) { const f = document.querySelector('#optmenu .mi'); if (f) f.focus(); }
    return;
  }
  menuOpen = false;   // cualquier opción elegida cierra el menú
  try {
    if (a === 'back') detailId = null;
    else if (a === 'hide') pip.hide();
    else if (a === 'mini') { setMini(true); return; }
    else if (a === 'cleardone') { dismiss(visible().filter(s => view(s).st === 'done').map(s => s.id)); return; }
    else if (a === 'hooks' || a === 'unhooks') {
      if (el) el.disabled = true;
      const r = await pip.setHooks(a === 'hooks');
      if (!r.ok) say('Algo falló: ' + r.msg);
      else say(a === 'hooks' ? 'Listo. Las sesiones nuevas de Claude Code ya avisan a Pip.' : 'Saqué los hooks de Pip. El resto de tu settings.json quedó igual.');
    } else if (a === 'cxhooks' || a === 'uncxhooks') {
      if (el) el.disabled = true;
      const r = await pip.setHooks(a === 'cxhooks', 'codex');
      if (!r.ok) say('Algo falló: ' + r.msg);
      else say(a === 'cxhooks' ? 'Listo. Ahora aprobalos en Codex (/hooks o Settings › Hooks) y arrancá una sesión nueva.' : 'Saqué los hooks de Pip de Codex. El resto de hooks.json quedó igual.');
    }
  } catch (e) { say('Algo falló: ' + e.message); }
  render();
}

/* ---------- conexión con main ---------- */
pip.onState(st => {
  const was = hooks, wasCx = codexHooks;
  hooks = st.hooks; codexHooks = st.codexHooks || 'none'; nodeOk = st.nodeOk; maxH = st.maxH || maxH;
  if ((was !== hooks && hooks !== 'on') || (wasCx !== codexHooks && ['old', 'err'].includes(codexHooks))) open = true;
  lastH = 0; render();
});
pip.onEvents(({ text, live, reset }) => {
  if (reset) { sessions = new Map(); pend = ''; }
  feed(text, live);
  if (reset) prune();
  render();
});
pip.onFocusSession(id => showDetail(sessions.get(id)));

// La mascota achica y agranda; el texto de al lado abre el agente principal.
$('pipBtn').onclick = () => setMini(!mini);
$('closeBtn').onclick = () => pip.hide();   // como "Ocultar Pip": vuelve desde la bandeja
$('mainBtn').onclick = () => {
  if (!main) { open = !open; detailId = null; render(); }
  else if (open && detailId === main.id) { open = false; detailId = null; render(); }
  else showDetail(main);
};
$('tog').onclick = () => { open = !open; detailId = null; render(); };
$('panel').onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.dismiss) dismiss([b.dataset.dismiss]);
  else if (b.dataset.id) showDetail(sessions.get(b.dataset.id));
  else if (b.dataset.go) openSession(sessions.get(b.dataset.go));
  else if (b.dataset.act) act(b.dataset.act, b);
};
$('pill').addEventListener('animationend', () => $('pill').classList.remove('ping'));
// Menú de Opciones: Escape lo cierra y devuelve el foco; flechas recorren los ítems;
// un clic fuera del menú lo cierra.
document.addEventListener('keydown', e => {
  if (!menuOpen) return;
  const its = [...document.querySelectorAll('#optmenu .mi')], i = its.indexOf(document.activeElement);
  if (e.key === 'Escape') { menuOpen = false; render(); const b = document.querySelector('.optbtn'); if (b) b.focus(); }
  else if (e.key === 'ArrowDown' && its.length) { e.preventDefault(); its[(i + 1) % its.length].focus(); }
  else if (e.key === 'ArrowUp' && its.length) { e.preventDefault(); its[(i - 1 + its.length) % its.length].focus(); }
});
document.addEventListener('mousedown', e => {
  if (menuOpen && !e.target.closest('#optmenu, .optbtn')) { menuOpen = false; render(); }
});
{ const d = store.get('pip.dismissed', []);
  if (Array.isArray(d)) dismissed = new Map(d.filter(p => Array.isArray(p) && typeof p[0] === 'string' && Number.isFinite(p[1]))); }
if (store.get('pip.mini', false) === true) setMini(true, false);
render();
pip.ready();
if (document.fonts) document.fonts.ready.then(() => { lastH = 0; fit(); });
setInterval(render, 1000);
}
