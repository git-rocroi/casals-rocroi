import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMailer } from '../src/lib/mailer.js';

const cfg = (smtp) => ({ publicUrl: 'https://rocroi.es', smtp: { host: 'webmail.rocroi.es', user: 'casalsvilanova@rocroi.es', from: '', ...smtp } });

test('el remitent del .env té prioritat sobre el del panell', () => {
  const m = createMailer(cfg({ from: 'Casals Vilanova <casalsvilanova@rocroi.es>' }), () => ({ from: 'altre@exemple.cat' }));
  assert.equal(m.fromAddress(), 'casalsvilanova@rocroi.es');
});

test('sense MAIL_FROM al .env s\'usa el remitent del panell', () => {
  const m = createMailer(cfg({}), () => ({ from: 'Casals <altre@exemple.cat>' }));
  assert.equal(m.fromAddress(), 'altre@exemple.cat');
});

test('sense res configurat s\'usa el SMTP_USER', () => {
  const m = createMailer(cfg({}), () => null);
  assert.equal(m.fromAddress(), 'casalsvilanova@rocroi.es');
});
