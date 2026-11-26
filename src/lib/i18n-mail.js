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
