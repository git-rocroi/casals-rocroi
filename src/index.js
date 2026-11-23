import { loadConfig } from './config.js';
import { createApp } from './server.js';

const config = loadConfig();
let app;
try {
  app = await createApp(config);
} catch (e) {
  console.error(`\n[error] No s'ha pogut arrencar: ${e.message}\n`);
  process.exit(1);
}

app.server.listen(config.port, config.host, () => {
  console.log(`Casals RocRoi escoltant a http://${config.host}:${config.port}  (storage: ${config.storageDir})`);
  const w = app.catalog.weeks;
  console.log(`Temporada ${app.catalog.year}: ${w.length} setmanes (${w[0].start} → ${w[w.length - 1].end})`);
  if (!config.adminEmail) console.log('[avís] Cap ADMIN_EMAIL definit: crea un admin amb "npm run create-admin -- email contrasenya".');
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    console.log(`\n${sig}: tancant...`);
    app.server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  });
}
