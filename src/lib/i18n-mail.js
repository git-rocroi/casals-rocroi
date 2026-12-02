// Idioma dels correus i de la informació a la família. Si no hi ha traducció, es fa servir el català.
export const MAIL_LANGS = ['ca', 'es', 'fr', 'en'];

/** Idioma de la petició (capçalera X-Lang de la web); per defecte català. */
export function pickLang(header) {
  const l = String(header ?? '').slice(0, 2).toLowerCase();
  return MAIL_LANGS.includes(l) ? l : 'ca';
}

const RESET = {
  ca: { subject: 'Restableix la teva contrasenya · Casals RocRoi', hi: 'Hola', body: (n, m, link) => `Has demanat restablir la contrasenya dels Casals d'estiu de RocRoi. Obre aquest enllaç (vàlid ${m} minuts i d'un sol ús):\n\n${link}\n\nSi no ho has demanat tu, ignora aquest missatge: la teva contrasenya no canviarà.\n` },
  es: { subject: 'Restablece tu contraseña · Campamentos RocRoi', hi: 'Hola', body: (n, m, link) => `Has pedido restablecer la contraseña de los Campamentos de verano de RocRoi. Abre este enlace (válido ${m} minutos y de un solo uso):\n\n${link}\n\nSi no lo has pedido tú, ignora este mensaje: tu contraseña no cambiará.\n` },
  fr: { subject: 'Réinitialisez votre mot de passe · Colonies RocRoi', hi: 'Bonjour', body: (n, m, link) => `Vous avez demandé la réinitialisation du mot de passe des Colonies d'été RocRoi. Ouvrez ce lien (valable ${m} minutes et à usage unique) :\n\n${link}\n\nSi ce n'est pas vous qui l'avez demandé, ignorez ce message : votre mot de passe ne changera pas.\n` },
  en: { subject: 'Reset your password · RocRoi Summer Camps', hi: 'Hello', body: (n, m, link) => `You asked to reset the password for the RocRoi Summer Camps. Open this link (valid for ${m} minutes and single use):\n\n${link}\n\nIf you did not ask for this, ignore this message: your password will not change.\n` },
};
const CHANGED = {
  ca: { subject: 'S\'ha canviat la teva contrasenya · Casals RocRoi', text: 'La contrasenya del teu compte dels Casals RocRoi s\'acaba de canviar. Si no has estat tu, demana\'n una de nova immediatament i contacta amb l\'organització.\n' },
  es: { subject: 'Se ha cambiado tu contraseña · Campamentos RocRoi', text: 'La contraseña de tu cuenta de los Campamentos RocRoi acaba de cambiar. Si no has sido tú, pide una nueva de inmediato y contacta con la organización.\n' },
  fr: { subject: 'Votre mot de passe a été modifié · Colonies RocRoi', text: 'Le mot de passe de votre compte Colonies RocRoi vient d\'être modifié. Si ce n\'est pas vous, demandez-en un nouveau immédiatement et contactez l\'organisation.\n' },
  en: { subject: 'Your password has been changed · RocRoi Summer Camps', text: 'The password for your RocRoi Summer Camps account has just been changed. If it was not you, request a new one immediately and contact the organisation.\n' },
};

export function resetMail(lang, { name, minutes, link }) {
  const L = RESET[lang] ?? RESET.ca;
  return { subject: L.subject, text: `${L.hi}${name ? ' ' + name : ''},\n\n${L.body(name, minutes, link)}` };
}
export function changedMail(lang) {
  return CHANGED[lang] ?? CHANGED.ca;
}

// Avís de baixa de dies (s'envia en confirmar una baixa; la devolució es gestiona després).
const fmtD = (iso) => iso.split('-').reverse().join('/');
const eur = (n) => `${Number(n ?? 0).toFixed(2).replace('.', ',')} €`;
const BAIXA = {
  ca: {
    subject: 'Baixa registrada · Casals RocRoi', hi: 'Hola',
    intro: (c) => `Us informem que s'ha registrat la baixa de ${c} en els dies següents:`,
    line: (d) => `- ${fmtD(d.date)}: es retorna el ${d.pct}% (${eur(d.refund)})`,
    total: (r, p) => `Import a retornar: ${eur(r)}. Penalització aplicada: ${eur(p)}.`,
    motiu: (m) => `Motiu: ${m}.`,
    pendent: 'La devolució està en procés de gestió i us la farem arribar.',
    dubtes: (c) => `Si teniu qualsevol dubte, escriviu-nos a ${c}.`,
    sign: 'Casals RocRoi',
  },
  es: {
    subject: 'Baja registrada · Campamentos RocRoi', hi: 'Hola',
    intro: (c) => `Le informamos de que se ha registrado la baja de ${c} en los siguientes días:`,
    line: (d) => `- ${fmtD(d.date)}: se devuelve el ${d.pct}% (${eur(d.refund)})`,
    total: (r, p) => `Importe a devolver: ${eur(r)}. Penalización aplicada: ${eur(p)}.`,
    motiu: (m) => `Motivo: ${m}.`,
    pendent: 'La devolución está en proceso de gestión y se la haremos llegar.',
    dubtes: (c) => `Si tiene cualquier duda, escríbanos a ${c}.`,
    sign: 'Campamentos RocRoi',
  },
  fr: {
    subject: 'Désistement enregistré · Colonies RocRoi', hi: 'Bonjour',
    intro: (c) => `Nous vous informons que le désistement de ${c} a été enregistré pour les jours suivants :`,
    line: (d) => `- ${fmtD(d.date)} : remboursement de ${d.pct} % (${eur(d.refund)})`,
    total: (r, p) => `Montant à rembourser : ${eur(r)}. Pénalité appliquée : ${eur(p)}.`,
    motiu: (m) => `Motif : ${m}.`,
    pendent: 'Le remboursement est en cours de traitement et vous sera transmis.',
    dubtes: (c) => `Pour toute question, écrivez-nous à ${c}.`,
    sign: 'Colonies RocRoi',
  },
  en: {
    subject: 'Withdrawal recorded · RocRoi Summer Camps', hi: 'Hello',
    intro: (c) => `We would like to inform you that the withdrawal of ${c} has been recorded for the following days:`,
    line: (d) => `- ${fmtD(d.date)}: ${d.pct}% refund (${eur(d.refund)})`,
    total: (r, p) => `Amount to refund: ${eur(r)}. Penalty applied: ${eur(p)}.`,
    motiu: (m) => `Reason: ${m}.`,
    pendent: 'The refund is being processed and will be sent to you.',
    dubtes: (c) => `If you have any questions, write to us at ${c}.`,
    sign: 'RocRoi Summer Camps',
  },
};

/** dies: [{ date, pct, refund }]; refund/penalty: totals en euros. */
export function baixaMail(lang, { name, child, dies, refund, penalty, motiu, contacte }) {
  const L = BAIXA[lang] ?? BAIXA.ca;
  const parts = [`${L.hi}${name ? ' ' + name : ''},`, L.intro(child || ''), dies.map(L.line).join('\n'), L.total(refund, penalty)];
  if (motiu) parts.push(L.motiu(motiu));
  if (refund > 0) parts.push(L.pendent);
  if (contacte) parts.push(L.dubtes(contacte));
  parts.push(L.sign);
  return { subject: L.subject, text: parts.join('\n\n').replace('\n\n- ', '\n- ').replace(/\n\n(- )/g, '\n$1') };
}
