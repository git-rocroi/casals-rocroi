/**
 * Correus automàtics:
 *  - confirmació de la inscripció (en enviar-la) amb el termini d'una setmana i la info de reunió/web
 *  - recordatori 15 dies abans del primer dia de casal, amb la llista del que han de portar
 * No hi ha cron: el servidor revisa les pendents cada cop que l'administració carrega la llista d'inscripcions
 * (com a màxim cada 10 minuts), i també just després d'enviar una inscripció.
 * Cada correu es marca com a enviat a la inscripció, així que mai es repeteix.
 */
const DAY = 86400000;
const SWEEP_EVERY_MS = 10 * 60 * 1000;
const CONFIRM_WINDOW_DAYS = 7; // només confirmem inscripcions recents (no reenviem a les antigues)

export const addDays = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
export const fmtDay = (iso) => (iso ? iso.split('-').reverse().join('/') : '');
export const reminderDue = (startISO, todayISO) => !!startISO && todayISO >= addDays(startISO, -15) && todayISO < startISO;

/** Substitueix {camp} per valors; els camps desconeguts queden buits. */
export function fill(tpl, vars) {
  return String(tpl ?? '').replace(/\{(\w+)\}/g, (_, k) => (vars[k] ?? ''));
}

export function createNotifier({ insc, catalog, settings, mailer, today }) {
  let running = null;
  let lastSweep = 0;

  const weeksOf = (ids) => catalog.weeks.filter((w) => ids.includes(w.id));
  const firstStart = (ids) => weeksOf(ids).map((w) => w.start).sort()[0] ?? null;

  function message(kind, row, org) {
    const start = firstStart(row.setmanes);
    const vars = {
      tutor: row.tutor_nom || '',
      infant: [row.infant_nom, row.infant_cognoms].filter(Boolean).join(' '),
      setmanes: weeksOf(row.setmanes).map((w) => w.label).join(', '),
      inici: fmtDay(start),
      portar: org.llista_portar || '',
      contacte: org.email || 'casal@rocroi.com',
    };
    if (kind === 'confirmacio') {
      return { subject: `Inscripció rebuda · Casals RocRoi`, text: fill(org.email_confirmacio, vars) };
    }
    return { subject: `Els casals comencen d'aquí a 15 dies · Casals RocRoi`, text: fill(org.email_recordatori, vars) };
  }

  async function sendAndMark(row, kind, org, day) {
    const { subject, text } = message(kind, row, org);
    const ok = await mailer.send({ to: row.email, subject, text });
    if (ok) await insc.markNotified(row.id, kind, day);
    return ok;
  }

  /** Revisa les inscripcions i envia els correus pendents. `id` = només una inscripció (sense límit de freqüència). */
  function sweep({ id } = {}) {
    if (!id && (running || Date.now() - lastSweep < SWEEP_EVERY_MS)) return Promise.resolve(0);
    const previous = running ?? Promise.resolve();
    const job = previous.then(() => (async () => {
      const org = settings.current().org;
      const t = today();
      let sent = 0;
      const rows = await insc.listAll({});
      for (const row of rows) {
        if (id && row.id !== id) continue;
        if (row.status !== 'submitted' || !row.email) continue;
        const n = row.notified ?? {};
        const recent = (row.submitted_at ?? '').slice(0, 10) >= addDays(t, -CONFIRM_WINDOW_DAYS);
        if (!n.confirmacio && recent && (await sendAndMark(row, 'confirmacio', org, t))) sent++;
        if (!n.recordatori && reminderDue(firstStart(row.setmanes), t) && (await sendAndMark(row, 'recordatori', org, t))) sent++;
      }
      return sent;
    })())
      .catch((e) => { console.error('[notify] error revisant correus:', e.message); return 0; })
      .finally(() => { lastSweep = Date.now(); if (running === job) running = null; });
    running = job;
    return job;
  }

  return { sweep, message };
}
