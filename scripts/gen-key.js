import crypto from 'node:crypto';

console.log(crypto.randomBytes(32).toString('base64'));
console.error('\nCopia aquest valor a ENCRYPTION_KEY dins del fitxer .env (i guarda\'n una còpia segura: sense ella les dades xifrades són irrecuperables).');
