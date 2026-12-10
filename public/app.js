import { t, LANG_OPTIONS, getLang, setLang, setForceCa } from './i18n.js';
import { FAMILY } from './i18n-family.js';
import { FR } from './i18n-family-fr.js';
import { EN } from './i18n-family-en.js';

/** Text traduït amb els percentatges de descompte actuals (en lloc del 10% escrit a mà). */
const tPct = (text, ...vals) => {
  let i = 0;
  return t(text).replace(/\d+(?=[  ]?%)/g, (n) => (i < vals.length ? String(vals[i++]) : n));
};
const pctMono = () => state.catalog?.discounts?.monoparental_percent ?? 10;
const pctGerma = () => state.catalog?.discounts?.germans_percent ?? 10;
setLang(getLang());
// SPA sense dependències. Cap innerHTML: tot el contingut dinàmic es crea amb nodes DOM (anti-XSS).

const state = { user: null, catalog: null, providers: {} };
const $app = document.getElementById('app');

const PROVINCES = ['Àlaba', 'Albacete', 'Alacant', 'Almeria', 'Àvila', 'Badajoz', 'Illes Balears', 'Barcelona', 'Burgos', 'Càceres', 'Cadis', 'Castelló', 'Ciudad Real', 'Còrdova', 'A Corunya', 'Conca', 'Girona', 'Granada', 'Guadalajara', 'Guipúscoa', 'Huelva', 'Osca', 'Jaén', 'La Rioja', 'Las Palmas', 'Lleó', 'Lleida', 'Lugo', 'Madrid', 'Màlaga', 'Múrcia', 'Navarra', 'Ourense', 'Astúries', 'Palència', 'Pontevedra', 'Salamanca', 'Santa Cruz de Tenerife', 'Cantàbria', 'Segòvia', 'Sevilla', 'Sòria', 'Tarragona', 'Terol', 'Toledo', 'València', 'Valladolid', 'Biscaia', 'Zamora', 'Saragossa', 'Ceuta', 'Melilla', 'Fora d\'Espanya'];
const HOW_KNOWN = ['Web de RocRoi', 'Xarxes socials', 'Amics o família', 'Escola', 'Ja hi havíem participat', 'Altres'];
const STEPS = ['Tutor/a', 'Participant', 'Logística', 'Documents', 'Resum i enviament', 'Contractació'];
const CONTRACT_LABEL = { sense_pressupost: ['Sense pressupost', 'grey'], pressupost_emes: ['Pressupost emès', 'warn'], pendent_pagament: ['Pendent de pagament', 'warn'], pagat: ['Pagat · pendent d\'alta', 'ok'], rebut_emes: ['Alta confirmada · factura emesa', 'ok'] };
const contractChip = (s) => { const [l, c] = CONTRACT_LABEL[s] ?? [s, 'grey']; return chip(t(l), c); };
const STATUS_LABEL = { pendent: 'Pendent', pujat: 'Pujat', validat: 'Validat', caducat: 'Caducat' };
const STATUS_CLASS = { pendent: 'grey', pujat: 'warn', validat: 'ok', caducat: 'bad' };
const DOC_SHORT = { identitat_infant: 'DNI/identitat', cat_salut: 'CatSalut', monoparental: 'Monoparental' };

// ---------------------------------------------------------------- utilitats DOM
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v === undefined || v === null || v === false || (k === 'style' && v === '')) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (['value', 'checked', 'disabled', 'selected'].includes(k)) el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  append(el, kids);
  return el;
}
function append(el, kids) {
  for (const k of kids.flat(Infinity)) {
    if (k === null || k === undefined || k === false) continue;
    el.append(k instanceof Node ? k : document.createTextNode(String(k)));
  }
}
const fmtEur = (n) => new Intl.NumberFormat('ca-ES', { style: 'currency', currency: 'EUR' }).format(n ?? 0);
const fmtDate = (iso) => (iso ? new Date(iso + 'T00:00:00').toLocaleDateString('ca-ES') : '');
const fmtDateTime = (iso) => (iso ? new Date(iso).toLocaleString('ca-ES') : '');
const fmtSize = (b) => (b > 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB');
const weekLabel = (id) => state.catalog.weeks.find((w) => w.id === id)?.label ?? id;
const getPath = (o, p) => p.split('.').reduce((a, k) => a?.[k], o);
const setPath = (o, p, v) => {
  const ks = p.split('.');
  const last = ks.pop();
  ks.reduce((a, k) => a[k], o)[last] = v;
};
const chip = (text, cls) => h('span', { class: `chip ${cls}` }, text);

/** Converteix "K02=LUCAS" (una per línia) en { K02: 'LUCAS' }; accepta també "K02: LUCAS". */
function parseMonitorsFront(text) {
  const out = {};
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const m = line.match(/^\s*([^=:]+?)\s*[=:]\s*(.+?)\s*$/);
    if (m) out[m[1]] = m[2];
  }
  return out;
}


let toastTimer;
function toast(msg, bad = false) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.className = `toast show${bad ? ' bad' : ''}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.className = 'toast'), bad ? 6000 : 2800);
}

class ApiError extends Error {
  constructor(status, err) {
    super(t(err?.message ?? 'Error de xarxa'));
    this.status = status;
    this.code = err?.code;
    this.details = err?.details;
  }
}
async function api(method, url, body) {
  const opts = { method, headers: { 'X-Requested-With': 'fetch', 'X-Lang': getLang() }, credentials: 'same-origin' };
  if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(url, opts);
  const data = (res.headers.get('content-type') ?? '').includes('json') ? await res.json() : null;
  if (!res.ok) {
    if (res.status === 401 && state.user) {
      state.user = null;
      location.hash = '#/login';
    }
    throw new ApiError(res.status, data?.error);
  }
  return data;
}
const go = (hash) => {
  if (location.hash === hash) render();
  else location.hash = hash;
};

// ---------------------------------------------------------------- disseny general
function layout(content, { wide = false } = {}) {
  const u = state.user;
  const links = !u ? [] : u.role === 'admin' ? [['#/admin', t(t('Inscripcions'))], ['#/admin/tarifes', t('Tarifes i configuració')], ['#/admin/codis', 'Codis de descompte'], ['#/admin/places', 'Places per setmana'], ['#/admin/audit', t('Auditoria')]] : [['#/', t(t('Les meves inscripcions'))], ['#/account', t('El meu compte')]];
  const hash = (location.hash || '#/').split('?')[0];
  const activeHref = links.map(([href]) => href).filter((href) => hash === href || (href !== '#/' && hash.startsWith(href + '/'))).sort((x, y) => y.length - x.length)[0] ?? (hash.startsWith('#/i/') ? '#/' : null);
  const hero = !u && /^#\/(login|register|forgot|reset)/.test(hash)
    ? h('section', { class: 'hero' }, h('span', { class: 'tag' }, t(t('Inscripcions obertes'))), h('h1', {}, t('Casals d\'estiu RocRoi')), h('p', {}, t('Natura, aventura i diversió. Inscriu-te en pocs passos.')))
    : null;
  return h('div', {},
    h('header', { class: 'top' },
      h('a', { class: 'brand', href: u?.role === 'admin' ? '#/admin' : '#/' }, brandLogo(), t(t('Casals d\'estiu'))),
      h('nav', {}, links.map(([href, label]) => h('a', { href, class: href === activeHref ? 'active' : '' }, label))),
      u && h('span', { class: 'who' }, u.email, u.role === 'admin' ? ' (admin)' : ''),
      h('select', { class: 'lang-sel', 'aria-label': t(t('Idioma')), onchange: (e) => { setLang(e.target.value); render(); } },
        LANG_OPTIONS.map(([c, label]) => h('option', { value: c, selected: c === getLang() }, label))),
      u && h('button', { class: 'secondary small', onclick: logout }, t(t('Surt')))),
    hero,
    h('main', { class: wide ? 'wide' : '' }, content));
}
// Logo opcional: si existeix public/brand/logo.svg (o logo.png) es mostra davant del text.
function brandLogo() {
  const img = h('img', { class: 'logo', alt: '', hidden: true });
  const tryNext = (srcs) => {
    if (!srcs.length) return;
    const probe = new Image();
    probe.onload = () => { img.src = srcs[0]; img.hidden = false; };
    probe.onerror = () => tryNext(srcs.slice(1));
    probe.src = srcs[0];
  };
  tryNext(['/brand/logo.svg', '/brand/logo.png']);
  return img;
}
async function logout() {
  try { await api('POST', '/api/auth/logout', {}); } catch { /* ja no hi ha sessió */ }
  state.user = null;
  go('#/login');
}
function mount(node) {
  $app.replaceChildren(node);
  window.scrollTo(0, 0);
}

// ---------------------------------------------------------------- camps de formulari
function fieldWrap(ctx, path, label, req, control, hint) {
  const err = ctx.errors[path];
  return h('label', { class: 'field' + (err ? ' err' : '') }, label, req ? h('span', { class: 'req' }, ' *') : null, control, hint ? h('div', { class: 'hint' }, hint) : null, err ? h('div', { class: 'errmsg' }, err) : null);
}
function fText(ctx, path, label, { type = 'text', req = false, hint, maxlength, autocomplete, disabled, list } = {}) {
  const input = h('input', {
    type, value: getPath(ctx.rec, path) ?? '', maxlength, autocomplete, disabled, list,
    oninput: (e) => { setPath(ctx.rec, path, e.target.value); ctx.changed(); },
  });
  return fieldWrap(ctx, path, label, req, input, hint);
}
function fArea(ctx, path, label, { req = false, hint } = {}) {
  const ta = h('textarea', { maxlength: 2000, oninput: (e) => { setPath(ctx.rec, path, e.target.value); ctx.changed(); } });
  ta.value = getPath(ctx.rec, path) ?? '';
  return fieldWrap(ctx, path, label, req, ta, hint);
}
function fSelect(ctx, path, label, options, { req = false, hint, rerender = false } = {}) {
  const cur = getPath(ctx.rec, path) ?? '';
  const sel = h('select', { onchange: (e) => { setPath(ctx.rec, path, e.target.value); ctx.changed(); if (rerender) ctx.rerender(); } },
    h('option', { value: '' }, '—'),
    options.map((o) => h('option', { value: Array.isArray(o) ? o[0] : o, selected: (Array.isArray(o) ? o[0] : o) === cur }, Array.isArray(o) ? o[1] : o)));
  return fieldWrap(ctx, path, label, req, sel, hint);
}
/** Dies de la setmana amb acollida: es poden marcar un a un o tots de cop. */
const DIES_ACOLLIDA = [['DLL', 'Dilluns'], ['DM', 'Dimarts'], ['DX', 'Dimecres'], ['DJ', 'Dijous'], ['DV', 'Divendres']];
function fAcollida(ctx) {
  const l = ctx.rec.logistics;
  if (!Array.isArray(l.acollida_dies)) l.acollida_dies = l.servei_acollida === true ? DIES_ACOLLIDA.map(([c]) => c) : [];
  const dies = l.acollida_dies;
  const tots = dies.length === DIES_ACOLLIDA.length;
  const setDies = (codes) => {
    l.acollida_dies = DIES_ACOLLIDA.map(([c]) => c).filter((c) => codes.includes(c));
    ctx.changed();
    ctx.rerender();
  };
  return h('fieldset', { class: 'fieldset' },
    h('legend', {}, t('Servei d\'acollida?')),
    h('p', { class: 'hint' }, t('Opció d\'acollida de 8h a 9h totalment gratuïta.')),
    h('p', { class: 'hint' }, t('Marqueu els dies en què voleu l\'acollida (o tots).')),
    h('div', { class: 'row tight' },
      h('button', { class: 'secondary small', type: 'button', onclick: () => setDies(tots ? [] : DIES_ACOLLIDA.map(([c]) => c)) },
        tots ? t('Desmarca tots') : t('Tots els dies'))),
    h('div', { class: 'row tight' }, DIES_ACOLLIDA.map(([code, label]) => h('label', {},
      h('input', { type: 'checkbox', checked: dies.includes(code), onchange: (e) => {
        const set = new Set(dies);
        if (e.target.checked) set.add(code); else set.delete(code);
        setDies([...set]);
      } }),
      ' ' + t(label)))));
}

function fYesNo(ctx, path, label, { req = true, hint, onchange } = {}) {
  const cur = getPath(ctx.rec, path);
  const err = ctx.errors[path];
  const radio = (val, text) =>
    h('label', {}, h('input', {
      type: 'radio', name: `${ctx.uid}-${path}`, checked: cur === val,
      onchange: () => { setPath(ctx.rec, path, val); ctx.changed(); onchange ? onchange(val) : ctx.rerender(); },
    }), text);
  return h('fieldset', { class: 'fieldset' + (err ? ' err' : '') },
    h('legend', {}, label, req ? h('span', { class: 'req' }, ' *') : null),
    h('div', { class: 'choices' }, radio(true, 'Sí'), radio(false, 'No')),
    hint ? h('div', { class: 'hint' }, hint) : null,
    err ? h('div', { class: 'errmsg' }, err) : null);
}
function fWeeks(ctx, path, label, { req = false, hint, perWeekType = false, exclude = [], bucketKey = null } = {}) {
  const cat = state.catalog;
  const err = ctx.errors[path];
  const arr = getPath(ctx.rec, path) ?? [];
  const toggle = (id, on) => {
    const set = new Set(getPath(ctx.rec, path));
    on ? set.add(id) : set.delete(id);
    setPath(ctx.rec, path, cat.weeks.map((w) => w.id).filter((x) => set.has(x)));
    ctx.changed();
    ctx.rerender();
  };
  const DIES_KEYS = ['DLL', 'DM', 'DX', 'DJ', 'DV'];
  const DIES_LBL = { DLL: 'Dl', DM: 'Dt', DX: 'Dc', DJ: 'Dj', DV: 'Dv' };
  // dies d'assistència d'una setmana de matí (5 per defecte); el preu setmanal és el percentatge d'aquests dies
  const diesPicker = (w) => {
    const cal = ctx.rec.calendar;
    const cur = cal.dies_setmana?.[w.id] ?? DIES_KEYS;
    const pct = (cat.dies_pct ?? {})[cur.length];
    const setDies = (dies) => {
      cal.dies_setmana = cal.dies_setmana ?? {};
      if (dies.length === 5) delete cal.dies_setmana[w.id];
      else cal.dies_setmana[w.id] = dies;
      ctx.changed();
      ctx.rerender();
    };
    return h('div', { class: 'row tight small dies-picker' }, h('span', { class: 'muted' }, t('Dies que hi assisteix: ')),
      DIES_KEYS.map((d) => h('label', { class: 'inline' }, h('input', { type: 'checkbox', checked: cur.includes(d), onchange: (e) => {
        const next = e.target.checked ? [...cur, d] : cur.filter((x) => x !== d);
        setDies(DIES_KEYS.filter((x) => next.includes(x)));
      } }), t(DIES_LBL[d]))),
      cur.length ? h('span', { class: 'muted small' }, ` ${pct ?? ''}${pct !== undefined ? t('% del preu setmanal') : ''}`) : h('span', { class: 'errmsg' }, t('Cal almenys un dia')));
  };
  const rows = cat.weeks.filter((w) => !exclude.includes(w.id)).map((w) => {
    const on = arr.includes(w.id);
    const bloquejada = w.tancada && !ctx.isAdmin;
    const info = bucketKey && w.places ? w.places[bucketKey(w)] : null;
    const hasMax = !!info && info.max !== null && info.max !== undefined;
    const plena = hasMax && info.ocupades >= info.max && !on;
    const desactivada = bloquejada || (plena && !ctx.isAdmin);
    const lliures = hasMax ? Math.max(0, info.max - info.ocupades) : null;
    const lab = h('label', { class: desactivada ? 'muted' : '' },
      h('input', { type: 'checkbox', checked: on, disabled: desactivada, onchange: (e) => toggle(w.id, e.target.checked) }),
      w.label, bloquejada ? t(' (tancada)') : plena ? t(' (plena)') : lliures !== null && !ctx.isAdmin ? ` (${lliures} ${t('places lliures')})` : '',
      perWeekType && on ? h('select', {
        title: 'Tipus de casal per a aquesta setmana',
        onchange: (e) => {
          const m = ctx.rec.calendar.tipus_per_setmana;
          e.target.value ? (m[w.id] = e.target.value) : delete m[w.id];
          ctx.changed();
        },
      }, h('option', { value: '' }, '(el general)'), cat.casal_types.map((t) => h('option', { value: t, selected: ctx.rec.calendar.tipus_per_setmana[w.id] === t }, t))) : null);
    return perWeekType && on ? h('div', { class: 'week-item' }, lab, diesPicker(w)) : lab;
  });
  return h('fieldset', { class: 'fieldset' + (err ? ' err' : '') },
    h('legend', {}, label, req ? h('span', { class: 'req' }, ' *') : null),
    h('div', { class: 'weeks' }, rows),
    hint ? h('div', { class: 'hint' }, hint) : null,
    err ? h('div', { class: 'errmsg' }, err) : null);
}
function fCheck(ctx, key, content, { req = false } = {}) {
  const err = ctx.errors[`consents.${key}`];
  return h('div', { class: 'field' + (err ? ' err' : '') },
    h('div', { class: 'choices' }, h('label', {},
      h('input', { type: 'checkbox', checked: ctx.consentVals[key] === true, onchange: (e) => { ctx.consentVals[key] = e.target.checked; ctx.changed(); } }),
      h('span', {}, content, req ? h('span', { class: 'req' }, ' *') : null))),
    err ? h('div', { class: 'errmsg' }, err) : null);
}

// ---------------------------------------------------------------- context del formulari + desat automàtic
let uidCounter = 0;
function makeCtx(rec, { isAdmin = false } = {}) {
  const ctx = {
    rec, isAdmin, errors: {}, uid: `f${++uidCounter}`, version: 0, dirty: false, inflight: false, again: false, timer: null,
    consentVals: Object.fromEntries(['accepta_privacitat', 'accepta_salut', 'accepta_newsletter'].map((k) => [k, rec.consents?.[k]?.value ?? null])),
    ecoBoxes: [],
    saveEl: h('span', { class: 'savestate' }, ''),
    rerender: () => {},
  };
  const setStatus = (t, bad = false) => { ctx.saveEl.textContent = t; ctx.saveEl.className = 'savestate' + (bad ? ' err' : ''); };
  ctx.changed = () => {
    ctx.version++;
    ctx.dirty = true;
    setStatus(t('Canvis pendents de desar…'));
    clearTimeout(ctx.timer);
    ctx.timer = setTimeout(save, 900);
  };
  const buildPatch = () => {
    const r = ctx.rec;
    const body = { tutor: r.tutor, participant: r.participant, logistics: r.logistics, calendar: r.calendar, es_familia_monoparental: r.es_familia_monoparental, factura_solicitada: r.factura_solicitada === true };
    if (!isAdmin) body.consents = ctx.consentVals;
    return body;
  };
  ctx.applyServer = (srv, sentVersion) => {
    for (const k of ['economy', 'docs', 'doc_status', 'required_docs', 'docs_completa', 'docs_caducats', 'pagaments', 'admin', 'status', 'contract', 'consents', 'updated_at', 'submitted_at'])
      ctx.rec[k] = srv[k];
    // només se sobreescriu el formulari local si no hi ha canvis pendents d'enviar
    const safe = sentVersion === undefined ? !ctx.dirty && !ctx.inflight : sentVersion === ctx.version;
    if (safe) {
      let changed = false;
      for (const sec of ['tutor', 'participant', 'logistics', 'calendar', 'es_familia_monoparental', 'factura_solicitada']) {
        if (JSON.stringify(ctx.rec[sec]) !== JSON.stringify(srv[sec])) { ctx.rec[sec] = srv[sec]; changed = true; }
      }
      if (changed) ctx.rerender();
    }
    ctx.refreshEco();
  };
  ctx.refreshEco = () => {
    ctx.ecoBoxes = ctx.ecoBoxes.filter((b) => b.isConnected);
    for (const b of ctx.ecoBoxes) b.replaceChildren(...econContent(ctx.rec.economy));
  };
  async function save() {
    if (ctx.inflight) { ctx.again = true; return; }
    clearTimeout(ctx.timer);
    ctx.inflight = true;
    const sent = ctx.version;
    setStatus(t('Desant…'));
    try {
      const { inscription } = await api('PATCH', `/api/inscriptions/${ctx.rec.id}`, buildPatch());
      ctx.dirty = sent !== ctx.version;
      ctx.applyServer(inscription, sent);
      setStatus(`${t('Desat ✓ ')}${new Date().toLocaleTimeString('ca-ES', { hour: '2-digit', minute: '2-digit' })}`);
    } catch (e) {
      setStatus(`${t("No s'ha pogut desar: ")}${e.message}`, true);
      if (e.details?.errors) { ctx.errors = e.details.errors; ctx.rerender(); }
    } finally {
      ctx.inflight = false;
      if (ctx.again) { ctx.again = false; save(); }
    }
  }
  ctx.flush = async () => {
    if (ctx.dirty || ctx.inflight) {
      clearTimeout(ctx.timer);
      while (ctx.inflight) await new Promise((r) => setTimeout(r, 50));
      if (ctx.dirty) await save();
      while (ctx.inflight) await new Promise((r) => setTimeout(r, 50));
    }
  };
  ctx.reload = async () => {
    const { inscription } = await api('GET', `/api/inscriptions/${ctx.rec.id}`);
    ctx.applyServer(inscription);
  };
  return ctx;
}

function econContent(e) {
  const row = (l, v, cls = '') => [h('div', { class: cls }, l), h('div', { class: `num ${cls}` }, fmtEur(v))];
  return [
    h('div', { class: 'econ' },
      row(t('Matins'), e.suma_matins), row(t('Tardes'), e.suma_tardes), row(t('Dinars'), e.suma_dinars),
      e.suma_extres ? row(t('Extres'), e.suma_extres) : null,
      e.descompte_tot_dia ? row(t('Descompte «tot el dia»'), -e.descompte_tot_dia) : null,
      e.dte_percentatge ? row(`${t('Descompte (')}${e.dte_percentatge}%)`, -e.descompte) : null,
      row(t('Total'), e.valor_total, 'total'), row(t('Pagat'), e.imports_pagats), row(t('Pendent de pagament'), e.pendent_de_pagament, 'pend')),
    e.tarifa_label ? h('div', { class: 'muted small' }, `Tarifa aplicada: ${e.tarifa_label}`, e.congelat ? t(' (fixada en acceptar el pressupost)') : e.tarifa_until ? ` (fins al ${fmtDate(e.tarifa_until)})` : '', e.tarifa_manual ? t(' · assignada per l\'organització') : '') : null,
    e.tarifes_pendents ? h('div', { class: 'note' }, t('Hi ha setmanes o tipus de casal sense tarifa configurada (p. ex. Summer Camp): l\'import mostrat no els inclou. L\'organització els haurà de confirmar.')) : null,
    e.baixes?.dies ? h('div', { class: 'note info' },
      h('strong', {}, `${t('Baixes de dies')} (${e.baixes.dies})`),
      h('div', { class: 'small' }, `${t('Penalització')}: ${fmtEur(e.baixes.penalitzacio)}`, e.retornable ? ` · ${t('Import a retornar')}: ${fmtEur(e.retornable)}` : ''),
      h('table', { class: 'grid' },
        h('thead', {}, h('tr', {}, [t('Dia'), t('Retorn'), t('Es retorna'), t('Es deu')].map((x) => h('th', {}, x)))),
        h('tbody', {}, (e.baixes.detall ?? []).map((b) => h('tr', {}, h('td', {}, fmtDate(b.date)), h('td', {}, `${b.pct}%`), h('td', { class: 'num' }, fmtEur(b.refund)), h('td', { class: 'num' }, fmtEur(b.penalty))))))) : null,
  ];
}
function econBox(ctx) {
  const box = h('div', {}, econContent(ctx.rec.economy));
  ctx.ecoBoxes.push(box);
  return box;
}

// ---------------------------------------------------------------- passos del formulari (compartits pare / admin)
function stepTutor(ctx) {
  const datalistId = `${ctx.uid}-how`;
  return h('div', {},
    h('div', { class: 'row' }, fText(ctx, 'tutor.tutor_nom', t('Nom'), { req: true, autocomplete: 'given-name' }), fText(ctx, 'tutor.tutor_cognoms', t('Cognoms'), { req: true, autocomplete: 'family-name' })),
    h('div', { class: 'row' }, fText(ctx, 'tutor.telefon_1', t('Telèfon'), { type: 'tel', req: true, autocomplete: 'tel' }), fText(ctx, 'tutor.telefon_2', t('Telèfon 2 (opcional)'), { type: 'tel' })),
    fText(ctx, 'tutor.email', t('Correu electrònic'), { type: 'email', req: true, disabled: !ctx.isAdmin, hint: ctx.isAdmin ? '' : t('Vinculat al teu compte.') }),
    fText(ctx, 'tutor.adreca_carrer', t('Adreça (carrer i número)'), { req: true, autocomplete: 'address-line1' }),
    fText(ctx, 'tutor.adreca_linia_2', t('Adreça, línia 2 (opcional)'), { autocomplete: 'address-line2' }),
    h('div', { class: 'row' },
      fText(ctx, 'tutor.adreca_ciutat', t('Ciutat'), { req: true, autocomplete: 'address-level2' }),
      fText(ctx, 'tutor.adreca_codi_postal', t('Codi postal'), { req: true, maxlength: 5, autocomplete: 'postal-code' }),
      fSelect(ctx, 'tutor.adreca_provincia', t('Província'), PROVINCES, { req: true })),
    fText(ctx, 'participant.tutor_nif', t('NIF / DNI del tutor (per a la factura, opcional)'), { autocomplete: 'off', hint: t('Si el deixes en blanc, la factura anirà només amb el teu nom i adreça.') }),
    h('datalist', { id: datalistId }, HOW_KNOWN.map((o) => h('option', { value: o }, t(o)))),
    fText(ctx, 'tutor.com_ens_has_conegut', t('Com ens has conegut?'), { list: datalistId }));
}

function stepParticipant(ctx) {
  const p = ctx.rec.participant;
  return h('div', {},
    h('div', { class: 'row' }, fText(ctx, 'participant.infant_nom', t('Nom de l\'infant / jove'), { req: true }), fText(ctx, 'participant.infant_cognoms', t('Cognoms'), { req: true })),
    h('div', { class: 'row' },
      fText(ctx, 'participant.data_naixement', t('Data de naixement'), { type: 'date', req: true }),
      fSelect(ctx, 'participant.sexe', t('Sexe'), Object.entries(SEXE_LABEL).map(([k, v]) => [k, t(v)]), { req: true })),
    h('div', { class: 'row' },
      fSelect(ctx, 'participant.talla_samarreta', t('Talla de samarreta'), state.catalog.shirt_sizes, { req: true })),
    h('div', { class: 'row' },
      fText(ctx, 'participant.dni_nie', t('DNI / NIE'), { hint: `${t('Obligatori a partir de ')}${state.catalog.min_age_dni_required}${t(' anys.')}`, maxlength: 12 }),
      fText(ctx, 'participant.num_cat_salut', t('Número de targeta CatSalut'), { req: true })),
    fText(ctx, 'participant.escola_i_curs', t('Escola i curs'), { req: true }),
    fYesNo(ctx, 'participant.te_malaltia', t('Alguna malaltia a informar als monitors del casal?')),
    p.te_malaltia === true ? fArea(ctx, 'participant.malaltia_detall', t('Indica la malaltia, al·lèrgia o tractament'), { req: true }) : null,
    h('div', { class: 'row' },
      fYesNo(ctx, 'participant.cartilla_vacunacio_dia', t('Té la cartilla de vacunació al dia?')),
      fYesNo(ctx, 'participant.sap_nedar', t('Sap nedar?')),
      fYesNo(ctx, 'participant.apte_esport', t('És apte per fer esport?'))),
    fYesNo(ctx, 'participant.vens_amb_amics', t('Ve amb amics?'), { req: false }),
    p.vens_amb_amics === true ? amicsEditor(ctx) : null,
    fYesNo(ctx, 'participant.ve_amb_grup', t('Ve amb un grup?'), { req: false }),
    p.ve_amb_grup === true ? [
      fText(ctx, 'participant.nom_grup', t('Nom del grup'), { req: true }),
      h('div', { class: 'note info' }, t('Es farà tot el possible per agrupar els infants que vinguin amb grup però no es pot garantitzar al 100% degut a la situació actual.')),
    ] : null);
}

function amicsEditor(ctx) {
  const p = ctx.rec.participant;
  if (!Array.isArray(p.amics) || !p.amics.length) p.amics = [{ nom: '', cognoms: '' }];
  const rows = p.amics;
  const err = ctx.errors['participant.amics'];
  const cell = (i, key, ph) => h('input', { type: 'text', placeholder: ph, value: rows[i][key] ?? '', maxlength: 150, oninput: (e) => { rows[i][key] = e.target.value; ctx.changed(); } });
  return h('div', { class: 'fieldset' + (err ? ' err' : '') },
    h('h3', {}, t('Amics que vénen al casal')),
    rows.map((_, i) => h('div', { class: 'row' },
      h('div', {}, h('div', { class: 'small muted' }, `${t('Amic')} ${i + 1}`), cell(i, 'nom', t('Nom'))),
      h('div', {}, h('div', { class: 'small muted' }, t('Cognoms')), cell(i, 'cognoms', t('Cognoms'))),
      rows.length > 1 ? h('div', { class: 'row tight' }, h('button', { class: 'secondary small', type: 'button', onclick: () => { rows.splice(i, 1); ctx.changed(); ctx.rerender(); } }, t('Treu'))) : null)),
    h('button', { class: 'secondary small', type: 'button', onclick: () => { rows.push({ nom: '', cognoms: '' }); ctx.rerender(); } }, t('+ Afegir amic')),
    err ? h('div', { class: 'errmsg' }, err) : null);
}


function stepLogistics(ctx) {
  const l = ctx.rec.logistics;
  const err = ctx.errors['logistics.adults_autoritzats'];
  const adultsEditor = () => {
    const rows = l.adults_autoritzats;
    const cell = (i, key, ph) => h('input', { type: 'text', placeholder: ph, value: rows[i][key] ?? '', maxlength: 150, oninput: (e) => { rows[i][key] = e.target.value; ctx.changed(); } });
    return h('div', { class: 'fieldset' + (err ? ' err' : '') },
      h('h3', {}, t('Adults autoritzats a recollir l\'infant (màxim 3, per ordre de prioritat)')),
      rows.map((_, i) => h('div', { class: 'row' },
        h('div', {}, h('div', { class: 'small muted' }, `Prioritat ${i + 1}`), cell(i, 'nom_complet', t('Nom complet'))),
        h('div', {}, h('div', { class: 'small muted' }, t('DNI')), cell(i, 'dni', t('DNI / NIE'))),
        h('div', {}, h('div', { class: 'small muted' }, t('Relació')), cell(i, 'relacio', t('Pare, àvia, oncle…'))),
        h('div', { class: 'row tight' }, h('button', { class: 'secondary small', type: 'button', onclick: () => { rows.splice(i, 1); ctx.changed(); ctx.rerender(); } }, t('Treu'))))),
      rows.length < 3 ? h('button', { class: 'secondary small', type: 'button', onclick: () => { rows.push({ nom_complet: '', dni: '', relacio: '' }); ctx.rerender(); } }, t('+ Afegeix adult')) : null,
      err ? h('div', { class: 'errmsg' }, err) : null);
  };
  return h('div', {},
    fAcollida(ctx),
    fYesNo(ctx, 'logistics.pot_marxar_sol', t('L\'infant pot marxar a casa sense cap adult responsable?')),
    l.pot_marxar_sol === false ? adultsEditor() : null,
    h('h3', {}, t('Casals, setmanes i dinar')),
    h('p', { class: 'small muted' }, t('Tria les setmanes, el tipus de casal i el servei de dinar. Les setmanes tancades (dijous anterior a les 00:00) no es poden modificar.')),
    stepCalendar(ctx));
}

function weekDays(w) {
  const out = [];
  const start = new Date(w.start + 'T00:00:00Z');
  for (let i = 0; i < 5; i++) {
    const d = new Date(start.getTime() + i * 86400000);
    out.push({ iso: d.toISOString().slice(0, 10), label: `${['Dl', 'Dt', 'Dc', 'Dj', 'Dv'][i]} ${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}` });
  }
  return out;
}

// extres visibles: els de dinar (p. ex. menú halal) només si la família té servei de dinar
function extrasVisibles(c) {
  return (state.catalog.extras ?? []).filter((x) => (x.unit !== 'dinar_setmana' && x.unit !== 'dinar_dia') || c.requereix_dinar === true);
}

function stepCalendar(ctx) {
  const c = ctx.rec.calendar;
  const cat = state.catalog;
  // sense servei de dinar, els extres de dinar no es mostren ni es cobren: es desmarquen en el mateix moment
  if (c.requereix_dinar !== true && (c.extras ?? []).length) {
    const dinarIds = new Set((cat.extras ?? []).filter((x) => x.unit === 'dinar_setmana' || x.unit === 'dinar_dia').map((x) => x.id));
    if ((c.extras ?? []).some((id) => dinarIds.has(id))) c.extras = c.extras.filter((id) => !dinarIds.has(id));
  }
  const dayList = () => {
    const full = new Set(c.dinar_setmanes_completes);
    return h('fieldset', { class: 'fieldset' + (ctx.errors['calendar.dinar_setmanes_completes'] ? ' err' : '') },
      h('legend', {}, t('Dies solts de dinar (fora de setmanes completes)')),
      cat.weeks.filter((w) => !full.has(w.id)).map((w) => {
        const n = c.dinar_dies_concrets.filter((d) => d >= w.start && d <= w.end).length;
        const details = h('details', {}, h('summary', {}, w.label, w.tancada && !ctx.isAdmin ? t(' (tancada)') : '', n ? ` — ${n} dia${n > 1 ? 's' : ''}` : ''),
          h('div', { class: 'choices' }, weekDays(w).map((d) => h('label', {},
            h('input', { type: 'checkbox', checked: c.dinar_dies_concrets.includes(d.iso), disabled: w.tancada && !ctx.isAdmin, onchange: (e) => {
              const set = new Set(c.dinar_dies_concrets);
              e.target.checked ? set.add(d.iso) : set.delete(d.iso);
              c.dinar_dies_concrets = [...set].sort();
              ctx.changed();
              ctx.rerenderKeepOpen(w.id);
            } }), d.label))));
        details.dataset.week = w.id;
        if (ctx.openWeek === w.id || n) details.open = true;
        return details;
      }),
      ctx.errors['calendar.dinar_setmanes_completes'] ? h('div', { class: 'errmsg' }, ctx.errors['calendar.dinar_setmanes_completes']) : null);
  };
  ctx.rerenderKeepOpen = (weekId) => { ctx.openWeek = weekId; ctx.rerender(); };
  return h('div', {},
    h('h3', {}, t('Matí')),
    fSelect(ctx, 'calendar.tipus_casal', t('Tipus de casal (general)'), cat.casal_types, { hint: t('Pots canviar el tipus d\'una setmana concreta amb el desplegable que apareix en marcar-la.'), rerender: false }),
    ctx.errors['calendar.tipus_casal'] ? h('div', { class: 'errmsg' }, ctx.errors['calendar.tipus_casal']) : null,
    fWeeks(ctx, 'calendar.setmanes_mati', t('Setmanes de matí'), { perWeekType: true, bucketKey: (w) => `${w.id}|${c.tipus_per_setmana?.[w.id] || c.tipus_casal || ''}` }),
    h('h3', {}, t('Tarda')),
    fWeeks(ctx, 'calendar.setmanes_tarda', t('Setmanes de tarda'), { bucketKey: () => 'Tarda' }),
    h('h3', {}, t('Servei de dinar')),
    fYesNo(ctx, 'calendar.requereix_dinar', t('Necessites servei de dinar?'), { hint: `${t('Preus del servei de dinar: 1 setmana: ')}${cat.lunch.per_week}${t('€; 1 dia: ')}${cat.lunch.per_day}€.` }),
    c.requereix_dinar === true ? [fWeeks(ctx, 'calendar.dinar_setmanes_completes', t('Setmanes completes de dinar')), dayList()] : null,
    extrasVisibles(c).length ? [h('h3', {}, t('Extres')),
      h('fieldset', { class: 'fieldset' }, h('legend', {}, t('Afegeix al pressupost')),
        h('div', { class: 'choices' }, extrasVisibles(c).map((x) => h('label', {},
          h('input', { type: 'checkbox', checked: (c.extras ?? []).includes(x.id), onchange: (e) => {
            const set = new Set(c.extras ?? []);
            e.target.checked ? set.add(x.id) : set.delete(x.id);
            c.extras = [...set];
            ctx.changed();
            ctx.rerender();
          } }), ` ${x.label} — ${x.price} €${x.unit === 'setmana' ? t(' per setmana') : x.unit === 'dinar_setmana' ? t(' per setmana de dinar') : x.unit === 'dinar_dia' ? t(' per dia de dinar') : ''}`))))] : null,
    h('div', { class: 'card' }, h('h3', {}, t('Resum econòmic')), econBox(ctx)));
}

// ---------------------------------------------------------------- documents
function openPreview(ctx, key, file) {
  const url = `/api/inscriptions/${ctx.rec.id}/docs/${key}/${file.id}`;
  const close = () => bg.remove();
  const body = file.mime === 'application/pdf' ? h('iframe', { src: url, title: file.original_name }) : h('img', { src: url, alt: file.original_name });
  const bg = h('div', { class: 'modal-bg', onclick: (e) => e.target === bg && close() },
    h('div', { class: 'modal' }, h('div', { class: 'bar' }, h('strong', {}, file.original_name), h('div', { class: 'row tight' }, h('a', { class: 'btn secondary small', href: `${url}?download=1` }, t('Descarrega')), h('button', { class: 'small', onclick: close }, t('Tanca')))), body));
  document.body.append(bg);
}

async function uploadFile(ctx, key, file, expires) {
  if (file.size > state.catalog.max_upload_bytes) return toast(`${t('El fitxer supera el límit de ')}${fmtSize(state.catalog.max_upload_bytes)}`, true);
  const res = await fetch(`/api/inscriptions/${ctx.rec.id}/docs/${key}`, {
    method: 'PUT', credentials: 'same-origin',
    headers: { 'X-Requested-With': 'fetch', 'X-Filename': encodeURIComponent(file.name), 'Content-Type': file.type || 'application/octet-stream', ...(expires ? { 'X-Expires': expires } : {}) },
    body: file,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, data?.error);
  return data.file;
}

function stepDocs(ctx) {
  const r = ctx.rec;
  ctx.pendingExp ??= {};
  const reloadDraw = async () => { await ctx.reload(); ctx.rerender(); };
  const fileRow = (d, f) => h('div', { class: 'filechip' },
    h('span', {}, f.original_name, ' ', h('span', { class: 'muted' }, `(${fmtSize(f.size)})`)),
    f.expired ? chip(t('Caducat'), 'bad') : chip(t(STATUS_LABEL[f.status] ?? f.status), STATUS_CLASS[f.status] ?? 'grey'),
    d.expires ? h('label', { class: 'small' }, t('Caduca: '), h('input', {
      type: 'date', value: f.expires_at ?? '', class: 'inline-date',
      onchange: async (e) => {
        if (!e.target.value) return;
        try {
          const res = await api('PATCH', `/api/inscriptions/${r.id}/docs/${d.key}/${f.id}`, { expires_at: e.target.value });
          toast(res.expired ? t('Data desada: el document continua caducat') : t('Data de caducitat desada'), res.expired);
          await reloadDraw();
        } catch (err) { toast(err.message, true); }
      },
    })) : null,
    h('button', { class: 'secondary small', type: 'button', onclick: () => openPreview(ctx, d.key, f) }, t('Veure')),
    h('a', { class: 'btn secondary small', href: `/api/inscriptions/${r.id}/docs/${d.key}/${f.id}?download=1` }, t('Descarrega')),
    ctx.isAdmin ? h('button', {
      class: 'secondary small', type: 'button', disabled: f.expired && f.status !== 'validat',
      title: f.expired && f.status !== 'validat' ? t('Document caducat: no es pot validar') : '',
      onclick: () => validate(d.key, f),
    }, f.status === 'validat' ? 'Desvalida' : 'Valida') : null,
    h('button', { class: 'danger small', type: 'button', onclick: () => remove(d.key, f) }, 'Elimina'));
  async function validate(key, f) {
    try {
      await api('POST', `/api/inscriptions/${r.id}/docs/${key}/${f.id}/validate`, { status: f.status === 'validat' ? 'pujat' : 'validat' });
      await reloadDraw();
    } catch (e) { toast(e.message, true); }
  }
  async function remove(key, f) {
    if (!confirm(`${t('Vols eliminar "')}${f.original_name}${t('"?')}`)) return;
    try {
      await api('DELETE', `/api/inscriptions/${r.id}/docs/${key}/${f.id}`);
      await reloadDraw();
    } catch (e) { toast(e.message, true); }
  }
  const row = (d) => {
    const files = d.multiple ? r.docs[d.key] ?? [] : r.docs[d.key] ? [r.docs[d.key]] : [];
    const st = r.doc_status[d.key];
    const input = h('input', { type: 'file', accept: '.pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png', multiple: !!d.multiple, onchange: async (e) => {
      const chosen = [...e.target.files];
      const exp = ctx.pendingExp[d.key];
      if (d.expires && !exp) {
        toast(t('Indica primer la data de caducitat del document'), true);
        e.target.value = '';
        return;
      }
      await ctx.flush();
      for (const f of chosen) {
        try {
          const up = await uploadFile(ctx, d.key, f, exp);
          up.expired ? toast(t('Document pujat, però està caducat: cal un document vigent'), true) : toast(t('Fitxer pujat'));
        } catch (err) { toast(err.message, true); }
      }
      delete ctx.pendingExp[d.key];
      await reloadDraw();
    } });
    const dateIn = d.expires ? h('label', { class: 'field' + (st === 'pendent' || st === 'caducat' ? '' : '') }, t('Data de caducitat del document '), h('span', { class: 'req' }, '*'),
      h('input', { type: 'date', class: 'inline-date', value: ctx.pendingExp[d.key] ?? '', oninput: (e) => (ctx.pendingExp[d.key] = e.target.value) }),
      h('div', { class: 'hint' }, t('Surt escrita al propi document. Indica-la abans de triar el fitxer.'))) : null;
    const required = r.required_docs.includes(d.key);
    return h('div', { class: 'docrow' },
      h('div', { class: 'label' }, h('strong', {}, d.label), ' ', required ? chip(t('Obligatori'), 'bad') : chip(d.key === 'fitxa_salut' && r.participant.te_malaltia === true ? t('Recomanat') : t('Opcional'), 'grey'), ' ', chip(STATUS_LABEL[st], STATUS_CLASS[st])),
      h('div', { class: 'files' }, files.map((f) => fileRow(d, f)), dateIn,
        h('label', { class: 'small muted' }, files.length && !d.multiple ? t('Substitueix per: ') : d.multiple ? t('Afegeix un fitxer: ') : t('Puja el fitxer: '), input)));
  };
  const visible = state.catalog.docs.filter((d) => d.key !== 'monoparental' || r.es_familia_monoparental === true);
  const expired = r.docs_caducats ?? [];
  return h('div', {},
    expired.length ? h('div', { class: 'note bad' }, h('strong', {}, t('⚠ Document caducat: ')), expired.map((k) => t(DOC_SHORT[k] ?? k)).join(', '),
      t('. Cal pujar-ne un de vigent amb la nova data de caducitat (o corregir la data si s\'havia escrit malament).')) : null,
    h('div', { class: 'note info' }, t('Formats: PDF, JPG o PNG, màxim '), fmtSize(state.catalog.max_upload_bytes), t(' per fitxer. Els documents es guarden xifrats i només els pot veure la teva família i l\'organització.')),
    r.es_familia_monoparental === null ? fYesNo(ctx, 'es_familia_monoparental', t('Família monoparental?'), { hint: tPct('Si ho és, podràs adjuntar el document acreditatiu per optar al 10% de descompte (validat per l\'organització).', pctMono()) }) : null,
    visible.map(row));
}

// ---------------------------------------------------------------- vista tutor: dashboard
async function dashboardView() {
  const { inscriptions } = await api('GET', '/api/inscriptions');
  // Diàleg en afegir un participant: la monoparental només la primera vegada; la de germans només si ja hi ha inscripcions
  const askAlta = ({ askMono, askGerma }) => new Promise((resolve) => {
    const ans = {};
    const complete = () => (!askMono || typeof ans.es_familia_monoparental === 'boolean') && (!askGerma || typeof ans.es_germa === 'boolean');
    const yn = (key, label, hint) => h('fieldset', { class: 'field' },
      h('legend', {}, h('strong', {}, label)),
      hint ? h('p', { class: 'small muted' }, hint) : null,
      h('label', { class: 'row tight' }, h('input', { type: 'radio', name: key, onchange: () => (ans[key] = true) }), ' ', t('Sí')),
      h('label', { class: 'row tight' }, h('input', { type: 'radio', name: key, onchange: () => (ans[key] = false) }), ' ', t('No')));
    const finish = (v) => { bg.remove(); resolve(v); };
    const bg = h('div', { class: 'modal-bg' },
      h('div', { class: 'modal' },
        askMono ? yn('es_familia_monoparental', t('Família monoparental?'), tPct('Si ho és, podràs adjuntar el document acreditatiu per optar al 10% de descompte (validat per l\'organització).', pctMono())) : null,
        askGerma ? yn('es_germa', t('És germà o germana dels altres participants de la teva família?'),
          tPct('Si hi ha més d\'un germà o germana participant al campus, el segon i següents tenen un 10% de descompte sobre el preu del casal (als dinars no s\'aplica).', pctGerma())) : null,
        askGerma ? h('p', { class: 'small muted' }, t('Cosins o grups d\'amics no compten.')) : null,
        h('div', { class: 'row tight' },
          h('button', { class: 'accent', type: 'button', onclick: () => (complete() ? finish({ ...ans }) : toast(t('Cal respondre Sí o No'), true)) }, t('Crea la inscripció')),
          h('button', { class: 'small', type: 'button', onclick: () => finish(null) }, t('Cancel·la')))));
    document.body.append(bg);
  });
  const create = async () => {
    const askMono = !inscriptions.some((i) => typeof i.es_familia_monoparental === 'boolean');
    const askGerma = inscriptions.length > 0;
    const answers = askMono || askGerma ? await askAlta({ askMono, askGerma }) : {};
    if (answers === null) return;
    try {
      const { inscription } = await api('POST', '/api/inscriptions', answers);
      go(`#/i/${inscription.id}`);
    } catch (e) { toast(e.message, true); }
  };
  const card = (i) => {
    const name = [i.participant.infant_nom, i.participant.infant_cognoms].filter(Boolean).join(' ') || t('Inscripció sense nom');
    const e = i.economy;
    const missing = i.required_docs.filter((k) => i.doc_status[k] === 'pendent').length;
    const expired = i.docs_caducats.length;
    return h('div', { class: 'card child-card' },
      h('div', {},
        h('h3', {}, name, ' ', i.status === 'submitted' ? chip(t('Enviada'), 'ok') : chip(t('Esborrany'), 'grey')),
        h('div', { class: 'muted small' }, `${new Set([...i.calendar.setmanes_mati, ...i.calendar.setmanes_tarda]).size} setmanes de casal · Total ${fmtEur(e.valor_total)} · Pagat ${fmtEur(e.imports_pagats)} · `, h('strong', {}, `Pendent ${fmtEur(e.pendent_de_pagament)}`)),
        h('div', {},
          expired ? chip(`⚠ ${i.docs_caducats.map((k) => t(DOC_SHORT[k] ?? k)).join(', ')}: caducat`, 'bad') : null, ' ',
          missing ? chip(`${missing} ${missing > 1 ? t('documents pendents') : t('document pendent')}`, 'warn') : expired ? null : chip(t('Documentació completa'), 'ok'), ' ', contractChip(i.contract.status))),
      h('div', { class: 'row tight' },
        h('a', { class: 'btn', href: `#/i/${i.id}${i.contract.unlocked && i.contract.status !== 'rebut_emes' ? '?s=6' : ''}` }, i.status === 'submitted' ? (i.contract.unlocked ? t('Contractar / veure') : t('Veure / editar')) : t('Continua')),
        h('button', { class: 'danger small', onclick: async () => {
          if (!confirm(`${t('Eliminar la inscripció de ')}${name}${t('? Aquesta acció no es pot desfer.')}`)) return;
          try { await api('DELETE', `/api/inscriptions/${i.id}`); render(); } catch (err) { toast(err.message, true); }
        } }, 'Elimina')));
  };
  mount(layout(h('div', {},
    h('div', { class: 'spread' }, h('h1', {}, t('Les meves inscripcions')), h('button', { class: 'accent', onclick: create }, t('+ Afegir participant'))),
    inscriptions.length ? inscriptions.map(card) : h('div', { class: 'card' }, h('p', {}, 'Encara no has inscrit ningú. Prem "Afegir participant" per començar; cada infant té la seva inscripció (germans: un per cada infant). Es desa automàticament i la pots acabar quan vulguis.')))));
}

// ---------------------------------------------------------------- vista tutor: wizard
const stepOfError = (p) => (p.startsWith('tutor.') ? 0 : p === 'participant.tutor_nif' ? 0 : p.startsWith('participant.') ? 1 : p.startsWith('logistics.') || p.startsWith('calendar.') ? 2 : p === 'es_familia_monoparental' ? 3 : 4);

async function wizardView(id, step) {
  const { inscription } = await api('GET', `/api/inscriptions/${id}`);
  const ctx = makeCtx(inscription);
  let cur = Math.min(Math.max(step, 0), STEPS.length - 1);
  const body = h('div', {});
  const stepsBar = h('div', { class: 'steps' });
  const draw = () => {
    const errSteps = new Set(Object.keys(ctx.errors).map(stepOfError));
    stepsBar.replaceChildren(...STEPS.map((s, i) => h('button', { type: 'button', class: (i === cur ? 'active ' : '') + (errSteps.has(i) ? 'has-err' : ''), onclick: async () => { await ctx.flush(); cur = i; history.replaceState(null, '', `#/i/${id}?s=${i + 1}`); draw(); window.scrollTo(0, 0); } }, `${i + 1}. ${s}`)));
    const fns = [stepTutor, stepParticipant, stepLogistics, stepDocs, stepReview, stepContract];
    ctx.ecoBoxes = [];
    body.replaceChildren(
      h('div', { class: 'card' }, h('h2', {}, `${cur + 1}. ${t(STEPS[cur])}`), fns[cur](ctx)),
      h('div', { class: 'spread' },
        h('button', { class: 'secondary', disabled: cur === 0, onclick: async () => { await ctx.flush(); cur--; draw(); window.scrollTo(0, 0); } }, t('← Enrere')),
        ctx.saveEl,
        cur < STEPS.length - 1 ? h('button', { onclick: async () => { await ctx.flush(); cur++; draw(); window.scrollTo(0, 0); } }, t('Següent →')) : h('span', {})));
  };
  ctx.rerender = draw;

  function stepReview(c) {
    const r = c.rec;
    const missingDocs = r.required_docs.filter((k) => r.doc_status[k] === 'pendent');
    const errs = Object.entries(c.errors);
    return h('div', {},
      r.status === 'submitted' ? h('div', { class: 'note info' }, t('Aquesta inscripció ja està enviada. Pots seguir editant-la i pujant documents.')) : null,
      errs.length ? h('div', { class: 'note bad' }, h('strong', {}, t('Cal corregir:')), h('ul', {}, errs.map(([p, m]) => h('li', {}, m, ' ', h('button', { class: 'link', type: 'button', onclick: () => { cur = stepOfError(p); draw(); } }, '(anar-hi)'))))) : null,
      h('h3', {}, t('Documentació')),
      r.docs_previous?.length ? h('div', { class: 'note info' },
        `${t("Tenim documents vigents de l'any passat per a aquest infant (")}${r.docs_previous.map((k) => t(DOC_SHORT[k] ?? k)).join(', ')}${t('). ')}`,
        h('button', { class: 'accent small', type: 'button', onclick: async () => {
          try { await api('POST', `/api/inscriptions/${r.id}/docs/import-previous`, {}); toast(t('Documents reutilitzats')); await reloadDraw(); } catch (e) { toast(e.message, true); }
        } }, t('Reutilitza\'ls'))) : null,
      r.docs_caducats?.length ? h('div', { class: 'note bad' }, t('⚠ Document caducat: '), r.docs_caducats.map((k) => t(DOC_SHORT[k] ?? k)).join(', '), '. Torna al pas 4 per pujar-ne un de vigent.') : null,
      missingDocs.length ? h('div', { class: 'note' }, t('Pendent de pujar: '), missingDocs.map((k) => state.catalog.docs.find((d) => d.key === k).label).join('; '), t('. Pots enviar la inscripció i pujar-los després.')) : chip(t('Documentació obligatòria completa'), 'ok'),
      h('div', { class: 'note info' },
        h('strong', {}, t('Condicions d\'anul·lació, pagament i descomptes')),
        h('ul', {},
          h('li', {}, t('Anul·lació amb 7 dies o més d\'antelació a l\'inici del casal: devolució del 100%.')),
          h('li', {}, t('Anul·lació amb 6 dies o menys d\'antelació: devolució del 50% de l\'import del servei.')),
          h('li', {}, t('En els 6 dies previs a l\'inici, només per baixa mèdica amb certificat: devolució del 100% de la setmana afectada.')),
          h('li', {}, t('Baixes un cop iniciat el casal: es perd el 100% de l\'import. Per malaltia amb certificat mèdic, es retornen les setmanes no realitzades (no els dies sols).')),
          h('li', {}, t('Pagament de la inscripció: com a màxim el dimecres de la setmana anterior a l\'inici. Si es paga més tard, hi ha un recàrrec del 20%, segons disponibilitat de places.')),
          h('li', {}, tPct('Descomptes: 10% a partir del segon germà o germana al campus i 10% per a famílies monoparentals (amb document acreditatiu). S\'apliquen sobre el preu del casal, no sobre el menjador.', pctGerma(), pctMono()))),
        h('p', { class: 'small' }, t('Document complet de condicions: '), h('a', { href: 'https://images.rocroi.com/wp-content/uploads/2026/02/A-CAT-VNG-CASALS-INFO-GEN-ADMIN-Y-COND-2026.pdf', target: '_blank', rel: 'noopener' }, t('consulta-ho aquí')))),
      h('h3', {}, t('Consentiments')),
      fCheck(c, 'accepta_privacitat', [t('Sí, accepto la '), h('a', { href: 'https://rocroi.com/ca/politica-privacitat.html', target: '_blank', rel: 'noopener' }, t('Política de Privacitat')), ' i ', h('a', { href: 'https://rocroi.com/ca/cookies.html', target: '_blank', rel: 'noopener' }, 'cookies'), t(' de rocroi.com')], { req: true }),
      fCheck(c, 'accepta_salut', t('Dono el meu consentiment explícit al tractament de les dades de salut del menor (malalties, al·lèrgies, CatSalut, aptitud esportiva) per poder-ne garantir l\'atenció durant el casal.'), { req: true }),
      fCheck(c, 'accepta_newsletter', t('Accepto rebre comunicacions comercials i publicitat de RocRoi (casals, activitats i ofertes) per correu electrònic i que les meves dades s\'incloguin a la base de dades de contactes de l\'organització. Ho pots revocar en qualsevol moment escrivint a casal@rocroi.com. (Opcional.)')),
      h('div', { class: 'row tight' }, h('button', { class: 'accent', type: 'button', onclick: submit }, r.status === 'submitted' ? t('Desa i torna a validar') : t('Envia la inscripció'))));
  }
  function stepContract(c) {
    const k = c.rec.contract;
    const acc = k.quotes.find((q) => q.id === k.accepted_quote_id);
    const open = [...k.quotes].reverse().find((q) => q.status === 'emes');
    const pdf = (q) => h('a', { class: 'btn secondary small', href: `/api/inscriptions/${c.rec.id}/quotes/${q.id}/pdf` }, `Descarrega ${q.number} (PDF)`);
    const act = async (fn) => { try { await c.flush(); await fn(); } catch (e) { if (e.details?.errors) c.errors = e.details.errors; toast(e.message, true); c.rerender(); } };
    const codiBox = () => {
      const cod = c.rec.codi;
      const input = h('input', { type: 'text', maxlength: 20, placeholder: t('Codi'), style: 'text-transform:uppercase' });
      return h('div', { class: 'card' }, h('h3', {}, t('Tens un codi de descompte?')),
        cod ? h('p', {}, t('Codi aplicat: '), h('strong', {}, cod.codi), ` (${cod.pct}%)`) : null,
        h('div', { class: 'row tight' }, input, h('button', { class: 'secondary', type: 'button', onclick: () => act(async () => {
          const r = await api('POST', `/api/inscriptions/${c.rec.id}/codi`, { codi: input.value });
          c.errors = {};
          c.applyServer(r.inscription);
          toast(t('Codi aplicat'));
          c.rerender();
        }) }, t('Aplica'))),
        h('p', { class: 'small muted' }, t('S\'aplica només si és més alt que el descompte familiar. Cal aplicar-lo abans de generar el pressupost.')));
    };
    const lineTable = (q) => h('table', { class: 'grid' }, h('tbody', {},
      q.economy.lines.map((l) => h('tr', {}, h('td', {}, h('strong', {}, l.concept), l.detail ? h('div', { class: 'small muted' }, l.detail) : null), h('td', { class: 'num' }, fmtEur(l.amount)))),
      q.economy.descompte > 0 ? h('tr', {}, h('td', {}, `Descompte ${q.economy.dte_percentatge}%`), h('td', { class: 'num' }, fmtEur(-q.economy.descompte))) : null,
      h('tr', {}, h('td', {}, h('strong', {}, t('TOTAL'))), h('td', { class: 'num' }, h('strong', {}, fmtEur(q.economy.valor_total))))));

    if (!k.unlocked)
      return h('div', {}, h('p', {}, t('Per poder contractar els serveis cal haver completat:')),
        h('ul', { class: 'checklist' },
          h('li', {}, k.requirements.info_enviada ? '✅' : '⬜', t(' Dades de la inscripció enviades '), k.requirements.info_enviada ? null : h('button', { class: 'link', type: 'button', onclick: () => { cur = 4; draw(); } }, '(anar a "Resum i enviament")')),
          h('li', {}, k.requirements.docs_completa ? '✅' : '⬜', t(' Documents obligatoris pujats i vigents '), k.requirements.docs_completa ? null : h('button', { class: 'link', type: 'button', onclick: () => { cur = 3; draw(); } }, '(anar a "Documents")'))));

    if (acc) {
      const e = c.rec.economy;
      return h('div', {},
        h('div', { class: 'row tight' }, contractChip(k.status), ' ', pdf(acc), c.rec.subvencio?.pct ? h('a', { class: 'btn secondary small', href: `/api/inscriptions/${c.rec.id}/justificant-subvencio` }, t('Descarrega el justificant de subvenció (Word)')) : null),
        c.rec.subvencio?.pct ? h('p', { class: 'note info' }, `${t('Subvenció del ')}${c.rec.subvencio.pct} %: ${fmtEur(e.import_subvencio)}. ${t('La família paga ')}${fmtEur(e.familia_paga)}.`) : null,
        h('p', {}, `${t('Has contractat el pressupost ')}${acc.number}${t(' amb la tarifa ')}${acc.tier.label}${t('. El preu queda fixat.')}`),
        lineTable(acc),
        h('h3', {}, t('Pagament')),
        h('div', { class: 'econ' }, ...[[t('Total'), e.valor_total], [t('Pagat'), e.imports_pagats], [t('Pendent'), e.pendent_de_pagament]].flatMap(([l, v], i) => [h('div', { class: i === 2 ? 'pend' : '' }, l), h('div', { class: `num ${i === 2 ? 'pend' : ''}` }, fmtEur(v))])),
        k.payment ? h('div', { class: 'note info' },
          h('p', {}, k.payment.instructions),
          k.payment.iban ? h('p', {}, t('IBAN: '), h('strong', {}, k.payment.iban)) : h('p', { class: 'muted' }, t('L\'organització encara t\'indicarà el compte de pagament.')),
          k.payment.bizum ? h('p', {}, t('Bizum: '), h('strong', {}, k.payment.bizum)) : null,
          k.payment.platform ? h('p', {}, h('a', { class: 'btn', href: k.payment.platform.url, target: '_blank', rel: 'noopener' }, k.payment.platform.label)) : null,
          h('p', {}, t('Concepte: '), h('strong', {}, k.payment.concept))) : null,
        c.rec.pagaments.length ? h('table', { class: 'grid' }, h('thead', {}, h('tr', {}, [t('Pagament'), t('Data'), t('Mètode'), t('Import')].map((t) => h('th', {}, t)))),
          h('tbody', {}, c.rec.pagaments.map((p) => h('tr', {}, h('td', {}, `${p.numero_pagament}º`), h('td', {}, fmtDate(p.data_pagament)), h('td', {}, p.metode_pagament), h('td', { class: 'num' }, fmtEur(p.import)))))) : null,
        k.receipt ? h('div', { class: 'note info' }, h('strong', {}, `Alta confirmada. Factura ${k.receipt.number}. `), h('a', { class: 'btn', href: `/api/inscriptions/${c.rec.id}/receipt.pdf` }, t('Descarrega la factura (PDF)')))
          : h('p', { class: 'muted small' }, t('Quan l\'organització rebi el pagament complet i validi la documentació, confirmarà l\'alta i podràs descarregar la factura aquí.')),
        h('p', { class: 'muted small' }, t('Les setmanes ja no es poden modificar. Per fer-hi canvis, contacta amb l\'organització.')));
    }

    const facturaBox = () => h('div', { class: 'card' }, h('h3', {}, t('Factura')),
      h('label', { class: 'inline' }, h('input', { type: 'checkbox', checked: c.rec.factura_solicitada === true, onchange: (e) => { c.rec.factura_solicitada = e.target.checked; c.changed(); } }), ' ', t('Vull factura')),
      state.catalog.factura_text ? h('p', { class: 'small muted' }, state.catalog.factura_text) : null);
    return h('div', {},
      h('p', {}, t('Revisa les setmanes i els serveis que has triat al pas de Logística. Pots generar un pressupost i acceptar-lo per fixar el preu.')),
      codiBox(),
      facturaBox(),
      h('div', { class: 'row tight' }, h('button', { class: 'accent', type: 'button', onclick: () => act(async () => {
        const r = await api('POST', `/api/inscriptions/${c.rec.id}/quotes`, {});
        c.errors = {};
        c.applyServer(r.inscription);
        toast(`${t('Pressupost ')}${r.quote.number}${t(' generat')}`);
        c.rerender();
      }) }, open ? t('Genera un pressupost nou') : t('Genera el pressupost'))),
      open ? h('div', { class: 'card' },
        h('h3', {}, `${t('Pressupost ')}${open.number} `, chip(`${t('Tarifa ')}${open.tier.label}`, 'grey')),
        open.valid_until ? h('p', { class: 'small muted' }, `Tarifa vàlida fins al ${fmtDate(open.valid_until)}. En acceptar el pressupost, la tarifa i el preu queden fixats.`) : null,
        lineTable(open),
        h('div', { class: 'row tight' }, pdf(open), h('button', { class: 'accent', type: 'button', onclick: () => act(async () => {
          if (!confirm(`${t('Acceptar i contractar el pressupost ')}${open.number}${t(' per ')}${fmtEur(open.economy.valor_total)}${t('? Les setmanes quedaran bloquejades.')}`)) return;
          const r = await api('POST', `/api/inscriptions/${c.rec.id}/quotes/${open.id}/accept`, { total_brut: open.economy.total_brut });
          c.applyServer(r.inscription);
          toast(t('Pressupost acceptat. Ja pots fer el pagament.'));
          c.rerender();
        }) }, t('Accepta i contracta')))) : null);
  }
  async function submit() {
    await ctx.flush();
    try {
      const inscr = await api('POST', `/api/inscriptions/${id}/submit`, {});
      ctx.errors = {};
      ctx.applyServer(inscr.inscription);
      toast(t('Inscripció enviada. Ara pots triar les setmanes i contractar.'));
      cur = 5;
      draw();
      window.scrollTo(0, 0);
    } catch (e) {
      if (e.details?.errors) {
        ctx.errors = e.details.errors;
        cur = Math.min(...Object.keys(ctx.errors).map(stepOfError));
        draw();
        toast(t('Hi ha camps per revisar'), true);
      } else toast(e.message, true);
    }
  }
  draw();
  mount(layout(h('div', {}, h('div', { class: 'spread' }, h('h1', {}, [inscription.participant.infant_nom, inscription.participant.infant_cognoms].filter(Boolean).join(' ') || t('Nova inscripció')), h('a', { href: '#/' }, t('← Les meves inscripcions'))), stepsBar, body)));
}

// ---------------------------------------------------------------- vista tutor: compte (RGPD)
async function accountView() {
  const email = h('input', { type: 'email', placeholder: state.user.email });
  mount(layout(h('div', {},
    h('h1', {}, t('El meu compte')),
    h('div', { class: 'card' }, h('h2', {}, t('Les meves dades')), h('p', {}, t('Correu: '), h('strong', {}, state.user.email)),
      h('p', { class: 'muted' }, t('Pots descarregar una còpia de totes les teves dades i documents (portabilitat) en un fitxer ZIP.')),
      h('a', { class: 'btn', href: '/api/me/export' }, t('Descarrega les meves dades'))),
    h('div', { class: 'card' }, h('h2', {}, t('Eliminar el compte')),
      h('p', {}, t('Elimina el teu compte, totes les inscripcions i els fitxers pujats. Aquesta acció és definitiva.')),
      h('label', { class: 'field' }, t('Escriu el teu correu per confirmar'), email),
      h('button', { class: 'danger', onclick: async () => {
        if (!confirm(t('Segur que vols eliminar el compte i totes les dades? No es pot desfer.'))) return;
        try { await api('POST', '/api/me/delete', { confirm_email: email.value }); state.user = null; toast(t('Compte eliminat')); go('#/login'); } catch (e) { toast(e.message, true); }
      } }, t('Elimina el meu compte'))))));
}

// ---------------------------------------------------------------- autenticació
function authView(mode) {
  const q = new URLSearchParams((location.hash.split('?')[1] ?? ''));
  const errs = { oauth: t('No s\'ha pogut iniciar la sessió amb aquest proveïdor.'), oauth_no_email: t('El proveïdor no ens ha facilitat un correu electrònic.'), oauth_email_exists: t('Ja existeix un compte amb aquest correu. Inicia sessió amb la contrasenya.') };
  const msg = h('div', { class: 'errmsg' }, errs[q.get('error')] ?? '');
  const email = h('input', { type: 'email', required: true, autocomplete: 'email' });
  const pass = h('input', { type: 'password', required: true, minlength: mode === 'register' ? 10 : 1, autocomplete: mode === 'register' ? 'new-password' : 'current-password' });
  const name = h('input', { type: 'text', autocomplete: 'name' });
  const form = h('form', { onsubmit: async (e) => {
    e.preventDefault();
    msg.textContent = '';
    try {
      const r = await api('POST', `/api/auth/${mode}`, { email: email.value, password: pass.value, name: name.value });
      state.user = r.user;
      go(r.user.role === 'admin' ? '#/admin' : '#/');
    } catch (err) { msg.textContent = err.message; }
  } },
    mode === 'register' ? h('label', { class: 'field' }, t(t('Nom')), name) : null,
    h('label', { class: 'field' }, t(t('Correu electrònic')), email),
    h('label', { class: 'field' }, t(t('Contrasenya')), pass, mode === 'register' ? h('div', { class: 'hint' }, t(t('Mínim 10 caràcters.'))) : null),
    msg,
    h('button', { type: 'submit' }, mode === 'register' ? t(t('Crea el compte')) : t(t('Entra'))));
  const oauth = Object.entries(state.providers).filter(([, on]) => on).map(([p]) => h('a', { class: 'btn secondary', href: `/auth/${p}` }, `Continua amb ${p === 'google' ? 'Google' : 'Facebook'}`));
  mount(layout(h('div', { class: 'card auth-card' },
    h('h1', {}, mode === 'register' ? t(t('Crea el teu compte')) : t(t('Inicia sessió'))), form,
    oauth.length ? h('div', { class: 'row', style: '' }, h('p', { class: 'muted small' }, t('o bé')), oauth) : null,
    mode === 'login' ? h('p', { class: 'small' }, h('a', { href: '#/forgot' }, t(t('Has oblidat la contrasenya?')))) : null,
    h('p', { class: 'small' }, mode === 'register' ? [t('Ja tens compte? '), h('a', { href: '#/login' }, t(t('Entra')))] : [t('Primer cop? '), h('a', { href: '#/register' }, t(t('Crea un compte')))]))));
}

function forgotView() {
  const email = h('input', { type: 'email', required: true, autocomplete: 'email', value: '' });
  const msg = h('div', { class: 'note info', hidden: true });
  const err = h('div', { class: 'errmsg' });
  const form = h('form', { onsubmit: async (e) => {
    e.preventDefault();
    err.textContent = '';
    try {
      const r = await api('POST', '/api/auth/forgot', { email: email.value });
      msg.textContent = r.message;
      msg.hidden = false;
    } catch (x) { err.textContent = x.message; }
  } }, h('label', { class: 'field' }, t(t('Correu electrònic del teu compte')), email), err, msg, h('button', { type: 'submit' }, t(t('Envia\'m l\'enllaç'))));
  mount(layout(h('div', { class: 'card auth-card' }, h('h1', {}, t(t('Recupera la contrasenya'))),
    h('p', { class: 'muted' }, t('T\'enviarem un enllaç per triar una contrasenya nova. Si el compte el vas crear amb Google o Facebook, també hi pots posar una contrasenya.')),
    form, h('p', { class: 'small' }, h('a', { href: '#/login' }, t(t('← Torna a l\'inici de sessió')))))));
}

function resetView(token) {
  const pass = h('input', { type: 'password', required: true, minlength: 10, autocomplete: 'new-password' });
  const pass2 = h('input', { type: 'password', required: true, minlength: 10, autocomplete: 'new-password' });
  const err = h('div', { class: 'errmsg' });
  const form = h('form', { onsubmit: async (e) => {
    e.preventDefault();
    err.textContent = '';
    if (pass.value !== pass2.value) { err.textContent = t(t('Les dues contrasenyes no coincideixen')); return; }
    try {
      await api('POST', '/api/auth/reset', { token, password: pass.value });
      state.user = null;
      toast(t(t('Contrasenya canviada. Ja pots iniciar sessió.')));
      go('#/login');
    } catch (x) { err.textContent = x.message; }
  } },
    h('label', { class: 'field' }, t(t('Contrasenya nova')), pass, h('div', { class: 'hint' }, t(t('Mínim 10 caràcters.')))),
    h('label', { class: 'field' }, t(t('Repeteix la contrasenya')), pass2), err, h('button', { type: 'submit' }, t(t('Desa la contrasenya'))));
  mount(layout(h('div', { class: 'card auth-card' }, h('h1', {}, t(t('Contrasenya nova'))),
    token ? form : h('div', { class: 'note bad' }, t(t('Falta l\'enllaç de recuperació. ')), h('a', { href: '#/forgot' }, t(t('Demana\'n un de nou')))))));
}

// ---------------------------------------------------------------- administració: llista
const SEXE_LABEL = { nen: 'Nen', nena: 'Nena', altre: 'Altre / no ho indica' };
const adminFilters = { q: '', week: '', tipus: '', pagament: '', docs: '', estat: '', contracte: '', sexe: '', edat_min: '', edat_max: '', temporada: '' };

/** Participants per edat i sexe (a partir de les inscripcions ja filtrades). */
function demographics(rows) {
  const cols = ['nen', 'nena', 'altre', 'sense'];
  const by = new Map();
  for (const r of rows) {
    const age = r.edat === null || r.edat === undefined ? 'sense' : r.edat;
    const row = by.get(age) ?? { nen: 0, nena: 0, altre: 0, sense: 0, total: 0 };
    row[cols.includes(r.sexe) ? r.sexe : 'sense']++;
    row.total++;
    by.set(age, row);
  }
  const ages = [...by.keys()].sort((a, b) => (a === 'sense') - (b === 'sense') || a - b);
  const tot = { nen: 0, nena: 0, altre: 0, sense: 0, total: 0 };
  for (const a of ages) for (const k of Object.keys(tot)) tot[k] += by.get(a)[k];
  return { ages, by, tot, rows };
}
/** Franges que demana la Generalitat. */
const BANDS = [['3 a 5 anys', 3, 5], ['6 a 9 anys', 6, 9], ['10 a 12 anys', 10, 12], ['13 a 15 anys', 13, 15], ['16 a 17 anys', 16, 17]];
function bandDemo(rows) {
  const keys = ['nen', 'nena', 'altre', 'sense', 'total'];
  const out = BANDS.map(([label]) => [label, Object.fromEntries(keys.map((k) => [k, 0]))]);
  const other = ['Fora de franja', Object.fromEntries(keys.map((k) => [k, 0]))];
  for (const r of rows) {
    const i = BANDS.findIndex(([, lo, hi]) => r.edat !== null && r.edat !== undefined && r.edat >= lo && r.edat <= hi);
    const cell = i >= 0 ? out[i][1] : other[1];
    const sx = ['nen', 'nena', 'altre'].includes(r.sexe) ? r.sexe : 'sense';
    cell[sx]++; cell.total++;
  }
  return [...out, other].filter(([label, c]) => label !== other[0] || c.total > 0);
}
const DEMO_HEAD = ['Edat', 'Nens', 'Nenes', 'Altre / no indica', 'Sense dada', 'Total'];
function demoCsv(d) {
  const line = (a, r) => [a === 'sense' ? 'Sense data de naixement' : a, r.nen, r.nena, r.altre, r.sense, r.total].join(';');
  const bands = bandDemo(d.rows).map(([l, c]) => [l, c.nen, c.nena, c.altre, c.sense, c.total].join(';'));
  return '\uFEFF' + [DEMO_HEAD.join(';'), ...d.ages.map((a) => line(a, d.by.get(a))), line('TOTAL', d.tot), '', 'Franja;Nens;Nenes;Altre / no indica;Sense dada;Total', ...bands].join('\r\n') + '\r\n';
}
async function adminListView() {
  const cat = state.catalog;
  const tableBox = h('div', { class: 'tablewrap' });
  const summaryBox = h('div', { class: 'muted small' });
  const demoBox = h('details', { class: 'card' });
  function renderDemo(rows) {
    const d = demographics(rows);
    const csv = h('button', { class: 'btn secondary', type: 'button', onclick: () => {
      const a = h('a', { href: URL.createObjectURL(new Blob([demoCsv(d)], { type: 'text/csv;charset=utf-8' })), download: 'participants-per-edat-i-sexe.csv' });
      document.body.append(a); a.click(); a.remove();
    } }, 'Descarrega taula (CSV)');
    demoBox.replaceChildren(...[
      h('summary', { class: 'demo-summary' }, h('strong', {}, 'Participants per edat i sexe'), ' (desplega per veure-ho)'),
      h('div', { class: 'spread' }, csv),
      h('p', { class: 'muted small' }, "Segons els filtres de dalt (per exemple, filtra per setmana o per 'Enviada'). L'edat és la que té el participant el primer dia de la seva primera setmana de casal."),
      rows.length ? h('div', {}, h('h3', {}, 'Per franges d\'edat'), h('table', { class: 'grid' },
        h('thead', {}, h('tr', {}, ['Franja', 'Nens', 'Nenes', 'Altre / no indica', 'Sense dada', 'Total'].map((t) => h('th', {}, t)))),
        h('tbody', {}, bandDemo(rows).map(([label, c]) => h('tr', {}, h('td', {}, label), ...['nen', 'nena', 'altre', 'sense', 'total'].map((k) => h('td', { class: 'num' }, String(c[k])))))))) : null,
      rows.length ? h('h3', {}, 'Per edat') : null,
      rows.length ? h('table', { class: 'grid' },
        h('thead', {}, h('tr', {}, DEMO_HEAD.map((t) => h('th', {}, t)))),
        h('tbody', {},
          d.ages.map((a) => h('tr', {}, h('td', {}, a === 'sense' ? 'Sense data' : `${a} anys`), ...['nen', 'nena', 'altre', 'sense', 'total'].map((k) => h('td', { class: 'num' }, String(d.by.get(a)[k]))))),
          h('tr', {}, h('td', {}, h('strong', {}, 'Total')), ...['nen', 'nena', 'altre', 'sense', 'total'].map((k) => h('td', { class: 'num' }, h('strong', {}, String(d.tot[k]))))))) : h('p', { class: 'muted' }, 'Cap participant amb aquests filtres.')].filter(Boolean));
  }
  const exportLink = h('a', { class: 'btn secondary', href: '#' }, 'Exporta CSV (Excel)');
  const selIds = new Set();
  const selCount = h('span', { class: 'small muted' }, '');
  const exportSeleccio = async () => {
    if (!selIds.size) return toast('Selecciona almenys una inscripció', true);
    try {
      const res = await fetch('/api/admin/export-seleccio.xlsx', { method: 'POST', credentials: 'same-origin', headers: { 'X-Requested-With': 'fetch', 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: [...selIds] }) });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error?.message ?? 'No s\'ha pogut exportar');
      const a = h('a', { href: URL.createObjectURL(await res.blob()), download: 'seleccio.xlsx' });
      document.body.append(a); a.click(); a.remove();
    } catch (e) { toast(e.message, true); }
  };
  const selXlsxBtn = h('button', { class: 'secondary', type: 'button', onclick: exportSeleccio }, 'Exporta la selecció a Excel');
  const updateSel = () => {
    selCount.textContent = selIds.size ? `${selIds.size} seleccionades` : '';
  };
  const weekLink = h('a', { class: 'btn accent', href: '#', hidden: true }, 'Exporta la setmana (Excel)');
  const weekPdfLink = h('a', { class: 'btn accent', href: '#', hidden: true }, 'Exporta la setmana (PDF)');
  const propostaBox = h('div', { hidden: true });
  /** Proposta de grups de la setmana: es mostra i només s'aplica si l'administració ho confirma. */
  async function showProposta() {
    try {
      const p = await api('GET', `/api/admin/grups/proposta?${new URLSearchParams(Object.entries(adminFilters).filter(([, v]) => v)).toString()}`);
      propostaBox.hidden = false;
      propostaBox.replaceChildren(h('div', { class: 'card' },
        h('h3', {}, `Proposta de grups · ${p.total} infants`),
        p.grups.length
          ? h('ul', {}, p.grups.map((g) => h('li', {}, h('strong', {}, g.code), ` (${g.torn === 'mati' ? 'matí' : 'tarda'}, ${g.edat} anys, ${g.membres.length} infants): ${g.membres.join(', ')}`)))
          : h('p', {}, 'Cap infant amb torn i edat per agrupar.'),
        p.avisos.length
          ? h('div', {}, h('h4', {}, `Avisos (${p.avisos.length})`), h('ul', {}, p.avisos.map((a) => h('li', {}, h('strong', {}, a.nom), ': ', a.textos.join(' · ')))))
          : h('p', {}, 'Cap avís.'),
        h('div', { class: 'row tight' },
          h('button', { class: 'btn accent', type: 'button', onclick: async () => {
            if (!confirm(`Aplicar la proposta? Sobreescriu els codis de grup actuals d'aquesta setmana.`)) return;
            try {
              const r = await api('POST', '/api/admin/grups/aplica', { week: adminFilters.week });
              toast(`Grups aplicats a ${r.updated} inscripcions`);
              propostaBox.hidden = true;
              load();
            } catch (e) { toast(e.message, true); }
          } }, 'Aplica la proposta'),
          h('button', { class: 'btn', type: 'button', onclick: () => { propostaBox.hidden = true; } }, 'Tanca'))));
    } catch (e) { toast(e.message, true); }
  }
  const propostaBtn = h('button', { class: 'btn', type: 'button', hidden: true, onclick: showProposta }, 'Proposta de grups');
  const codisList = h('datalist', { id: 'codis-grups' });
  let monitorCodes = [];
  api('GET', '/api/admin/settings').then(({ settings }) => {
    monitorCodes = Object.keys(parseMonitorsFront(settings?.org?.grups_monitors));
    codisList.replaceChildren(...monitorCodes.map((c) => h('option', { value: c })));
  }).catch(() => {});
  /** Grup de matí o de tarda d'aquesta inscripció per a la setmana filtrada (es desa en canviar-lo). */
  const gcell = (r, key) => {
    const wk = adminFilters.week;
    return h('td', {}, h('input', {
      type: 'text', list: 'codis-grups', maxlength: 20, size: 6, value: r.grups?.[wk]?.[key] ?? '', placeholder: '—',
      onchange: async (e) => {
        const cur = r.grups?.[wk] ?? { mati: '', tarda: '' };
        const next = { ...cur, [key]: e.target.value.trim() };
        try {
          await api('PATCH', `/api/inscriptions/${r.id}`, { admin: { grups: { [wk]: next } } });
          r.grups = { ...(r.grups ?? {}), [wk]: next };
          toast('Desat ✓');
        } catch (err) { toast(err.message, true); }
      },
    }));
  };
  const qs = () => new URLSearchParams(Object.entries(adminFilters).filter(([, v]) => v)).toString();
  let timer;
  async function load() {
    exportLink.href = `/api/admin/export.csv?${qs()}`;
    weekLink.hidden = !adminFilters.week;
    weekPdfLink.hidden = !adminFilters.week;
    propostaBtn.hidden = !adminFilters.week;
    if (!adminFilters.week) propostaBox.hidden = true;
    weekLink.href = `/api/admin/export-setmana.xlsx?${qs()}`;
    weekPdfLink.href = `/api/admin/export-setmana.pdf?${qs()}`;
    try {
      const { inscriptions, seasons } = await api('GET', `/api/admin/inscriptions?${qs()}`);
      fillSeasons(seasons ?? []);
      const pend = inscriptions.reduce((s, r) => s + Math.max(0, r.pendent_de_pagament), 0);
      const nExp = inscriptions.filter((r) => r.docs_caducats.length).length;
      renderDemo(inscriptions);
      updateSel();
      summaryBox.textContent = `${inscriptions.length} inscripcions · Total pendent de cobrar: ${fmtEur(pend)}` + (nExp ? ` · ⚠ ${nExp} amb documents caducats` : '');
      if (adminFilters.week) {
        const extra = [...new Set(inscriptions.flatMap((r) => Object.values(r.grups ?? {}).flatMap((g) => [g.mati, g.tarda])).filter(Boolean)), ...monitorCodes];
        codisList.replaceChildren(...[...new Set(extra)].map((c) => h('option', { value: c })));
      }
      tableBox.replaceChildren(codisList, propostaBox, h('table', { class: 'grid' },
        h('thead', {}, h('tr', {}, h('th', {}, h('input', { type: 'checkbox', title: 'Selecciona totes', checked: inscriptions.length > 0 && inscriptions.every((r) => selIds.has(r.id)), onchange: (e) => { inscriptions.forEach((r) => (e.target.checked ? selIds.add(r.id) : selIds.delete(r.id))); load(); } })), ['Participant', 'Tutor/a', 'Contacte', 'Setmanes', 'Casal', 'Total', 'Pagat', 'Pendent', 'Pagament', 'Contractació', 'Docs', 'Samarreta', 'Estat', ...(adminFilters.week ? ['Grup matí', 'Grup tarda', 'Avís de grup'] : []), ''].map((t) => h('th', {}, t)))),
        h('tfoot', {}, (() => {
          const sum = (f) => inscriptions.reduce((s, r) => s + (f(r) || 0), 0);
          const n = inscriptions.length;
          const enviades = inscriptions.filter((r) => r.status === 'submitted').length;
          const incompletes = inscriptions.filter((r) => !r.docs_completa).length;
          const entregades = inscriptions.filter((r) => r.samarreta_entregada).length;
          const diesB = sum((r) => r.dies_baixa);
          const cells = [`${n} inscripcions`, '', '', '', '', fmtEur(sum((r) => r.valor_total)), fmtEur(sum((r) => r.imports_pagats)),
            fmtEur(sum((r) => Math.max(0, r.pendent_de_pagament))), sum((r) => r.retornable) ? `Retornable ${fmtEur(sum((r) => r.retornable))}` : '',
            diesB ? `${diesB} dies de baixa` : '', `${incompletes} amb docs pendents`, `${entregades} samarretes`, `${enviades} enviades`];
          return h('tr', { class: 'totals' }, cells.map((c, i) => h('td', { class: [5, 6, 7].includes(i) ? 'num' : 'small' }, i === 0 ? h('strong', {}, c) : c)),
            ...(adminFilters.week ? [h('td', {}), h('td', {}), h('td', {})] : []), h('td', {}));
        })()),
        h('tbody', {}, inscriptions.map((r) => h('tr', { class: r.grup_o_amics ? 'row-grup' : '' },
          h('td', {}, h('input', { type: 'checkbox', checked: selIds.has(r.id), onchange: (e) => { e.target.checked ? selIds.add(r.id) : selIds.delete(r.id); updateSel(); } })),
          h('td', {}, h('strong', {}, `${r.infant_cognoms}, ${r.infant_nom}`),
            r.grup_o_amics ? h('div', { class: 'small' }, chip(r.amics ? `Amics (${r.amics})` : 'Grup', 'warn')) : null),
          h('td', {}, `${r.tutor_nom} ${r.tutor_cognoms}`),
          h('td', {}, r.telefon_1, h('div', { class: 'small muted' }, r.email)),
          h('td', {}, `M:${r.setmanes_mati.length} T:${r.setmanes_tarda.length}`),
          h('td', { class: 'small' }, r.tipus.join(', ')),
          h('td', { class: 'num' }, fmtEur(r.valor_total)), h('td', { class: 'num' }, fmtEur(r.imports_pagats)), h('td', { class: 'num' }, fmtEur(r.pendent_de_pagament)),
          h('td', {}, r.pagament_estat === 'pagat' ? chip('Pagat', 'ok') : chip('Pendent', 'warn')),
          h('td', {}, contractChip(r.contract_status), r.num_rebut ? h('div', { class: 'small muted' }, r.num_rebut) : r.num_pressupost ? h('div', { class: 'small muted' }, r.num_pressupost) : null),
          h('td', {}, r.docs_caducats.length ? chip(`⚠ Caducat: ${r.docs_caducats.map((k) => t(DOC_SHORT[k] ?? k)).join(', ')}`, 'bad') : r.docs_completa ? chip('Completa', 'ok') : chip('Incompleta', 'warn')),
          h('td', {}, r.samarreta_entregada ? chip('Entregada', 'ok') : chip('Pendent', 'grey'), r.segona_samarreta ? h('div', { class: 'small' }, chip('⚠ 2a samarreta', 'warn')) : null),
          h('td', {}, r.status === 'submitted' ? chip('Enviada', 'ok') : chip('Esborrany', 'grey')),
          ...(adminFilters.week ? [gcell(r, 'mati'), gcell(r, 'tarda'), h('td', { class: 'small' }, r.avis_grup ? chip(r.avis_grup, 'bad') : '')] : []),
          h('td', {}, h('a', { class: 'btn small', href: `#/admin/i/${r.id}` }, 'Obre')))))));
    } catch (e) { toast(e.message, true); }
  }
  const sel = (key, label, opts) => h('label', { class: 'field' }, label, h('select', { onchange: (e) => { adminFilters[key] = e.target.value; load(); } }, h('option', { value: '' }, 'Tots'), opts.map(([v, l]) => h('option', { value: v, selected: adminFilters[key] === v }, l))));
  const seasonSel = h('select', { onchange: (e) => { adminFilters.temporada = e.target.value; load(); } }, h('option', { value: '' }, 'Totes'));
  const fillSeasons = (years) => seasonSel.replaceChildren(h('option', { value: '' }, 'Totes'),
    years.map((y) => h('option', { value: String(y), selected: String(y) === adminFilters.temporada }, String(y))));
  const numFilter = (key, label) => h('label', { class: 'field' }, label, h('input', { type: 'number', min: '0', max: '2100', value: adminFilters[key], oninput: (e) => { adminFilters[key] = e.target.value; clearTimeout(timer); timer = setTimeout(load, 300); } }));
  mount(layout(h('div', {},
    h('div', { class: 'spread' }, h('h1', {}, 'Inscripcions'), h('div', { class: 'row tight' }, selCount, selXlsxBtn, weekLink, weekPdfLink, propostaBtn, exportLink)),
    h('div', { class: 'card' }, h('div', { class: 'filters' },
      h('label', { class: 'field' }, 'Cerca (nom, DNI, correu)', h('input', { type: 'text', value: adminFilters.q, oninput: (e) => { adminFilters.q = e.target.value; clearTimeout(timer); timer = setTimeout(load, 300); } })),
      sel('week', 'Setmana', cat.weeks.map((w) => [w.id, w.label])),
      sel('tipus', 'Tipus de casal', (cat.casal_types_all ?? cat.casal_types).map((t) => [t, t])),
      sel('pagament', 'Pagament', [['pendent', 'Pendent'], ['pagat', 'Pagat']]),
      sel('docs', 'Documentació', [['completa', 'Completa'], ['incompleta', 'Incompleta'], ['caducats', '⚠ Amb documents caducats']]),
      sel('contracte', 'Contractació', Object.entries(CONTRACT_LABEL).map(([v, [l]]) => [v, l])),
      sel('estat', 'Estat', [['submitted', 'Enviada'], ['draft', 'Esborrany']]),
      sel('sexe', 'Sexe', [...Object.entries(SEXE_LABEL), ['sense', 'Sense indicar']]),
      numFilter('edat_min', 'Edat des de'), numFilter('edat_max', 'Edat fins a'), h('label', { class: 'field' }, 'Temporada', seasonSel)),
      summaryBox), demoBox, tableBox), { wide: true }));
  load();
}

// ---------------------------------------------------------------- administració: fitxa detallada
async function adminDetailView(id) {
  const { inscription } = await api('GET', `/api/inscriptions/${id}`);
  const ctx = makeCtx(inscription, { isAdmin: true });
  const box = h('div', {});
  const alertBox = h('div', {});
  const title = [inscription.participant.infant_nom, inscription.participant.infant_cognoms].filter(Boolean).join(' ') || 'Inscripció';

  // pagaments
  const max = state.catalog.max_payments;
  const pays = Array.from({ length: max }, (_, i) => {
    const p = inscription.pagaments.find((x) => x.numero_pagament === i + 1);
    return { import: p ? String(p.import) : '', data: p?.data_pagament ?? '', metode: p?.metode_pagament ?? '', obs: p?.observacions ?? '' };
  });
  const adm = { ...ctx.rec.admin };
  // Baixes per dies: el preu surt del casal i la part no retornada es deu
  const addDaysISO = (iso, n) => new Date(Date.parse(iso) + n * 86400000).toISOString().slice(0, 10);
  const baixesCard = () => {
    const c = ctx.rec;
    const attended = new Set([...(c.calendar?.setmanes_mati ?? []), ...(c.calendar?.setmanes_tarda ?? [])]);
    const done = new Set((c.baixes ?? []).map((b) => b.date));
    const picked = new Set();
    let tipus = 'antelacio';
    const motiu = h('input', { type: 'text', placeholder: 'Motiu (opcional)', maxlength: 300, style: 'min-width:16em' });
    const out = h('div', {});
    const dies = state.catalog.weeks.filter((w) => attended.has(w.id)).flatMap((w) => [0, 1, 2, 3, 4].map((i) => addDaysISO(w.start, i)));
    const llista = h('div', { class: 'row' }, dies.map((d) => h('label', { class: 'field small' + (done.has(d) ? ' muted' : '') },
      h('input', { type: 'checkbox', disabled: done.has(d), onchange: (e) => (e.target.checked ? picked.add(d) : picked.delete(d)) }),
      ` ${fmtDate(d)}${done.has(d) ? ' (de baixa)' : ''}`)));
    const eur2 = (v) => `${Number(v ?? 0).toFixed(2)} €`;
    const taula = (rows) => h('table', { class: 'grid' },
      h('thead', {}, h('tr', {}, ['Dia', 'Retorn', 'Casal', 'Dinar', 'Es retorna', 'Es deu'].map((x) => h('th', {}, x)))),
      h('tbody', {}, rows.map((r) => h('tr', {}, h('td', {}, fmtDate(r.date)), h('td', {}, `${r.pct}%`), h('td', {}, eur2(r.casal)), h('td', {}, eur2(r.dinar)), h('td', {}, eur2(r.refund)), h('td', {}, eur2(r.penalty))))));
    const avis = h('input', { type: 'checkbox', checked: true });
    const send = async (dry) => {
      if (!picked.size) return toast('Tria almenys un dia', true);
      try {
        const r = await api('POST', `/api/inscriptions/${c.id}/baixes`, { dates: [...picked], tipus, motiu: motiu.value, dry, avis: avis.checked });
        if (dry) {
          const tot = r.preview.reduce((s, x) => s + x.refund, 0);
          out.replaceChildren(taula(r.preview), h('p', {}, h('strong', {}, `Es retornaria: ${eur2(tot)}`), ' — la resta es deu com a penalització.'));
        } else {
          toast('Baixa registrada');
          location.reload();
        }
      } catch (e) { toast(e.message, true); }
    };
    const registrades = (c.baixes ?? []).length ? h('table', { class: 'grid' },
      h('thead', {}, h('tr', {}, ['Dia', 'Tipus', 'Retorn', 'Es retorna', 'Motiu', ''].map((x) => h('th', {}, x)))),
      h('tbody', {}, c.baixes.map((b) => h('tr', {}, h('td', {}, fmtDate(b.date)), h('td', {}, b.tipus === 'medica' ? 'Mèdica' : 'Antelació'), h('td', {}, `${b.pct}%`), h('td', {}, eur2(b.refund)), h('td', {}, b.motiu ?? ''),
        h('td', {}, h('button', { class: 'small danger', onclick: async () => {
          if (!confirm(`Desfer la baixa del dia ${fmtDate(b.date)}?`)) return;
          try { await api('DELETE', `/api/inscriptions/${c.id}/baixes/${b.date}`); location.reload(); } catch (e) { toast(e.message, true); }
        } }, 'Desfer')))))) : h('p', { class: 'muted small' }, 'Cap baixa registrada.');
    return h('div', { class: 'card' }, h('h2', {}, 'Baixes per dies'),
      h('p', { class: 'small muted' }, 'Tria els dies que el participant no vindrà. El cost del dia (casal i dinar) surt del preu; la devolució es calcula dia a dia: 100% amb 7 dies o més d\'antelació, 50% amb 6 o menys, 0% dels dies ja fets. Baixa mèdica amb certificat: 100% dels dies pendents.'),
      h('div', { class: 'row' }, h('label', { class: 'field' }, 'Tipus', h('select', { onchange: (e) => (tipus = e.target.value) },
        h('option', { value: 'antelacio' }, 'Anul·lació (regla d\'antelació)'), h('option', { value: 'medica' }, 'Baixa mèdica amb certificat'))), motiu),
      llista,
      h('label', { class: 'row tight' }, avis, ' Envia un avís per correu a la família en confirmar (en l\'idioma de la família)'),
      h('div', { class: 'row' }, h('button', { type: 'button', onclick: () => send(true) }, 'Calcula la devolució'), h('button', { type: 'button', class: 'accent', onclick: () => send(false) }, 'Confirma la baixa')),
      out,
      h('h3', {}, 'Baixes registrades'), registrades);
  };
  const codiCard = () => {
    const cod = ctx.rec.codi;
    return h('div', { class: 'card' }, h('h2', {}, 'Codi de descompte'),
      cod ? h('p', {}, 'Codi aplicat: ', h('strong', {}, cod.codi), ` (${cod.pct}%) `, h('button', { class: 'small danger', onclick: async () => {
        if (!confirm('Treure el codi d\'aquesta inscripció? Els pressupostos oberts quedaran invalidats.')) return;
        try { await api('DELETE', `/api/inscriptions/${id}/codi`); location.reload(); } catch (e) { toast(e.message, true); }
      } }, 'Treu el codi'))
        : h('p', { class: 'muted small' }, 'Cap codi aplicat.'),
      h('p', { class: 'small muted' }, 'La família pot aplicar un codi abans de contractar. Aquí el pots treure si cal (mal ús o error).'));
  };
  const subvencioCard = () => {
    const cur = ctx.rec.subvencio?.pct ?? 0;
    const sel = h('select', {}, h('option', { value: '0' }, 'Sense subvenció'),
      h('option', { value: '75' }, 'Subvenció del 75 % (la família paga el 25 %)'),
      h('option', { value: '100' }, 'Subvenció del 100 % (la família no paga)'));
    sel.value = String(cur);
    const acceptat = (ctx.rec.contract?.quotes ?? []).some((q) => q.status === 'acceptat');
    return h('div', { class: 'card' }, h('h2', {}, 'Subvenció'),
      h('p', { class: 'small muted' }, 'El 100 % cal amb certificat de serveis socials; el 75 % amb l\'acord de subvenció. No es pot canviar amb un pressupost acceptat (cal anul·lar-lo abans).'),
      h('div', { class: 'row' }, h('label', { class: 'field' }, 'Subvenció', sel), h('button', { class: 'accent', onclick: async () => {
        try { await api('POST', `/api/admin/inscriptions/${id}/subvencio`, { pct: Number(sel.value) }); toast('Subvenció desada'); location.reload(); } catch (e) { toast(e.message, true); }
      } }, 'Desa la subvenció')),
      cur && acceptat ? h('p', {}, h('a', { class: 'btn secondary small', href: `/api/inscriptions/${id}/justificant-subvencio` }, 'Descarrega el justificant (Word)')) : null);
  };
  const pendLine = h('div', { class: 'econ' });
  const updatePend = () => pendLine.replaceChildren(...[['Total', ctx.rec.economy.valor_total], ['Pagat', ctx.rec.economy.imports_pagats], ['Pendent', ctx.rec.economy.pendent_de_pagament]].flatMap(([l, v], i) => [h('div', { class: i === 2 ? 'pend' : '' }, l), h('div', { class: `num ${i === 2 ? 'pend' : ''}` }, fmtEur(v))]));
  const prevRefresh = ctx.refreshEco;
  ctx.refreshEco = () => { prevRefresh(); updatePend(); };
  updatePend();

  async function savePays() {
    const rows = pays.map((p, i) => ({ numero_pagament: i + 1, import: p.import, data_pagament: p.data, metode_pagament: p.metode, observacions: p.obs })).filter((r) => r.import !== '' && r.import !== null);
    try {
      const { inscription: srv } = await api('PATCH', `/api/inscriptions/${id}`, { pagaments: rows });
      ctx.applyServer(srv);
      toast('Pagaments desats');
    } catch (e) { toast(e.message, true); }
  }
  async function saveAdmin() {
    try {
      const { inscription: srv } = await api('PATCH', `/api/inscriptions/${id}`, { admin: { control_samarretes_entregades: adm.control_samarretes_entregades, talla_verificada: adm.talla_verificada, notes: adm.notes, dte_override: adm.dte_override === '' ? null : adm.dte_override, tier_override: adm.tier_override ?? '' } });
      ctx.applyServer(srv);
      toast('Camps interns desats');
    } catch (e) { toast(e.message, true); }
  }

  const payTable = () => h('table', { class: 'payrows' },
    h('thead', {}, h('tr', {}, ['Pagament', 'Import (€)', 'Data', 'Mètode', 'Observacions'].map((t) => h('th', {}, t)))),
    h('tbody', {}, pays.map((p, i) => h('tr', {},
      h('td', {}, `${i + 1}º pagament`),
      h('td', {}, h('input', { type: 'number', step: '0.01', min: '0', value: p.import, oninput: (e) => (p.import = e.target.value) })),
      h('td', {}, h('input', { type: 'date', value: p.data, oninput: (e) => (p.data = e.target.value) })),
      h('td', {}, h('select', { onchange: (e) => (p.metode = e.target.value) }, h('option', { value: '' }, '—'), state.catalog.payment_methods.map((m) => h('option', { value: m, selected: p.metode === m }, m)))),
      h('td', {}, h('input', { type: 'text', maxlength: 500, value: p.obs, oninput: (e) => (p.obs = e.target.value) }))))));

  const consentRows = ['accepta_privacitat', 'accepta_salut', 'accepta_newsletter'].map((k) => {
    const c = ctx.rec.consents?.[k];
    return h('tr', {}, h('td', {}, k), h('td', {}, c ? (c.value === true ? 'Sí' : c.value === false ? 'No' : '—') : '—'), h('td', {}, c ? fmtDateTime(c.ts) : ''), h('td', {}, c?.ip ?? ''));
  });

  function contractCard() {
    const k = ctx.rec.contract;
    const run = async (fn) => { try { const r = await fn(); if (r?.inscription) ctx.applyServer(r.inscription); ctx.rerender(); } catch (e) { toast(e.message, true); } };
    const accepted = k.quotes.find((q) => q.id === k.accepted_quote_id);
    return h('div', { class: 'card' }, h('h2', {}, 'Contractació ', contractChip(k.status)),
      k.quotes.length ? h('table', { class: 'grid' }, h('thead', {}, h('tr', {}, ['Pressupost', 'Data', 'Tarifa', 'Total', 'Estat', ''].map((t) => h('th', {}, t)))),
        h('tbody', {}, k.quotes.map((q) => h('tr', {}, h('td', {}, q.number), h('td', {}, fmtDateTime(q.created_at)), h('td', {}, q.tier.label), h('td', { class: 'num' }, fmtEur(q.economy.valor_total)),
          h('td', {}, q.status + (q.accepted_at ? ` (${fmtDateTime(q.accepted_at)})` : '')), h('td', {}, h('a', { class: 'btn secondary small', href: `/api/inscriptions/${id}/quotes/${q.id}/pdf` }, 'PDF')))))) : h('p', { class: 'muted' }, 'La família encara no ha generat cap pressupost.'),
      h('div', { class: 'row tight' },
        k.quotes.some((q) => ['emes', 'acceptat'].includes(q.status)) && !k.receipt ? h('button', { class: 'danger small', onclick: async () => { const reason = prompt('Motiu de l\'anul·lació (opcional). Es desbloquejaran les setmanes i la tarifa.'); if (reason === null) return; await run(() => api('POST', `/api/admin/inscriptions/${id}/quotes/cancel`, { reason })); } }, 'Anul·la el pressupost') : null,
        accepted && !k.receipt ? h('button', { class: 'accent', onclick: async () => { if (!confirm('Confirmar l\'alta i emetre la factura? Cal que estigui tot cobrat i els documents validats.')) return; await run(() => api('POST', `/api/admin/inscriptions/${id}/alta`, {})); } }, 'Confirma l\'alta i emet la factura') : null,
        k.receipt ? h('a', { class: 'btn', href: `/api/inscriptions/${id}/receipt.pdf` }, `Factura ${k.receipt.number} (PDF)`) : null),
      accepted && !k.receipt ? h('p', { class: 'muted small' }, 'Registra els pagaments a sota; l\'alta només es pot confirmar si queda 0 € pendent i els documents obligatoris estan validats.') : null);
  }
  function draw() {
    ctx.ecoBoxes = [];
    alertBox.replaceChildren(...(ctx.rec.docs_caducats?.length ? [h('div', { class: 'note bad' }, h('strong', {}, '⚠ Documents caducats: '), ctx.rec.docs_caducats.map((k) => t(DOC_SHORT[k] ?? k)).join(', '))] : []));
    box.replaceChildren(
      contractCard(),
      h('div', { class: 'card' }, h('h2', {}, 'Resum econòmic i pagaments'), econBox(ctx), h('h3', {}, 'Control de pagaments'), h('div', { class: 'tablewrap' }, payTable()),
        h('p', {}, h('button', { onclick: savePays }, 'Desa els pagaments'))),
      baixesCard(),
      codiCard(),
      subvencioCard(),
      h('div', { class: 'card' }, h('h2', {}, 'Gestió interna'),
        h('label', { class: 'field' }, h('span', {}, h('input', { type: 'checkbox', style: '', checked: adm.control_samarretes_entregades, onchange: (e) => (adm.control_samarretes_entregades = e.target.checked) }), ' Samarreta entregada')),
        h('div', { class: 'row' },
          h('label', { class: 'field' }, `Talla verificada (indicada: ${ctx.rec.participant.talla_samarreta || '—'})`, h('select', { onchange: (e) => (adm.talla_verificada = e.target.value) }, h('option', { value: '' }, '—'), state.catalog.shirt_sizes.map((s) => h('option', { value: s, selected: adm.talla_verificada === s }, s)))),
          h('label', { class: 'field' }, 'Descompte manual (%) — buit = automàtic', h('input', { type: 'number', min: '0', max: '100', step: '0.5', value: adm.dte_override ?? '', oninput: (e) => (adm.dte_override = e.target.value) }),
            h('div', { class: 'hint' }, `Automàtic: ${state.catalog.discounts.monoparental_percent}% si és família monoparental i el document està validat. Aquí també es poden aplicar descomptes per germans.`))),
        h('label', { class: 'field' }, 'Tarifa (buit = automàtica segons la data)', h('select', { onchange: (e) => (adm.tier_override = e.target.value) }, h('option', { value: '' }, 'Automàtica'), state.catalog.tiers.map((t) => h('option', { value: t.id, selected: adm.tier_override === t.id }, t.label))),
          h('div', { class: 'hint' }, 'Només s\'aplica mentre no hi hagi un pressupost acceptat (aleshores la tarifa queda fixada).')),
        h('label', { class: 'field' }, 'Notes internes (no visibles per a la família)', h('textarea', { oninput: (e) => (adm.notes = e.target.value) }, adm.notes ?? '')),
        h('button', { onclick: saveAdmin }, 'Desa els camps interns')),
      h('div', { class: 'card' }, h('h2', {}, 'Documents'), stepDocs(ctx)),
      h('div', { class: 'card' }, h('h2', {}, 'Dades del tutor/a'), stepTutor(ctx)),
      h('div', { class: 'card' }, h('h2', {}, 'Participant'), stepParticipant(ctx)),
      h('div', { class: 'card' }, h('h2', {}, 'Logística, acollida, recollida i setmanes'), stepLogistics(ctx)),
      h('div', { class: 'card' }, h('h2', {}, 'Consentiments (registre legal, només lectura)'),
        h('table', { class: 'grid' }, h('thead', {}, h('tr', {}, ['Consentiment', 'Valor', 'Data i hora', 'IP'].map((t) => h('th', {}, t)))), h('tbody', {}, consentRows))));
  }
  ctx.rerender = () => { const y = window.scrollY; draw(); window.scrollTo(0, y); };
  draw();
  // els camps dels formularis hereten l'estat guardat; el desat automàtic aplica a tutor/participant/logística/calendari
  mount(layout(h('div', {},
    h('div', { class: 'spread' }, h('h1', {}, title, ' ', inscription.status === 'submitted' ? chip('Enviada', 'ok') : chip('Esborrany', 'grey')), h('div', { class: 'row tight' }, ctx.saveEl, h('a', { class: 'btn secondary', href: `/api/admin/inscriptions/${id}/zip` }, 'Descarrega ZIP'), h('a', { class: 'btn secondary', href: '#/admin' }, '← Llista'))),
    h('p', { class: 'muted small' }, `Creada ${fmtDateTime(inscription.created_at)} · Última modificació ${fmtDateTime(inscription.updated_at)}`),
    alertBox, box), { wide: true }));
}

async function placesView() {
  const { weeks: info } = await api('GET', '/api/admin/places');
  const { tipus, weeks } = info;
  const inputs = new Map();
  const cell = (key, max) => {
    const inp = h('input', { type: 'number', min: '0', max: '9999', step: '1', value: max ?? '', placeholder: '∞', style: 'width:5em' });
    inputs.set(key, inp);
    return inp;
  };
  const save = async () => {
    const places = Object.fromEntries([...inputs.entries()].map(([k, inp]) => [k, inp.value === '' ? null : Number(inp.value)]));
    try { await api('PUT', '/api/admin/places', { places }); toast('Places desades'); location.reload(); } catch (e) { toast(e.message, true); }
  };
  mount(layout(h('div', {},
    h('div', { class: 'spread' }, h('h1', {}, 'Places per setmana i tipus'), h('a', { href: '#/admin' }, '← Llista')),
    h('div', { class: 'card' },
      h('p', { class: 'small muted' }, 'Màxim de places per a cada setmana i tipus de casal (infants amb inscripció enviada). Buit = sense límit (∞). La tarda és una columna pròpia. Quan una setmana i tipus són plens, les famílies no els poden afegir; l\'administració sí.'),
      h('div', { class: 'tablewrap' }, h('table', { class: 'grid' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Setmana'), tipus.map((t) => h('th', {}, t)))),
        h('tbody', {}, weeks.map((w) => h('tr', {}, h('td', {}, w.label),
          w.buckets.map((b) => h('td', { title: `${b.ocupades} ocupades` }, cell(b.key, b.max), h('div', { class: 'small muted' }, `${b.ocupades} ocup.`)))))))),
      h('p', {}, h('button', { class: 'accent', onclick: save }, 'Desa les places')))), { wide: true }));
}

async function codisView() {
  const { codis } = await api('GET', '/api/admin/codis');
  const pct = h('select', {}, [10, 15, 20, 25, 50].map((x) => h('option', { value: String(x) }, `${x} %`)));
  const genera = async () => {
    try {
      const r = await api('POST', '/api/admin/codis', { pct: Number(pct.value) });
      toast(`Codi creat: ${r.codi}`);
      location.reload();
    } catch (e) { toast(e.message, true); }
  };
  const taula = h('table', { class: 'grid' },
    h('thead', {}, h('tr', {}, ['Codi', 'Descompte', 'Creat', 'Estat', ''].map((x) => h('th', {}, x)))),
    h('tbody', {}, codis.map((c) => h('tr', {}, h('td', {}, h('code', {}, c.codi)), h('td', {}, `${c.pct}%`), h('td', {}, fmtDateTime(c.created_at)),
      h('td', {}, c.actiu ? 'Actiu' : 'Desactivat'),
      h('td', {}, h('button', { class: 'small', onclick: async () => {
        try { await api('POST', `/api/admin/codis/${c.codi}/actiu`, { actiu: !c.actiu }); location.reload(); } catch (e) { toast(e.message, true); }
      } }, c.actiu ? 'Desactiva' : 'Activa'))))));
  mount(layout(h('div', {},
    h('div', { class: 'spread' }, h('h1', {}, 'Codis de descompte'), h('a', { href: '#/admin' }, '← Llista')),
    h('div', { class: 'card' }, h('h2', {}, 'Genera un codi'),
      h('p', { class: 'small muted' }, 'Els codis són per a tothom i es poden usar tantes vegades com calgui. Només s\'aplica el descompte més alt entre el codi i els descomptes familiars (no s\'acumulen). Es poden desactivar quan convingui.'),
      h('div', { class: 'row' }, h('label', { class: 'field' }, 'Descompte', pct), h('button', { class: 'accent', onclick: genera }, 'Genera codi'))),
    h('div', { class: 'card' }, h('h2', {}, 'Codis'), codis.length ? h('div', { class: 'tablewrap' }, taula) : h('p', { class: 'muted' }, 'Encara no hi ha cap codi.'))), { wide: true }));
}

async function tariffsView() {
  const load = () => Promise.all([api('GET', '/api/admin/tariffs'), api('GET', '/api/admin/settings')]);
  let [{ tariffs: t0 }, { settings: s0, missing_fiscal, mail_configured, weeks }] = await load();
  if (!s0.season || !s0.smtp) throw new Error('El servidor encara executa una versió antiga del programa. Atura\'l (Ctrl+C) i torna\'l a arrencar amb npm start.');
  const t = structuredClone(t0);
  t.dies_pct ??= { 1: 50, 2: 60, 3: 80, 4: 100, 5: 100 };
  t.extras ??= [];
  const org = { ...s0.org };
  const smtp = { ...s0.smtp, pass: '' };
  const season = { start_anchor: s0.season.start_anchor, end_anchor: s0.season.end_anchor };
  const redraw = () => draw();
  const numIn = (get, set) => h('input', { type: 'number', min: '0', step: '0.01', value: get() ?? '', class: 'pricein', oninput: (e) => set(e.target.value) });
  const textIn = (get, set, attrs = {}) => h('input', { type: 'text', value: get() ?? '', oninput: (e) => set(e.target.value), ...attrs });
  const nWeeks = () => Object.values(t.prices.tarda)[0].length;
  const arr = (a) => a.map((_, i) => h('td', {}, numIn(() => a[i], (v) => (a[i] = v === '' ? null : v))));
  const tierLabel = (id) => t.tiers.find((x) => x.id === id)?.label ?? id;
  const priceTable = (title, nodeByTier) => h('div', { class: 'card' }, h('h3', {}, title),
    h('div', { class: 'tablewrap' }, h('table', { class: 'grid' }, h('thead', {}, h('tr', {}, h('th', {}, 'Tarifa'), Array.from({ length: nWeeks() }, (_, i) => h('th', {}, `${i + 1} setm.`)))),
      h('tbody', {}, Object.entries(nodeByTier).map(([tier, a]) => h('tr', {}, h('th', {}, tierLabel(tier)), arr(a)))))));
  const orgField = (k, label, opts = {}) => h('label', { class: 'field' }, label, opts.area
    ? (() => { const ta = h('textarea', { oninput: (e) => (org[k] = e.target.value) }); ta.value = org[k] ?? ''; return ta; })()
    : textIn(() => org[k], (v) => (org[k] = v)), opts.hint ? h('div', { class: 'hint' }, opts.hint) : null);

  const putTariffs = async (body, okMsg) => {
    try {
      const r = await api('PUT', '/api/admin/tariffs', body);
      Object.assign(state.catalog, { lunch: r.tariffs.lunch, discounts: r.tariffs.discounts, tiers: r.tariffs.tiers, extras: (r.tariffs.extras ?? []).filter((x) => x.active) });
      if (okMsg) toast(okMsg);
      return r.tariffs;
    } catch (e) { toast(e.message, true); return null; }
  };
  const saveTariffs = async () => {
    const r = await putTariffs({ tiers: t.tiers, lunch: t.lunch, discounts: t.discounts, dies_pct: t.dies_pct, prices: t.prices, type_group: t.type_group, groups: t.groups, extras: t.extras, types_added: t.types_added ?? [], types_inactive: t.types_inactive ?? [] }, 'Tarifes desades. S\'apliquen a les inscripcions que encara no han acceptat pressupost.');
    if (r) { Object.assign(t, structuredClone(r)); redraw(); }
  };
  const resizeWeeks = async (n) => {
    const r = await putTariffs({ max_weeks: n }, `Els preus ara són per a 1 a ${n} setmanes. Omple les noves columnes.`);
    if (r) { t.prices = structuredClone(r.prices); redraw(); }
  };
  const addGroup = async (id, label) => {
    const r = await putTariffs({ new_groups: [{ id, label }] }, 'Grup creat. Ara n\'has d\'omplir els preus.');
    if (r) { t.groups = structuredClone(r.groups); t.prices = structuredClone(r.prices); redraw(); }
  };
  const saveOrg = async () => {
    try { await api('PUT', '/api/admin/settings', { org }); toast('Dades de l\'organització desades'); } catch (e) { toast(e.message, true); }
  };
  const saveSmtp = async () => {
    try {
      const r = await api('PUT', '/api/admin/settings', { smtp: { host: smtp.host, port: smtp.port, secure: smtp.secure, starttls: smtp.starttls, user: smtp.user, from: smtp.from, pass: smtp.pass } });
      smtp.pass = '';
      smtp.pass_set = r.settings.smtp.pass_set;
      mail_configured = r.mail_configured;
      toast('Configuració de correu desada');
      redraw();
    } catch (e) { toast(e.message, true); }
  };
  const saveSeason = async () => {
    try {
      const r = await api('PUT', '/api/admin/settings', { season });
      weeks = r.weeks;
      toast(`Temporada desada: ${r.weeks.length} setmanes`);
      redraw();
    } catch (e) { toast(e.message, true); }
  };

  const extrasCard = () => {
    const row = (x) => h('tr', { class: x.active === false ? 'muted' : '' },
      h('td', {}, textIn(() => x.label, (v) => (x.label = v), { placeholder: 'p. ex. Samarreta oficial' })),
      h('td', {}, numIn(() => x.price, (v) => (x.price = v))),
      h('td', {}, h('select', { onchange: (e) => (x.unit = e.target.value) }, h('option', { value: 'inscripcio', selected: !['setmana', 'dinar_setmana', 'dinar_dia'].includes(x.unit) }, 'Per inscripció'), h('option', { value: 'setmana', selected: x.unit === 'setmana' }, 'Per setmana de casal'), h('option', { value: 'dinar_setmana', selected: x.unit === 'dinar_setmana' }, 'Per setmana de dinar'), h('option', { value: 'dinar_dia', selected: x.unit === 'dinar_dia' }, 'Per dia de dinar'))),
      h('td', {}, h('label', {}, h('input', { type: 'checkbox', checked: x.active !== false, onchange: (e) => (x.active = e.target.checked) }), ' Actiu')));
    return h('div', { class: 'card' }, h('h2', {}, 'Extres (samarreta, material, menús…)'),
      h('p', { class: 'muted small' }, 'Productes que la família pot afegir al pressupost, amb preu fix per inscripció o per cada setmana de casal. Els inactius no es mostren a les famílies. No s\'esborren: així el històric de pressupostos i factures es manté.'),
      t.extras.length ? h('table', { class: 'grid' }, h('thead', {}, h('tr', {}, ['Nom', 'Preu (€)', 'Es cobra', 'Estat'].map((x) => h('th', {}, x)))), h('tbody', {}, t.extras.map(row))) : h('p', { class: 'muted' }, 'Encara no hi ha cap extra.'),
      h('button', { class: 'secondary', type: 'button', onclick: () => { t.extras.push({ label: '', price: 0, unit: 'inscripcio', active: true }); redraw(); } }, '+ Afegeix un extra'));
  };

  const typesCard = () => {
    const inactive = new Set(t.types_inactive ?? []);
    const newName = h('input', { type: 'text', placeholder: 'p. ex. CAMPUS SUP' });
    const newId = h('input', { type: 'text', placeholder: 'identificador (p. ex. sup)', pattern: '[a-z][a-z0-9_]{1,30}' });
    const newLabel = h('input', { type: 'text', placeholder: 'Nom (p. ex. Campus SUP)' });
    const types = Object.keys(t.type_group);
    return h('div', { class: 'card' }, h('h2', {}, 'Tipus de casal i grups de preus'),
      h('p', { class: 'muted small' }, 'Cada tipus de casal de matí cobra segons un grup de preus. Els tipus sense grup (p. ex. Summer Camp) surten com a "tarifa pendent" fins que els assignis un grup amb preus. Un tipus inactiu no es mostra a les famílies però es conserva a les inscripcions existents.'),
      h('table', { class: 'grid' }, h('thead', {}, h('tr', {}, ['Tipus de casal', 'Grup de preus', 'Actiu'].map((x) => h('th', {}, x)))),
        h('tbody', {}, types.map((type) => h('tr', { class: inactive.has(type) ? 'muted' : '' }, h('td', {}, type),
          h('td', {}, h('select', { onchange: (e) => (t.type_group[type] = e.target.value || null) }, h('option', { value: '' }, '— sense tarifa —'),
            Object.entries(t.groups).map(([g, v]) => h('option', { value: g, selected: t.type_group[type] === g }, v.label)))),
          h('td', {}, h('input', { type: 'checkbox', checked: !inactive.has(type), onchange: (e) => {
            const set = new Set(t.types_inactive ?? []);
            if (e.target.checked) set.delete(type); else set.add(type);
            t.types_inactive = [...set];
          } })))))),
      h('div', { class: 'row' }, h('label', { class: 'field' }, 'Nou tipus de casal', newName),
        h('button', { class: 'secondary', type: 'button', onclick: () => { const n = newName.value.trim().toUpperCase(); if (n) { t.types_added = [...(t.types_added ?? []), n]; t.type_group[n] ??= null; newName.value = ''; redraw(); } } }, '+ Afegeix el tipus (cal desar)')),
      h('h3', {}, 'Grups'),
      h('div', { class: 'row' }, Object.entries(t.groups).map(([g, v]) => h('label', { class: 'field' }, g, textIn(() => v.label, (x) => (v.label = x))))),
      h('div', { class: 'row' }, h('label', { class: 'field' }, 'Nou grup', newId), h('label', { class: 'field' }, 'Nom', newLabel),
        h('button', { class: 'secondary', type: 'button', onclick: () => addGroup(newId.value.trim(), newLabel.value.trim()) }, '+ Crea el grup')),
      h('div', { class: 'row' }, h('label', { class: 'field' }, 'Setmanes de les taules de preus',
        h('select', { onchange: (e) => resizeWeeks(Number(e.target.value)) }, Array.from({ length: 12 }, (_, i) => i + 1).map((n) => h('option', { value: n, selected: n === nWeeks() }, `${n} setmanes`))),
        h('div', { class: 'hint' }, 'Amplia-ho per a un pack (p. ex. 10 setmanes = temporada completa): cada columna és el preu total per a aquest nombre de setmanes. Si una família tria més setmanes que columnes, es combinen blocs.'))));
  };

  const seasonCard = () => h('div', { class: 'card' }, h('h2', {}, `Setmanes de la temporada ${t.year}`),
    h('p', { class: 'muted small' }, 'La primera setmana és la (dilluns a divendres) que conté la data d\'inici; l\'última, la que conté la data final. Format MM-DD. Es regenera sol cada any.'),
    h('div', { class: 'row' }, h('label', { class: 'field' }, 'Data d\'inici (MM-DD)', textIn(() => season.start_anchor, (v) => (season.start_anchor = v), { placeholder: '06-22' })),
      h('label', { class: 'field' }, 'Data final (MM-DD)', textIn(() => season.end_anchor, (v) => (season.end_anchor = v), { placeholder: '09-01' })),
      h('button', { type: 'button', onclick: saveSeason }, 'Desa la temporada')),
    h('p', { class: 'small' }, `${weeks.length} setmanes: ${weeks[0]?.label} → ${weeks.at(-1)?.label}`),
    h('p', { class: 'muted small' }, 'Per seguretat no es pot canviar si ja hi ha pressupostos acceptats.'));

  const smtpCard = () => h('details', { class: 'card' }, h('summary', { class: 'demo-summary' }, h('strong', {}, 'Servei de correu (SMTP)'), ' (desplega per configurar-lo)'),
    h('p', { class: smtp.host || mail_configured ? 'muted' : 'note bad' }, mail_configured ? 'El correu està configurat. Es fa servir per a la recuperació de contrasenya.' : 'Correu sense configurar: les famílies no poden recuperar la contrasenya.'),
    h('div', { class: 'row' }, h('label', { class: 'field' }, 'Servidor SMTP', textIn(() => smtp.host, (v) => (smtp.host = v), { placeholder: 'smtp.exemple.com', autocomplete: 'off' })),
      h('label', { class: 'field' }, 'Port', h('input', { type: 'number', value: smtp.port, oninput: (e) => (smtp.port = e.target.value) })),
      h('label', { class: 'field' }, 'Seguretat', h('select', { onchange: (e) => (smtp.secure = e.target.value === 'tls') },
        h('option', { value: 'starttls', selected: !smtp.secure }, 'STARTTLS (587)'), h('option', { value: 'tls', selected: smtp.secure }, 'TLS directe (465)')))),
    h('div', { class: 'row' }, h('label', { class: 'field' }, 'Usuari', textIn(() => smtp.user, (v) => (smtp.user = v), { autocomplete: 'off' })),
      h('label', { class: 'field' }, 'Contrasenya', h('input', { type: 'password', autocomplete: 'new-password', placeholder: smtp.pass_set ? '•••••••• (desada; deixa-ho buit per no canviar-la)' : '', oninput: (e) => (smtp.pass = e.target.value) })),
      h('label', { class: 'field' }, 'Remitent', textIn(() => smtp.from, (v) => (smtp.from = v), { placeholder: 'Casals RocRoi <casals@rocroi.com>' }))),
    h('div', { class: 'row tight' }, h('button', { type: 'button', onclick: saveSmtp }, 'Desa'),
      h('button', { class: 'secondary', type: 'button', onclick: async () => { try { const r = await api('POST', '/api/admin/mail/test', {}); toast(r.ok ? `Correu de prova enviat a ${r.to}` : 'No s\'ha pogut enviar (mira el log del servidor)', !r.ok); } catch (e) { toast(e.message, true); } } }, 'Envia un correu de prova al meu correu')),
    h('p', { class: 'muted small' }, 'La contrasenya es desa xifrada. Si deixes el servidor buit, s\'utilitzen les variables SMTP_* del fitxer .env.'));

  function draw() {
    mount(layout(h('div', {},
      h('h1', {}, `Tarifes ${t.year} i configuració`),
      missing_fiscal.length ? h('div', { class: 'note bad' }, 'Falten dades fiscals imprescindibles per als pressupostos i les factures: ', missing_fiscal.map((k) => ({ legal_name: 'raó social', nif: 'NIF', address: 'adreça', iban: 'IBAN' }[k])).join(', '), '.') : null,
      h('div', { class: 'card' }, h('h2', {}, 'Dates de canvi de tarifa'),
        h('p', { class: 'muted small' }, 'Cada tarifa s\'aplica fins al dia indicat (inclòs). Després s\'aplica la següent. La darrera (PVP) no caduca.'),
        h('div', { class: 'row' }, t.tiers.slice(0, -1).map((x) => h('label', { class: 'field' }, `${x.label} fins al`, h('input', { type: 'date', value: x.until, onchange: (e) => (x.until = e.target.value) })))),
        h('h2', {}, 'Dinar i descomptes'),
        h('div', { class: 'row' },
          h('label', { class: 'field' }, 'Dinar, setmana completa (€)', numIn(() => t.lunch.per_week, (v) => (t.lunch.per_week = v))),
          h('label', { class: 'field' }, 'Dinar, dia solt (€)', numIn(() => t.lunch.per_day, (v) => (t.lunch.per_day = v))),
          h('label', { class: 'field' }, 'Descompte família monoparental (%)', numIn(() => t.discounts.monoparental_percent, (v) => (t.discounts.monoparental_percent = v))),
          h('label', { class: 'field' }, 'Descompte germans (%)', numIn(() => t.discounts.germans_percent, (v) => (t.discounts.germans_percent = v)))),
        h('h3', {}, 'Percentatge del preu setmanal segons els dies d\'assistència'),
        h('p', { class: 'small muted' }, 'Una setmana de matí on l\'infant va només uns dies es cobra aquest percentatge del preu setmanal (1 dia, 2 dies...). 4 o 5 dies = setmana completa.'),
        h('div', { class: 'row' }, [1, 2, 3, 4, 5].map((k) => h('label', { class: 'field' }, `${k} ${k === 1 ? 'dia' : 'dies'} (%)`, numIn(() => t.dies_pct[k], (v) => (t.dies_pct[k] = v)))))),
      typesCard(),
      ...Object.entries(t.prices.mati).map(([g, o]) => priceTable(`Matí · ${t.groups[g]?.label ?? g}`, o)),
      priceTable('Tarda', t.prices.tarda),
      ...Object.entries(t.prices.tot_dia).map(([g, o]) => priceTable(`Matí + dinar + tarda (tot el dia) · ${t.groups[g]?.label ?? g}`, o)),
      h('div', { class: 'note info' }, 'Cada columna és el preu total per a aquest nombre de setmanes. Les caselles buides compten com a "tarifa pendent".'),
      extrasCard(),
      h('p', {}, h('button', { class: 'accent', onclick: saveTariffs }, 'Desa les tarifes i els extres')),
      seasonCard(),
      h('div', { class: 'card' }, h('h2', {}, 'Dades de l\'organització (pressupostos i factures)'),
        h('div', { class: 'row' }, orgField('name', 'Nom comercial'), orgField('legal_name', 'Raó social'), orgField('nif', 'NIF')),
        h('div', { class: 'row' }, orgField('address', 'Adreça'), orgField('city', 'Codi postal i ciutat')),
        h('div', { class: 'row' }, orgField('phone', 'Telèfon'), orgField('email', 'Correu')),
        h('div', { class: 'row' }, orgField('iban', 'IBAN'), orgField('bizum', 'Bizum (telèfon)')),
        h('div', { class: 'row' }, orgField('payment_platform_label', 'Botó de pagament en línia (text)'), orgField('payment_platform_url', 'Botó de pagament en línia (enllaç https, opcional)')),
        orgField('payment_instructions', 'Instruccions de pagament per a les famílies', { area: true }),
        orgField('grups_monitors', 'Monitors per grup (una línia per grup)', { area: true, hint: 'Un per línia, amb el format CODI=Nom del monitor. Per exemple: K02=LUCAS. Els codis són els que es trien per setmana a la llista d\'inscripcions.' }),
        h('label', { class: 'field' }, 'IVA inclòs en els preus (%)', numIn(() => org.vat_percent, (v) => (org.vat_percent = v)), h('div', { class: 'hint' }, '0 = operació exempta d\'IVA. Si és més gran, els preus s\'entenen amb IVA inclòs i la factura en mostra el desglossament. Confirma-ho amb la gestoria.')),
        orgField('factura_text', 'Text de la casella de factura (família)', { area: true, hint: 'Es mostra a la família a la casella "Vull factura" del pas de contractació.' }),
        orgField('tax_note', 'Nota fiscal / IVA (peu dels documents)', { area: true, hint: 'P. ex. "Operació exempta d\'IVA segons l\'art. 20 de la Llei 37/1992". Confirmar amb la gestoria.' }),
        orgField('footer', 'Peu de pàgina addicional', { area: true }),
        h('button', { onclick: saveOrg }, 'Desa les dades')),
      h('div', { class: 'card' }, h('h2', {}, 'Correus automàtics'),
        h('p', { class: 'muted small' }, 'S\'envien sols: la confirmació en enviar la inscripció, i el recordatori 15 dies abans del primer dia de casal. Es revisen cada cop que s\'obre la llista d\'inscripcions. Cal que el SMTP estigui configurat.'),
        h('p', { class: 'muted small' }, 'Variables que es poden fer servir als textos:'),
        h('ul', { class: 'muted small' },
          h('li', {}, h('code', {}, '{tutor}'), ': nom del tutor/a que fa la inscripció.'),
          h('li', {}, h('code', {}, '{infant}'), ': nom i cognoms del participant.'),
          h('li', {}, h('code', {}, '{setmanes}'), ": setmanes inscrites, separades per comes (per exemple «29 de juny al 3 de juliol»)."),
          h('li', {}, h('code', {}, '{inici}'), ': data del primer dia de casal, en format dd/mm/aaaa (per exemple 29/06/2026).'),
          h('li', {}, h('code', {}, '{portar}'), ': el text de «Què portar» configurat a Tarifes i configuració.'),
          h('li', {}, h('code', {}, '{contacte}'), ": el correu de contacte de l'entitat; si no n'hi ha, el remitent del correu.")),
        orgField('email_confirmacio', 'Text de la confirmació (en enviar la inscripció)', { area: true }),
        orgField('email_recordatori', 'Text del recordatori (15 dies abans)', { area: true }),
        orgField('llista_portar', 'Què han de portar els infants (s\'insereix a {portar})', { area: true, hint: 'Revisa-ho abans que s\'enviin els recordatoris.' }),
        h('h3', {}, 'Traduccions dels correus (buit = es fa servir el català)'),
        ...[['es', 'Castellà'], ['fr', 'Francès'], ['en', 'Anglès']].flatMap(([l, nom]) => [
          h('h4', {}, nom),
          orgField(`email_confirmacio_${l}`, `Confirmació (${nom.toLowerCase()})`, { area: true }),
          orgField(`email_recordatori_${l}`, `Recordatori (${nom.toLowerCase()})`, { area: true }),
          orgField(`llista_portar_${l}`, `Què han de portar (${nom.toLowerCase()})`, { area: true }),
        ]),
        h('p', {}, h('button', { onclick: saveOrg }, 'Desa els correus'))),
      smtpCard())));
  }
  draw();
}

async function auditView() {
  const { events } = await api('GET', '/api/admin/audit?limit=500');
  const head = h('thead', {}, h('tr', {}, ['Data', 'Rol', 'Acció', 'Inscripció', 'Document', 'Camps', 'IP'].map((t) => h('th', {}, t))));
  const rows = events.map((e) => {
    const link = e.inscription_id ? h('a', { href: `#/admin/i/${e.inscription_id}` }, e.inscription_id.slice(0, 8)) : '';
    return h('tr', {},
      h('td', {}, fmtDateTime(e.ts)), h('td', {}, e.actor_role ?? ''), h('td', {}, e.action),
      h('td', {}, link), h('td', {}, e.doc ?? ''), h('td', {}, (e.fields ?? []).join(', ')), h('td', {}, e.ip ?? ''));
  });
  const table = h('table', { class: 'grid' }, head, h('tbody', {}, rows));
  mount(layout(h('div', {},
    h('h1', {}, 'Registre d\'auditoria'),
    h('p', { class: 'muted' }, 'Últims 500 esdeveniments: qui accedeix, modifica o descarrega dades i documents de menors. No s\'hi desa mai el contingut de les dades.'),
    h('div', { class: 'card tablewrap' }, table)), { wide: true }));
}

// ---------------------------------------------------------------- router
async function render() {
  setForceCa(state.user?.role === 'admin');
  const [path, qs] = (location.hash.slice(1) || '/').split('?');
  const params = new URLSearchParams(qs ?? '');
  try {
    if (path === '/forgot') return forgotView();
    if (path === '/reset') return resetView(params.get('token') ?? '');
    if (!state.user && !['/login', '/register'].includes(path)) return go('#/login');
    if (state.user && ['/login', '/register'].includes(path)) return go(state.user.role === 'admin' ? '#/admin' : '#/');
    if (path === '/login') return authView('login');
    if (path === '/register') return authView('register');
    const isAdmin = state.user.role === 'admin';
    let m;
    if (path.startsWith('/admin')) {
      if (!isAdmin) return go('#/');
      if (path === '/admin') return await adminListView();
      if (path === '/admin/audit') return await auditView();
      if (path === '/admin/tarifes') return await tariffsView();
      if (path === '/admin/codis') return await codisView();
      if (path === '/admin/places') return await placesView();
      if ((m = /^\/admin\/i\/([0-9a-f-]{36})$/.exec(path))) return await adminDetailView(m[1]);
      return go('#/admin');
    }
    if (isAdmin) return go('#/admin');
    if (path === '/') return await dashboardView();
    if (path === '/account') return await accountView();
    if ((m = /^\/i\/([0-9a-f-]{36})$/.exec(path))) return await wizardView(m[1], (Number(params.get('s')) || 1) - 1);
    go('#/');
  } catch (e) {
    if (e.status === 401) return;
    mount(layout(h('div', { class: 'card' }, h('h2', {}, t('Ups, alguna cosa ha anat malament')), h('p', {}, e.message), h('a', { href: '#/' }, t('Torna a l\'inici')))));
  }
}

async function boot() {
  try {
    const [cat, me, prov] = await Promise.all([api('GET', '/api/catalog'), api('GET', '/api/auth/me'), api('GET', '/api/auth/providers')]);
    state.catalog = cat;
    state.user = me.user;
    state.providers = prov;
  } catch (e) {
    $app.replaceChildren(h('p', { class: 'boot' }, t('No s\'ha pogut connectar amb el servidor.')));
    return;
  }
  window.addEventListener('hashchange', render);
  render();
}
boot();
