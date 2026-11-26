// Traduccions de la interfície. La clau és el text en català: si una traducció no existeix,
// es mostra el català (així es pot anar traduint per fases sense trencar res).
export const LANG_OPTIONS = [['ca', 'Català'], ['es', 'Castellano'], ['fr', 'Français'], ['en', 'English']];
import { FAMILY } from './i18n-family.js';
import { FR } from './i18n-family-fr.js';
import { EN } from './i18n-family-en.js';

const SUPPORTED = LANG_OPTIONS.map(([c]) => c);
const FAM = { es: FAMILY.es, fr: FR, en: EN };
let forceCa = false; // el panell d'administració es manté en català
export function setForceCa(on) { forceCa = !!on; }
const STORE_KEY = 'rocroi.lang';

const DICT = {
  es: {
    'Casals d\'estiu': 'Campamentos de verano',
    'Casals d\'estiu RocRoi': 'Campamentos de verano RocRoi',
    'Les meves inscripcions': 'Mis inscripciones',
    'Inscripcions': 'Inscripciones',
    'Tarifes i configuració': 'Tarifas y configuración',
    'Auditoria': 'Auditoría',
    'Surt': 'Salir',
    'Idioma': 'Idioma',
    'Inscripcions obertes': 'Inscripciones abiertas',
    'Natura, aventura i diversió. Inscriu-te en pocs passos.': 'Naturaleza, aventura y diversión. Inscríbete en pocos pasos.',
    'Crea el teu compte': 'Crea tu cuenta',
    'Inicia sessió': 'Inicia sesión',
    'Nom': 'Nombre',
    'Correu electrònic': 'Correo electrónico',
    'Contrasenya': 'Contraseña',
    'Mínim 10 caràcters.': 'Mínimo 10 caracteres.',
    'Crea el compte': 'Crear la cuenta',
    'Entra': 'Entra',
    'o bé': 'o bien',
    'Continua amb': 'Continúa con',
    'Has oblidat la contrasenya?': '¿Has olvidado la contraseña?',
    'Primer cop?': '¿Primera vez?',
    'Crea un compte': 'Crea una cuenta',
    'Ja tens compte?': '¿Ya tienes cuenta?',
    'Recupera la contrasenya': 'Recupera la contraseña',
    'Correu electrònic del teu compte': 'Correo electrónico de tu cuenta',
    'Envia\'m l\'enllaç': 'Envíame el enlace',
    '← Torna a l\'inici de sessió': '← Volver al inicio de sesión',
    'Contrasenya nova': 'Contraseña nueva',
    'Repeteix la contrasenya': 'Repite la contraseña',
    'Desa la contrasenya': 'Guarda la contraseña',
    'Les dues contrasenyes no coincideixen': 'Las dos contraseñas no coinciden',
    'Contrasenya canviada. Ja pots iniciar sessió.': 'Contraseña cambiada. Ya puedes iniciar sesión.',
    'Falta l\'enllaç de recuperació. ': 'Falta el enlace de recuperación. ',
    'Demana\'n un de nou': 'Pide uno nuevo',
  },
  fr: {
    'Casals d\'estiu': 'Colonies d\'été',
    'Casals d\'estiu RocRoi': 'Colonies d\'été RocRoi',
    'Les meves inscripcions': 'Mes inscriptions',
    'Inscripcions': 'Inscriptions',
    'Tarifes i configuració': 'Tarifs et configuration',
    'Auditoria': 'Audit',
    'Surt': 'Déconnexion',
    'Idioma': 'Langue',
    'Inscripcions obertes': 'Inscriptions ouvertes',
    'Natura, aventura i diversió. Inscriu-te en pocs passos.': 'Nature, aventure et amusement. Inscrivez-vous en quelques étapes.',
    'Crea el teu compte': 'Créez votre compte',
    'Inicia sessió': 'Connexion',
    'Nom': 'Prénom',
    'Correu electrònic': 'Adresse e-mail',
    'Contrasenya': 'Mot de passe',
    'Mínim 10 caràcters.': 'Minimum 10 caractères.',
    'Crea el compte': 'Créer le compte',
    'Entra': 'Entrer',
    'o bé': 'ou',
    'Continua amb': 'Continuer avec',
    'Has oblidat la contrasenya?': 'Mot de passe oublié ?',
    'Primer cop?': 'Première visite ?',
    'Crea un compte': 'Créer un compte',
    'Ja tens compte?': 'Vous avez déjà un compte ?',
    'Recupera la contrasenya': 'Récupérer le mot de passe',
    'Correu electrònic del teu compte': 'Adresse e-mail de votre compte',
    'Envia\'m l\'enllaç': 'Envoyez-moi le lien',
    '← Torna a l\'inici de sessió': '← Retour à la connexion',
    'Contrasenya nova': 'Nouveau mot de passe',
    'Repeteix la contrasenya': 'Répétez le mot de passe',
    'Desa la contrasenya': 'Enregistrer le mot de passe',
    'Les dues contrasenyes no coincideixen': 'Les deux mots de passe ne correspondent pas',
    'Contrasenya canviada. Ja pots iniciar sessió.': 'Mot de passe modifié. Vous pouvez vous connecter.',
    'Falta l\'enllaç de recuperació. ': 'Le lien de récupération manque. ',
    'Demana\'n un de nou': 'Demandez-en un nouveau',
  },
  en: {
    'Casals d\'estiu': 'Summer camps',
    'Casals d\'estiu RocRoi': 'Summer camps RocRoi',
    'Les meves inscripcions': 'My registrations',
    'Inscripcions': 'Registrations',
    'Tarifes i configuració': 'Prices and settings',
    'Auditoria': 'Audit log',
    'Surt': 'Log out',
    'Idioma': 'Language',
    'Inscripcions obertes': 'Registrations open',
    'Natura, aventura i diversió. Inscriu-te en pocs passos.': 'Nature, adventure and fun. Sign up in a few steps.',
    'Crea el teu compte': 'Create your account',
    'Inicia sessió': 'Log in',
    'Nom': 'Name',
    'Correu electrònic': 'Email',
    'Contrasenya': 'Password',
    'Mínim 10 caràcters.': 'At least 10 characters.',
    'Crea el compte': 'Create account',
    'Entra': 'Log in',
    'o bé': 'or',
    'Continua amb': 'Continue with',
    'Has oblidat la contrasenya?': 'Forgot your password?',
    'Primer cop?': 'First time?',
    'Crea un compte': 'Create an account',
    'Ja tens compte?': 'Already have an account?',
    'Recupera la contrasenya': 'Reset your password',
    'Correu electrònic del teu compte': 'Email of your account',
    'Envia\'m l\'enllaç': 'Send me the link',
    '← Torna a l\'inici de sessió': '← Back to log in',
    'Contrasenya nova': 'New password',
    'Repeteix la contrasenya': 'Repeat the password',
    'Desa la contrasenya': 'Save password',
    'Les dues contrasenyes no coincideixen': 'The two passwords do not match',
    'Contrasenya canviada. Ja pots iniciar sessió.': 'Password changed. You can now log in.',
    'Falta l\'enllaç de recuperació. ': 'The recovery link is missing. ',
    'Demana\'n un de nou': 'Request a new one',
  },
};

/** Idioma del navegador: ca/es/fr si el té; altrament anglès. */
export function detectLang() {
  const list = (typeof navigator !== 'undefined' && (navigator.languages?.length ? navigator.languages : [navigator.language])) || [];
  for (const l of list) {
    const c = String(l ?? '').slice(0, 2).toLowerCase();
    if (['ca', 'es', 'fr'].includes(c)) return c;
  }
  return 'en';
}

/** Triat manualment (desplegable) o, si no n'hi ha, el del navegador. */
export function getLang() {
  try {
    const saved = localStorage.getItem(STORE_KEY);
    if (SUPPORTED.includes(saved)) return saved;
  } catch { /* sense emmagatzematge: es torna a detectar */ }
  return detectLang();
}

export function setLang(lang) {
  if (!SUPPORTED.includes(lang)) return;
  try { localStorage.setItem(STORE_KEY, lang); } catch { /* ignorat */ }
  document.documentElement.lang = lang;
}

/** Text traduït; si no hi ha traducció, el català. */
export function t(text, vars) {
  const lang = forceCa ? 'ca' : getLang();
  const out = (lang !== 'ca' && (DICT[lang]?.[text] ?? FAM[lang]?.[text])) || text;
  return vars ? out.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '') : out;
}
