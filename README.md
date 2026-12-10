# Casals d'estiu · RocRoi — sistema d'inscripció i gestió

Aplicació web per gestionar les inscripcions dels casals d'estiu (vista pares/tutors i vista administrador).
**Sense base de dades**: tota la persistència són fitxers JSON + fitxers pujats, amb bloqueig d'escriptura.
Sense dependències npm (només Node.js ≥ 22.2).

## Posada en marxa

```bash
cp .env.example .env
npm run gen-key          # copia el valor a ENCRYPTION_KEY dins .env (i en fas còpia segura!)
# omple ADMIN_EMAIL i ADMIN_PASSWORD (mínim 10 caràcters) a .env
npm start                # http://localhost:3000
npm test                 # 19 proves
```

Crear/promoure un admin manualment: `npm run create-admin -- correu@exemple.cat "contrasenya-llarga"`.

> ⚠️ Si es perd `ENCRYPTION_KEY`, les dades xifrades (salut, DNI, pagaments, documents) **no es poden recuperar**.

## Configuració de tarifes (PENDENT de dades de l'organització)

`config/catalog.json` és la font de veritat de tipus de casal i tarifes (les setmanes es generen soles, vegeu més avall).
Les tarifes de **matí** (per tipus de casal) i de **tarda** són `null`: mentre ho siguin, comptaran 0 € i
l'aplicació ho avisa. Omple `per_week` i reinicia. Es poden fixar excepcions per setmana amb `"overrides": {"w03": 120}`.
Dinar: 48 €/setmana i 11 €/dia (ja configurat).

## Estructura de dades (`/storage`, fora de `public/`)

```
storage/
  data/
    users.json                       # usuaris (hash scrypt), rols, proveïdors OAuth
    sessions.json                    # sessions (només es guarda el hash SHA-256 del token)
    audit_log.jsonl                  # auditoria (una línia JSON per esdeveniment; només metadades)
    inscriptions/{user_id}__{id}.json
  uploads/{user_id}/{inscription_id}/
    dni_infant.pdf  cat_salut.jpg  autoritzacio.pdf  fitxa_salut.pdf  monoparental.pdf
    justificant_pagament_1.pdf ...   # contingut XIFRAT (AES-256-GCM)
```

Una inscripció = un JSON. Les dades no sensibles (nom, setmanes, adreça…) són en clar perquè l'admin pugui filtrar;
la part sensible (**DNI, CatSalut, salut, adults autoritzats i pagaments**) va dins `enc` (AES-256-GCM, subclau HKDF,
l'id de la inscripció com a AAD: un blob copiat a una altra inscripció no es pot desxifrar).

## Seguretat i RGPD

- `/storage` mai és públic. Els documents només es serveixen per `GET /api/inscriptions/:id/docs/:key/:fileId`,
  que valida sessió (propietari o admin), desxifra en memòria i fa stream. Un altre tutor rep 404.
- Pujades: PDF/JPG/PNG, màx. 10 MB, tipus validat pels *magic bytes* (no per extensió).
- Contrasenyes amb scrypt; sessions amb cookie `HttpOnly` + `SameSite=Lax`; protecció CSRF per capçalera; límit d'intents de login.
- Consentiments no premarcats (privacitat, salut, newsletter opcional) amb **timestamp, IP i versió**.
- Drets ARCO: `El meu compte` → descàrrega ZIP de totes les dades i supressió del compte (inscripcions + fitxers físics).
- Auditoria de qui veu/modifica/descarrega què (inclou lectures de l'admin sobre dades d'altres usuaris).
- Si hi ha proxy invers (nginx): `TRUST_PROXY=true`, `PUBLIC_URL=https://...` (activa cookies `Secure` i HSTS).

## OAuth (Google / Facebook)

Opcional. Omple `GOOGLE_CLIENT_ID/SECRET` i/o `FACEBOOK_APP_ID/SECRET` i registra els callbacks
`{PUBLIC_URL}/auth/google/callback` i `{PUBLIC_URL}/auth/facebook/callback`. Els botons apareixen sols.
**Aquesta part no s'ha pogut provar contra els proveïdors reals** (calen credencials).

## Regles de negoci implementades

- Dinars = setmanes × 48 € + dies solts × 11 € (els dies dins d'una setmana completa s'ignoren automàticament).
- Descomptes sobre el preu del casal (ver «Descomptes» més avall): monoparental, germans i codis. Només s'aplica el més alt entre el codi i els familiars.
- Pendent = total − suma dels pagaments (fins a 11). Admin: exportació CSV compatible amb Excel (`;`, coma decimal, BOM) i ZIP per participant.

## Setmanes automàtiques (no cal tocar res cada any)

Les setmanes (dilluns–divendres) es generen soles: la primera és la que conté el **22 de juny** i l'última la que conté l'**1 de setembre**
(si aquest dia cau en cap de setmana, compta la setmana següent). Són els ancoratges `season.start_anchor` / `end_anchor` de `config/catalog.json`.
Així el 2026 surten les 11 setmanes originals (22 juny → 4 setembre) i el 2027 serien 21 juny → 3 setembre. El nombre de setmanes pot variar entre 10 i 12.

L'any és automàtic: l'any en curs fins que acaba l'última setmana i, a partir d'aleshores, el següent. Es pot forçar amb `SEASON_YEAR=2026` a `.env`.
En arrencar, el servidor mostra la temporada activa. Cada inscripció desa l'any (`season_year`) i el CSV l'inclou (`any_casal`).
Quan comenci una temporada nova, **no es buida `storage/`**: les famílies que repeteixen necessiten les inscripcions de l'any anterior per reutilitzar les dades i els documents. Els identificadors de setmana `w01…` són relatius a l'any, però això no fa falta tocar-ho. Fes una còpia de seguretat de `storage/` (i de `ENCRYPTION_KEY`) abans de començar la temporada.

## Caducitat dels documents

DNI/identitat, CatSalut i document de família monoparental exigeixen una **data de caducitat** en pujar-los (el navegador la demana abans de triar el fitxer; el servidor ho valida).
- Si la data ja ha passat, el document es desa però queda **Caducat**: alerta vermella a la família (llista, pas Documents i pas Resum) i a l'admin (llista amb filtre "Amb documents caducats", fitxa, i columnes al CSV).
- Un document caducat no compta com a documentació completa i l'admin **no el pot validar**.
- La família (o l'admin) pot corregir la data sense tornar a pujar el fitxer; si la canvia la família sobre un document ja validat, l'admin l'ha de tornar a validar.
- Per canviar quins documents tenen caducitat: `expires: true` a `DOCS` (`src/lib/schema.js`).

## Tarifes i configuració (admin)

Menú **Tarifes i configuració** (`#/admin/tarifes`): l'administració pot canviar cada any **tots els preus**: dates de canvi de tarifa (Pre SS / PROMO / PVP), preus d'1 a 5 setmanes de matí (per grup de casal), tarda i "tot el dia", preu del dinar (setmana/dia) i % de descompte monoparental. Es desen a `storage/data/tariffs_{any}.json`; una temporada nova es crea copiant l'anterior amb les dates mogudes un any. Les dades de l'organització (raó social, NIF, adreça, IBAN, Bizum, nota d'IVA, instruccions de pagament) també s'hi editen i surten als PDF (`storage/data/settings.json`).
Per inscripció, l'admin pot forçar una tarifa (camp "Tarifa") o un descompte manual.

## Contractació: pressupost → compra → pagament → alta → rebut

1. La família completa dades i documents (passos 1-5) i envia la inscripció.
2. Pas 6 "Contractació": tria setmanes i dinar, veu el preu i **genera un pressupost** (`P-{any}-NNNN`, PDF).
3. **Accepta i contracta**: la tarifa i el preu queden fixats (encara que després canviïn les tarifes) i les setmanes es bloquegen.
4. Paga per transferència/Bizum (instruccions i concepte a la pantalla). L'admin registra els pagaments.
5. L'admin **confirma l'alta** (cal tot cobrat + documents obligatoris validats + dades fiscals de l'organització): s'emet la **factura** (`F-{any}-NNNN`, PDF) amb les dades de l'emissor congelades, NIF del client (opcional, es desa xifrat) i el desglossament d'IVA (IVA inclòs en els preus; 0 % = exempt, configurable a "Tarifes i configuració"). **Pendent de validar amb la gestoria** la numeració, l'IVA/exempció i el format abans d'usar-la oficialment.
L'admin pot anul·lar un pressupost (desbloqueja setmanes i tarifa) mentre no hi hagi factura. Passarel·la de targeta: s'hi pot connectar més endavant registrant el pagament automàticament com ara ho fa l'admin (punt d'extensió: `contracts.js` + pagaments).

## Informe per a l'ajuntament (edat i sexe)
El formulari recull el **sexe** del participant (nen / nena / altre-no ho indica, obligatori en enviar). Al llistat d'inscripcions es pot filtrar per **sexe** i per **edat** (des de / fins a), a més de la resta de filtres (setmana, estat…). Sota els filtres hi ha la taula **Participants per edat i sexe**, que es recalcula amb els filtres i es descarrega en CSV. L'edat és la del primer dia de la primera setmana escollida. El CSV general inclou les columnes `edat` i `sexe`. Les inscripcions anteriors sense sexe apareixen com «Sense dada» fins que s'editin.

## Tipus de casal i extres (sense esborrar)
Tipus de casal: a «Tarifes i configuració» es poden afegir tipus nous, assignar-los un grup de preus i **desactivar-los**. Un tipus desactivat no es mostra a les famílies ni com a opció de nova selecció, però les inscripcions que el van fer servir el conserven. No es poden esborrar. Els extres també es poden editar i desactivar; no hi ha botó d'esborrar.

## Famílies amb més d'un infant
Cada infant té la seva inscripció. Des del llistat «Les meves inscripcions», el botó «+ Afegir participant» crea una nova inscripció amb les dades del tutor ja omplertes.

## Filtres per temporada
El llistat d'inscripcions té un filtre «Temporada (any)» que es combina amb la resta de filtres. L'informe per franges d'edat de la Generalitat (3-5, 6-9, 10-12, 13-15, 16-17) apareix a sota dels filtres.

## Correus automàtics (src/lib/notify.js)
- **Confirmació** en enviar la inscripció (termini d'una setmana, reunió, web i contacte).
- **Recordatori** 15 dies abans del primer dia de casal amb la llista del que han de portar.
- No hi ha cron: el servidor revisa les pendents quan l'admin carrega la llista d'inscripcions (com a màxim cada 10 min). Cada correu es marca com a enviat a la inscripció i no es repeteix. Només s'envien si el SMTP està configurat.
- Textos i llista del que han de portar: «Tarifes i configuració» → Correus automàtics. Revisa-ho abans que s'enviïn recordatoris.

## Documents de l'any anterior
El DNI i la CatSalut validats i vigents d'una inscripció anterior del mateix infant (mateix nom, cognoms i data de naixement, i del mateix compte de família) es poden reutilitzar amb un botó a la pantalla de documents. Si el document ha caducat, la família i l'admin reben l'avís de caducitat i el document cal tornar-lo a pujar. Les fitxes d'autorització i de salut, i els consentiments, es tornen a demanar cada any.

## Pagament
A «Tarifes i configuració» es configuren IBAN, Bizum, instruccions i, opcionalment, un botó de pagament en línia (enllaç https). Les famílies el veuen al pressupost acceptat.

## Correu i recuperació de contrasenya

- Client SMTP propi sense dependències (`src/lib/mailer.js`): 587 amb STARTTLS o 465 amb TLS directe. Configura `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS` i `MAIL_FROM` al `.env` (veure `.env.example`). Es neguen les credencials sense xifrar si el servidor no és local.
- **Sense SMTP** (desenvolupament a localhost) els correus surten per la consola del servidor, amb l'enllaç inclòs: així es pot provar tot el flux sense servidor de correu. En producció sense SMTP no s'envia res i s'avisa al log.
- Flux: "Has oblidat la contrasenya?" (`#/forgot`) → correu amb enllaç `#/reset?token=…` (vàlid `RESET_TOKEN_MINUTES`, per defecte 60, **un sol ús**; un enllaç nou invalida l'anterior) → nova contrasenya (mín. 10 caràcters).
- Seguretat: la resposta és idèntica si el compte existeix o no; només es desa el hash del token; límit de sol·licituds per IP i per correu; en canviar la contrasenya es tanquen totes les sessions obertes i s'envia un avís al correu; tot queda a l'auditoria. També serveix per posar contrasenya a comptes creats amb Google/Facebook.
- A "Tarifes i configuració" l'admin té el botó **Envia un correu de prova** per comprovar l'SMTP.

## Aspecte (tema)

Tot l'aspecte visual (colors, tipografia, arrodoniments, capçalera, bàner d'inici de sessió) és a `public/theme.css`, amb variables al `:root`. Identitat RocRoi: logo a `public/brand/logo.svg` (o `logo.png`), tipografies Barlow / Barlow Condensed a `public/brand/fonts/`, botons CTA en groc rgb(247,227,37) amb text negre, i franja vermella/groga del logo. Els PDF de pressupost i rebut segueixen els mateixos colors.

## Tot configurable des de l'admin ("Tarifes i configuració")

Cap dada de negoci està fixada al codi: l'admin pot canviar des de `#/admin/tarifes`
- **Preus** (matí per grup, tarda, tot el dia), **dates de canvi de tarifa**, **dinar** i **% monoparental**.
- **Tipus de casal → grup de preus** (p. ex. assignar Summer Camp a un grup) i **crear grups nous** amb els seus preus.
- **Nombre de setmanes de les taules de preus** (1-12): ampliar-lo serveix per a packs (p. ex. 10 setmanes = temporada completa). Cada columna és el preu total d'aquell nombre de setmanes.
- **Extres** (samarreta, material, menús…): preu fix per inscripció o per setmana de casal; les famílies els poden afegir al pressupost. No entren a la base del descompte monoparental.
- **Regla de la temporada** (dates MM-DD d'inici i final, que defineixen la primera i l'última setmana). No es pot canviar si hi ha pressupostos acceptats.
- **Dades de l'organització** (fiscals, IBAN, IVA, textos) i **servidor de correu SMTP** (la contrasenya es desa xifrada; si no n'hi ha, es fan servir les variables SMTP_* del `.env`).

## Descomptes
- **Monoparental 10 %** (editable a Tarifes i configuració): només quan l'admin valida el document (un de sol per família, compartit per tots els germans).
- **Germans 10 %** (editable a Tarifes i configuració): a partir del segon germà elegible.
- Els dos descomptes s'apliquen només sobre el preu del casal: mai sobre el menjador (dinars), els extres ni la inscripció. Els germans es detecten automàticament, però el tutor ha de confirmar-ho a l'alta del segon infant (els cosins i altres infants no compten). Només té descompte si el germà fa el casal de dia sencer.
- **Monoparental + germans 20 %** (els dos descomptes sumats).
- Els descomptes familiars només s'apliquen al **preu del casal** (no als dinars ni als extres).
- **Codis de descompte** (10, 15, 20, 25 o 50 %): l'admin els genera a `#/admin/codis` i els pot desactivar. La família els aplica al pas de contractació, abans de generar el pressupost. Són per a tothom i tenen usos il·limitats. L'admin els pot treure d'una inscripció des de la fitxa (per mal ús o error).
- **Regla**: el codi i els descomptes familiars **no s'acumulen**; s'aplica només el més alt dels dos.

## Subvencions i justificant
- L'admin assigna una subvenció a la fitxa de la inscripció: **100 %** (amb certificat de serveis socials) o **75 %** (la família paga el 25 %).
- L'economia (pendent de pagament, pressupost i factura) només compta la part que paga la família.
- El **justificant de subvenció** (Word) s'omple amb la plantilla de l'organització (`config/templates/justificant-subvencio-2027.docx`) amb les dades de la inscripció. Es descarrega des de la fitxa de l'admin i des del pas de contractació de la família, sempre amb un pressupost acceptat.
- El camp «Total pagat» del justificant és **només la part de la família** (0 € amb el 100 %, el 25 % del preu amb el 75 %). Aquesta regla és a `src/lib/subsidy-rules.js` (`total_pagat: 'part_familia'`). Si cal mostrar el preu total, canviar-ho a `'preu_total'`.
- Subvenció i codi no es poden canviar amb un pressupost acceptat: cal anul·lar-lo primer. Qualsevol canvi de preu deixa els pressupostos oberts com a substituïts.

## Temporades passades (congelades)
- Cada temporada té les seves tarifes a `storage/data/tariffs_{any}.json`. Quan una temporada acaba (en arrencar el servidor amb un any nou), es desa una còpia fixa `storage/data/season_{any}.json` amb les setmanes, les tarifes i els tipus.
- Els imports de les inscripcions d'una temporada passada es calculen amb la seva còpia fixa, no amb les tarifes ni les dates de l'any actual. Així els totals, els pendents i els exports d'anys anteriors no canvien.
- El filtre de setmana de les llistes i l'exportació setmanal fan servir la temporada actual si no se n'indica cap (les setmanes es repeteixen cada any).
- El CSV i l'Excel de la selecció fan servir les etiquetes de setmana de la temporada de cada inscripció. Si la selecció té més d'una temporada, les columnes de setmana porten l'any al títol.
- **Còpies de seguretat de les temporades:** `storage/backups/seasons/season_{any}.json`. Si s'esborra `season_{any}.json` o `tariffs_{any}.json` d'una temporada passada, en arrencar el servidor es restaura (la còpia fixa conté les tarifes completes). Les còpies de seguretat no es sobreescriuen automàticament.

## Calendari i tancament de setmanes
- Les setmanes, el tipus de casal i el dinar es trien al **pas 3 (Logística)**. El pas 6 (Contractació) només revisa el calendari i genera el pressupost.
- **Tancament**: cada setmana es tanca el **dijous anterior a les 00:00** (hora de Madrid). Després d'aquest moment la família no pot afegir, treure ni canviar aquella setmana (el calendari la mostra desactivada, «tancada»). L'admin sí que la pot modificar.
- La data de tancament de cada setmana és el camp `tanca` del catàleg (`src/lib/calendar.js`).

## Preus per nombre de setmanes i grups
- **Més de 5 setmanes**: la taula de preus té els totals per a 1..m setmanes. Per a més setmanes, cada setmana extra costa l'increment de la darrera setmana de la taula (p. ex. amb m = 5: preu(5) − preu(4)), i aquest increment no es torna a reduir. Exemple: 4 setmanes 400 €, 5 setmanes 480 € (increment 80 €): 6 setmanes 560 €, 7 setmanes 640 €.
- **Grups**: màxim **6** infants per grup si tenen de **4 a 6 anys** (els més petits necessiten més atenció); **10** per a la resta. El grup és de la mateixa edat exacta.

## Places per setmana i tipus de casal
- L'admin fixa el **màxim de places per cada setmana i tipus de casal** a `#/admin/places` (buit = sense límit). La tarda és una columna pròpia, perquè no té tipus.
- Compta els infants amb inscripció **enviada** de la temporada que tenen aquella setmana i aquell tipus.
- Quan una setmana i un tipus són plens, la família no els pot afegir (el calendari els mostra com «plena» i el servidor no ho permet). Les places que ja tenia es mantenen. L'admin sí que pot afegir-los.
- El calendari mostra les places lliures de cada setmana segons el tipus triat.

## Dies d'assistència per setmana de matí
- A cada setmana de matí triada, la família marca els **dies que hi assisteix** (Dl a Dv). Per defecte són els 5 dies (setmana completa).
- Cada setmana de matí té el seu preu (el que fixa l'admin per a aquella posició). Si la família no hi va tots els dies, es resta el **20 % del preu de la setmana per cada dia que no hi va**: 1 dia 20 %, 2 dies 40 %, 3 dies 60 %, 4 dies 80 %, 5 dies 100 %. Els percentatges són editables a `#/admin/tarifes`.
- La tarda i el dinar no canvien amb els dies.
- El descompte de **tot el dia** (matí + tarda + dinar) només s'aplica a les setmanes completes (5 dies).
- Una baixa només es pot registrar en un dia que l'infant té assignat aquella setmana. El cost del dia és el preu del casal entre els dies totals d'assistència.

## Extres, segona samarreta i factura
- **Menú halal** (o qualsevol extra amb unitat «Per setmana de dinar»): es cobra per cada setmana amb servei de dinar completa (`dinar_setmanes_completes`). Només és visible i es cobra si la família ha triat dinar. Es crea a «Tarifes i configuració» → Extres, amb preu 8 € i unitat «Per setmana de dinar».
- **Extra per dia de dinar** (unitat «Per dia de dinar»): es cobra per cada dia de dinar, és a dir 5 per cada setmana completa de dinar més els dies solts.
- **Segona samarreta**: si la inscripció té **4 o més setmanes diferents** (matí i tarda sense repetir), s'indica amb l'avís «⚠ 2a samarreta» a la llista d'inscripcions de l'admin i a la columna «Segona samarreta» de l'Excel. No té cost. El llindar és `segona_samarreta_min_setmanes` a `config/catalog.json`.
- **Factura opcional**: al pas de contractació la família pot marcar «Vull factura». El text que hi apareix es configura a «Dades de l'organització» → «Text de la casella de factura». Es guarda a la inscripció com a `factura_solicitada` i apareix a l'Excel.

## Proves
- `npm test` (`node --test`): tests de l'API, de tarifes, de grups, de correu, de baixes i del tancament de setmanes.
- `npm run loadtest -- 3000 20 300`: prova de càrrega amb dades sintètiques (3.000 famílies, concurrència 20 i un pic de 300 enviaments alhora), en un directori temporal que s'esborra al final. No toca `storage/`.
- Per a la prova de la interfície, arrencar el servidor amb una carpeta de dades temporal (`STORAGE_DIR`) i una clau de prova; no fer-la servir amb dades reals.
- En una prova sense dades reals, és recomanable provar la contractació completa: dades, documents, calendari (pas 3), codi, pressupost, acceptació, pagament, alta, factura i justificant.

## Pendent (encara no implementat)
- Samarreta extra per a 4 o més setmanes amb avís a l'admin; menú halal (+8 €, només amb dinar); factura opcional amb text editable; grup només de tarda.
- Pagament en efectiu marcat per l'admin; pujada del comprovant de transferència o Bizum als documents del tutor; exportació a Excel de la selecció d'inscripcions.
- Segona inscripció del mateix infant (hereta tutor, documents i dades).
- Document de condicions legals (pendent de Jaume).
- Memòria per temporada (no urgent).
