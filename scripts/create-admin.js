// Ús: npm run create-admin -- correu@exemple.cat "contrasenya-llarga"
// Crea un administrador, o promou/actualitza la contrasenya si el correu ja existeix.
import { loadConfig } from '../src/config.js';
import { createStore } from '../src/lib/store.js';
import { createUsers, normEmail } from '../src/lib/accounts.js';
import { hashPassword } from '../src/lib/crypto.js';

const [emailArg, password] = process.argv.slice(2);
if (!emailArg || !password || password.length < 10) {
  console.error('Ús: npm run create-admin -- correu@exemple.cat "contrasenya de mínim 10 caràcters"');
  process.exit(1);
}
const config = loadConfig();
const store = await createStore(config.storageDir);
const users = createUsers(store);
const email = normEmail(emailArg);
const hash = await hashPassword(password);
const existing = await users.byEmail(email);
if (existing) {
  await users.patch(existing.id, (u) => {
    u.role = 'admin';
    u.password_hash = hash;
  });
  console.log(`Usuari existent ${email} actualitzat: ara és admin amb la contrasenya indicada.`);
} else {
  await users.create({ email, name: 'Administració', role: 'admin', password_hash: hash });
  console.log(`Admin creat: ${email}`);
}
