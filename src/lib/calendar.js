import fs from 'node:fs/promises';

const MONTHS = ['gener', 'febrer', 'març', 'abril', 'maig', 'juny', 'juliol', 'agost', 'setembre', 'octubre', 'novembre', 'desembre'];
const deMonth = (m) => (/^[aeiou]/.test(MONTHS[m]) ? "d'" : 'de ') + MONTHS[m];
const DEFAULT_SEASON = { start_anchor: '06-22', end_anchor: '09-01' };

const iso = (d) => d.toISOString().slice(0, 10);
const addDays = (d, n) => new Date(d.getTime() + n * 86400000);

/** Dilluns de la setmana laboral (dl-dv) que conté el dia; si és cap de setmana, el dilluns següent. */
function mondayOfWorkWeek(d) {
  const dow = d.getUTCDay();
  if (dow === 0) return addDays(d, 1);
  if (dow === 6) return addDays(d, 2);
  return addDays(d, -(dow - 1));
}

function parseAnchor(a) {
  const m = /^(\d{2})-(\d{2})$/.exec(String(a));
  if (!m) throw new Error(`Ancoratge de temporada no vàlid: "${a}" (format MM-DD)`);
  return [Number(m[1]) - 1, Number(m[2])];
}

function weekLabel(mon, fri) {
  const d1 = mon.getUTCDate();
  const d2 = fri.getUTCDate();
  const m1 = mon.getUTCMonth();
  const m2 = fri.getUTCMonth();
  return m1 === m2 ? `${d1} al ${d2} ${deMonth(m1)}` : `${d1} ${deMonth(m1)} al ${d2} ${deMonth(m2)}`;
}

/**
 * Genera les setmanes (dilluns-divendres) de la temporada d'un any:
 * des de la setmana que conté l'ancoratge d'inici fins a la que conté l'ancoratge de final.
 */
export function buildWeeks(year, season = DEFAULT_SEASON) {
  const [sm, sd] = parseAnchor(season.start_anchor);
  const [em, ed] = parseAnchor(season.end_anchor);
  const first = mondayOfWorkWeek(new Date(Date.UTC(year, sm, sd)));
  const last = mondayOfWorkWeek(new Date(Date.UTC(year, em, ed)));
  const weeks = [];
  for (let mon = first, i = 1; mon <= last; mon = addDays(mon, 7), i++) {
    const fri = addDays(mon, 4);
    weeks.push({ id: `w${String(i).padStart(2, '0')}`, start: iso(mon), end: iso(fri), label: weekLabel(mon, fri), tanca: iso(addDays(mon, -4)) });
  }
  return weeks;
}

/** Data d'avui (AAAA-MM-DD) a la zona horària indicada. */
/** Una setmana es tanca el dijous anterior a les 00:00 (hora de Madrid): a partir d'aquell dia ja no es pot modificar. */
export const weekIsClosed = (w, dateISO) => dateISO >= w.tanca;

/** Setmanes del calendari que canvien entre `before` i `after` i que ja estan tancades. */
export function closedWeeksChanged(before, after, weeks, dateISO) {
  const ids = new Set();
  const symDiff = (a = [], b = []) => [...a.filter((x) => !b.includes(x)), ...b.filter((x) => !a.includes(x))];
  for (const k of ['setmanes_mati', 'setmanes_tarda', 'dinar_setmanes_completes']) for (const x of symDiff(before?.[k], after?.[k])) ids.add(x);
  const tb = before?.tipus_per_setmana ?? {};
  const ta = after?.tipus_per_setmana ?? {};
  for (const k of new Set([...Object.keys(tb), ...Object.keys(ta)])) if (tb[k] !== ta[k]) ids.add(k);
  const db = before?.dies_setmana ?? {};
  const da = after?.dies_setmana ?? {};
  for (const k of new Set([...Object.keys(db), ...Object.keys(da)])) if (JSON.stringify(db[k] ?? null) !== JSON.stringify(da[k] ?? null)) ids.add(k);
  for (const d of symDiff(before?.dinar_dies_concrets, after?.dinar_dies_concrets)) {
    const w = weeks.find((x) => d >= x.start && d <= x.end);
    if (w) ids.add(w.id);
  }
  return [...ids].map((id) => weeks.find((w) => w.id === id)).filter((w) => w && weekIsClosed(w, dateISO));
}

export function todayISO(tz = 'Europe/Madrid') {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

/** Any de la temporada activa: l'any en curs fins que acaba l'última setmana; després, el següent. */
export function pickSeasonYear(today, season = DEFAULT_SEASON) {
  const y = Number(today.slice(0, 4));
  const weeks = buildWeeks(y, season);
  return today > weeks[weeks.length - 1].end ? y + 1 : y;
}

export async function loadCatalog(file, { year, tz = 'Europe/Madrid', today } = {}) {
  const base = JSON.parse(await fs.readFile(file, 'utf8'));
  const season = { ...DEFAULT_SEASON, ...(base.season ?? {}) };
  const y = Number(year) || pickSeasonYear(today ?? todayISO(tz), season);
  return { ...base, season, year: y, weeks: buildWeeks(y, season) };
}
