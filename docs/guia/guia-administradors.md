# Guia per a l'administració · Casals d'estiu RocRoi

Aquesta guia explica, pas a pas, com fer servir l'aplicació d'inscripcions des del panell d'administració. No cal saber res de tècnica: només cal un navegador (Chrome, Safari, Edge o Firefox) i l'adreça de la web.

Les captures d'aquesta guia corresponen a dades de prova. A la pantalla real veureu els noms i les dades de les famílies.

---

## Índex

1. [Entrar a l'aplicació](#1-entrar-a-laplicació)
2. [El menú superior](#2-el-menú-superior)
3. [Llistat d'inscripcions](#3-llistat-dinscripcions)
4. [Obrir una inscripció (fitxa)](#4-obrir-una-inscripció-fitxa)
5. [Validar documents](#5-validar-documents)
6. [Contractació: pressupost, pagaments i alta](#6-contractació-pressupost-pagaments-i-alta)
7. [Participants per edat i sexe (informe)](#7-participants-per-edat-i-sexe-informe)
8. [Exportar dades (Excel i ZIP)](#8-exportar-dades-excel-i-zip)
9. [Tarifes i configuració](#9-tarifes-i-configuració)
10. [Correus automàtics](#10-correus-automàtics)
11. [Auditoria](#11-auditoria)
12. [Preguntes freqüents](#12-preguntes-freqüents)
13. [Quan cal avisar el suport tècnic](#13-quan-cal-avisar-el-suport-tècnic)

---

## 1. Entrar a l'aplicació

1. Obriu l'adreça de la web.
2. A la pantalla d'inici de sessió, escriviu el **correu electrònic** i la **contrasenya** del vostre compte d'administració.
3. Premeu **Entra**.

![Pantalla d'inici de sessió](img/01-inici-sessio.png)

**Si heu oblidat la contrasenya:** premeu «Has oblidat la contrasenya?». Rebreu un correu amb un enllaç per crear-ne una de nova. L'enllaç caduca al cap d'una hora i només es pot fer servir una vegada.

**Idioma:** el panell d'administració sempre és en català. Les famílies poden triar l'idioma des del desplegable de la part superior.

---

## 2. El menú superior

Un cop dins, la barra superior té tres seccions:

| Opció | Per a què serveix |
|---|---|
| **Inscripcions** | Veure totes les inscripcions, filtrar-les, obrir-ne una i exportar-les. És la pantalla on passareu més temps. |
| **Tarifes i configuració** | Preus, tipus de casal, dades de l'organització, pagament, correus automàtics i servidor de correu. |
| **Auditoria** | Registre de qui ha fet cada canvi i quan. |

A la dreta hi ha el vostre correu, el desplegable d'idioma i el botó **Surt**. Premeu **Surt** quan acabeu, sobretot en un ordinador compartit.

---

## 3. Llistat d'inscripcions

Es mostra en entrar a **Inscripcions**.

![Llistat d'inscripcions](img/05-admin-llistat.png)

### 3.1 Filtrar

A la part superior hi ha els filtres. Podeu combinar-ne diversos; el llistat s'actualitza sol.

| Filtre | Què fa |
|---|---|
| **Cerca (nom, DNI, correu)** | Escriviu part del nom, cognoms, DNI o correu. No cal accents. |
| **Setmana** | Només les inscripcions que tenen aquella setmana. |
| **Tipus de casal** | Matí, tarda, tot el dia, etc. |
| **Pagament** | Pagat / pendent. |
| **Documentació** | Completa, incompleta o amb documents caducats. |
| **Contractació** | Sense pressupost, pendent de pagament, pagat, rebut emès… |
| **Estat** | Esborrany (la família encara no l'ha enviada) o enviada. |
| **Sexe** | Nen, nena, altre o sense indicar. |
| **Edat des de / fins a** | Per trobar infants d'un tram d'edat. |
| **Temporada** | Any del casal. Per defecte, l'any actual. Si hi ha temporades anteriors, n'apareixen a la llista. |

Sota els filtres hi ha el recompte («3 inscripcions») i el **total pendent de cobrar** del que es veu a la pantalla.

**Consell:** per veure les inscripcions que falten documents, trieu *Documentació → Incompleta*. Per veure les que ja han de pagar, trieu *Contractació → Pendent de pagament*.

### 3.2 Entendre les columnes

| Columna | Significat |
|---|---|
| **Participant** | Cognoms i nom de l'infant. |
| **Tutor/a** i **Contacte** | Nom, telèfon i correu de la família. |
| **Setmanes** | Quantes setmanes de matí (M) i de tarda (T) ha triat. |
| **Casal** | Tipus de casal. |
| **Total / Pagat / Pendent** | Imports en euros. |
| **Pagament** | Resum del pagament. |
| **Contractació** | Estat del pressupost (veure apartat 6). |
| **Docs** | *Completa* o *Incompleta*. |
| **Samarreta** | Si la samarreta ja s'ha entregat. |
| **Estat** | *Esborrany* o *Enviada*. |

Les files en **Esborrany** sense nom són inscripcions que la família ha començat i no ha acabat. No cal fer-hi res: si la família no les envia, no compten en els totals.

### 3.3 Obrir una inscripció

Premeu el botó **Obre** de la fila. S'obre la fitxa (apartat 4).

---

## 4. Obrir una inscripció (fitxa)

![Fitxa d'una inscripció](img/07-admin-fitxa-inscripcio.png)

La fitxa és llarga. Les seccions, de dalt a baix:

1. **Capçalera:** número de la inscripció, data de creació i última modificació. A la dreta hi ha els botons **Descarrega ZIP** (tota la documentació i les dades en un sol fitxer) i **← Llista** (tornar al llistat).
2. **Contractació:** l'estat del pressupost i de la factura (apartat 6).
3. **Resum econòmic i pagaments:** imports per matí, tarda i dinars, i la graella per registrar cada pagament.
4. **Gestió interna** (només visible per a l'administració):
   - *Samarreta entregada*.
   - *Talla verificada*.
   - *Descompte manual (%)*. Normalment no cal tocar-ho: el descompte de família monoparental es calcula sol quan el document ho acredita.
   - *Tarifa*. Normalment és *Automàtica*.
   - *Notes internes*. No les veu la família.
5. **Documents:** els documents que ha pujat la família, amb el seu estat i les dates de caducitat.
6. **Dades del tutor/a, participant, logística i casal:** les dades que ha omplert la família. Les podeu revisar, però si cal canviar-ne alguna, és millor demanar-ho a la família o fer-ho amb cura.
7. **Consentiments:** només de lectura. Registren si la família ha acceptat cada text legal, amb la data i la IP.

**Important:** si una inscripció ja té un pressupost acceptat, les setmanes queden bloquejades. Per canviar-les, cal anul·lar el pressupost primer.

---

## 5. Validar documents

Els documents obligatoris són:

- **Document d'identitat de l'infant** (DNI, NIE o passaport / llibre de família).
- **Carnet de CatSalut de l'infant.**
- **Fitxa d'autorització** (signada).
- **Fitxa de salut** (si l'infant té alguna malaltia o al·lèrgia a informar).
- **Justificants de pagament** (opcional).

Per validar un document:

1. Obriu la fitxa de la inscripció.
2. A la secció **Documents**, cerqueu el document i premeu **Veure** per obrir-lo.
3. Si és correcte, premeu **Valida**.
4. Si no ho és (il·legible, caducat, de l'infant equivocat…), no el validis i anota el motiu a les notes internes. La família veurà que cal pujar-lo de nou.

**Caducitat:** en pujar un document amb data de caducitat, la família l'ha d'indicar. Si la data passa, el document apareix en vermell com a *caducat* i la inscripció deixa de comptar com a completa. Podeu corregir la data des de la mateixa fila.

**Descompte de família monoparental:** es concedeix només quan el document està validat. Si el document ho acredita, valideu-lo i el descompte es calcula sol.

**L'alta no es pot confirmar** fins que tots els documents obligatoris estiguin validats.

---

## 6. Contractació: pressupost, pagaments i alta

Aquest és el procés complet d'una inscripció, d'un extrem a l'altre:

| Pas | Qui | Què passa |
|---|---|---|
| 1. Enviament | Família | Completa les dades, els documents i envia la inscripció. |
| 2. Pressupost | Família | Tria setmanes i dinars i genera el pressupost (número **P-2026-NNNN**). |
| 3. Acceptació | Família | Accepta el pressupost. El preu i les setmanes queden fixats. |
| 4. Pagament | Família i administració | La família paga per transferència o Bizum. Vosaltres registreu cada pagament. |
| 5. Alta | Administració | Quan tot està cobrat i validat, confirmeu l'alta. S'emet la factura (**F-2026-NNNN**). |

### 6.1 Registrar un pagament

![Resum econòmic i pagaments](img/07-admin-fitxa-inscripcio.png)

1. A la fitxa, a **Resum econòmic i pagaments**, escriviu l'**import** a la casella del primer pagament lliure.
2. Escriviu la **data** i trieu el **mètode** (transferència, Bizum, efectiu…).
3. Afegiu observacions si cal (per exemple, «ingrés del pare»).
4. Premeu **Desa els pagaments**.

Els totals s'actualitzen sols: *Pagat* i *Pendent de pagament*.

**Consell:** poseu sempre el mètode i la data reals. Serveixen per a la contabilitat i per a l'informe de l'ajuntament.

### 6.2 Confirmar l'alta i emetre la factura

L'alta només es pot confirmar si es compleixen totes aquestes condicions:

- El pressupost està acceptat.
- Queden **0,00 €** pendents.
- Tots els documents obligatoris estan validats.
- Les dades fiscals de l'organització estan completes (apartat 9.4).

Quan es compleixen:

1. Premeu **Confirma l'alta i emet la factura**.
2. Confirmeu la finestra d'avís.
3. Es genera la factura en PDF. Podeu descarregar-la des de la mateixa secció.

Un cop emesa, la factura no es modifica. Si cal corregir-la, consulteu l'apartat 12.

### 6.3 Anul·lar un pressupost

Si la família vol canviar les setmanes o el pressupost és erroni, podeu anul·lar-lo mentre no hi hagi factura: premeu **Anul·la el pressupost** i escriviu el motiu (queda registrat). Això desbloqueja les setmanes i la tarifa. Un cop anul·lat, la família pot generar un pressupost nou.

---

## 7. Participants per edat i sexe (informe)

Sota els filtres hi ha el panell **Participants per edat i sexe**. Feu clic a la seva capçalera per desplegar-lo.

![Informe desplegat](img/06-admin-participants-edat-sexe.png)

Mostra una taula amb els participants per **tram d'edat** (3-5, 6-9, 10-12, 13-15 i 16-17 anys) i per **sexe**. Serveix per a l'informe que demana l'ajuntament.

- Per descarregar-la, premeu **Descarrega taula (CSV)**.
- L'informe respon als filtres que tingueu actius. Si voleu l'informe de tots els participants, torneu a deixar els filtres en *Tots*.

---

## 8. Exportar dades (Excel i ZIP)

### 8.1 Excel (CSV)

1. Apliqueu els filtres que vulgueu (per exemple, només la temporada 2026).
2. Premeu **Exporta CSV (Excel)**, a dalt a la dreta.
3. Es descarrega un fitxer que s'obre amb Excel o amb Google Sheets. Els camps estan separats per punt i coma i el text està preparat per a l'Excel en català o castellà.

Només s'exporten les inscripcions que es veuen amb els filtres actius.

### 8.2 Llibre setmanal (Excel o PDF)

Filtreu per una **setmana** i apareixen els botons **Exporta la setmana (Excel)** i **Exporta la setmana (PDF)**.

- **Excel:** el llibre amb les pestanyes General (amb les columnes de dilluns a divendres per passar llista), Acollida, un full per cada grup (amb el nom del monitor), Per edats, Menjador i Recompte. Les files de famílies amb grup o amics surten en groc.
- **PDF:** el mateix contingut en horitzontal, per imprimir i repartir als monitors. Cada full comença en una pàgina nova i les files amb grup o amics surten ressaltades.

Per omplir els fulls de grup, cal aplicar la proposta de grups (apartat 8.3) i assignar un monitor a cada codi a **Tarifes i configuració** (apartat 9.4).

### 8.3 Grups de cada setmana (proposta automàtica)

Quan filtreu per una setmana, apareix el botó **Proposta de grups**. El sistema proposa els grups de cada torn (matí i tarda):

- Cada grup té **com a màxim 6 infants** i tots són **de la mateixa edat**. Si hi ha 12 infants de 9 anys, es fan dos grups.
- Els codis (per exemple `M09A` o `T09B`) els genera el sistema.
- Si un tutor ha indicat un amic, el sistema intenta posar-lo al mateix grup.

La proposta es mostra primer, sense canviar res. Reviseu-la i premeu **Aplica la proposta** per guardar-la. Aquest pas sobreescriu els codis de grup que hi hagi per a aquella setmana.

**Avisos:** si un amic no pot anar al mateix grup (per exemple, perquè té una altra edat, un altre torn o el grup és ple), el sistema ho indica:

- a la columna **Avís de grup** de la llista,
- al full **AVISOS** de l'Excel i al PDF,
- a la proposta.

Aquests avisos serveixen per avisar els tutors que no podrà ser amb el seu amic.

### 8.4 ZIP d'una inscripció

Des de la fitxa, premeu **Descarrega ZIP**. Rep un fitxer comprimit amb les dades de la inscripció i tots els documents pujats. Serveix per guardar-ne una còpia o per enviar-la a qui calgui.

**Aquest fitxer conté dades personals.** No el guardeu en llocs compartits i esborreu-lo quan ja no el necessiteu.

---

## 9. Tarifes i configuració

Entreu a **Tarifes i configuració**. La pantalla és llarga i està dividida en blocs.

![Tarifes i configuració](img/08-admin-tarifes-configuracio.png)

Un missatge vermell a dalt indica si queden dades per omplir. Mentre hi siguin, les factures no es poden emetre correctament.

### 9.1 Dates de canvi de tarifa

Dates de canvi entre les tarifes **Pre SS**, **PROMO** i **PVP**. Les famílies veuen el preu que correspon a la data en què fan la inscripció.

### 9.2 Descomptes

- **Preu del dinar**, per setmana completa i per dia solt.
- **Descompte de família monoparental (%)**. Es concedeix només amb el document validat.

### 9.3 Preus per tipus de casal i grup

Una taula per cada grup de preus (per exemple, Summer Camp, Matí esportiu o Tarda). Cada cel·la és un preu per **nombre de setmanes** (1 a 5), amb tres files: **Pre SS**, **PROMO** i **PVP**. Si voleu canviar un preu, escriviu el nou import i premeu **Desa les tarifes i els extres** al final de la pantalla.

**Afegir un tipus de casal:** escriviu el nom a *Nou tipus de casal*, premeu **+ Afegeix el tipus (cal desar)** i després desa les tarifes (veure més avall). Un tipus nou sense grup de preus surt com a «tarifa pendent» fins que li n'assigneu un.

**Desactivar un tipus:** desmarqueu la casella **Actiu** de la fila del tipus i desin les tarifes. Un tipus desactivat deixa de sortir a les famílies, però les inscripcions que el van fer servir el conserven. **No cal (ni es pot) esborrar res.** Per reactivar-lo, torneu a marcar la casella.

**Extres:** productes com material o menjars especials. Es poden afegir amb **+ Afegeix un extra**, i també desactivar-los i reactivar-los amb la casella *Actiu*. Els extres inactius es conserven però no es mostren a les famílies.

### 9.4 Dades de l'organització

Dades fiscals i de contacte que surten a pressupostos i factures: nom comercial, NIF, adreça, IBAN i text de pagament. **Aquestes dades són obligatòries per emetre factures.** Sense elles, l'alta no es pot confirmar.

Des d'aquest bloc també configureu:

- **Botó de pagament en línia** (opcional). Ha de ser un enllaç que comenci per `https://`.
- **Instruccions de pagament** per transferència i Bizum.

Premeu **Desa les dades** quan acabeu.

### 9.5 Temporada

Les dates de la temporada (inici i fi) determinen les setmanes que es mostren a les famílies. **Canviar les dates reassigna les setmanes.** El sistema no ho permet si ja hi ha pressupostos acceptats. Cal anul·lar-los abans.

---

## 10. Correus automàtics

L'aplicació envia dos correus sense que hagueu de fer res:

1. **Confirmació**, en enviar la inscripció.
2. **Recordatori**, 15 dies abans del primer dia de casal, amb la llista del que cal portar.

Els correus surten en l'idioma de cada família (català, castellà, francès o anglès).

**Revisar els textos:** a **Tarifes i configuració**, al bloc **Correus automàtics**, podeu editar el text de la confirmació, del recordatori i la llista del que cal portar, en cada idioma. **Reviseu-los abans que surtin els primers recordatoris.**

**Quan s'envien:** el sistema els revisa quan algú de l'administració obre el **llistat d'inscripcions**. Cada correu s'envia una sola vegada.

**Probar el correu:** a **Servidor de correu (SMTP)**, premeu **Envia un correu de prova** per comprovar que el servidor funciona.

**Important:** sense servidor de correu configurat, no s'envia res. Cal confirmar-ho amb el suport tècnic abans de l'inici de les inscripcions.

---

## 11. Auditoria

El registre d'**Auditoria** mostra cada acció: qui ha entrat, quines inscripcions s'han modificat, quins documents s'han descarregat, quins canvis s'han fet a les tarifes. Serveix per saber qui ha fet què i quan.

- Cada fila té la data, el responsable i l'acció.
- Si la fila té un número d'inscripció, podeu premer-lo per obrir la fitxa.

El registre no mostra els valors dels camps, només el tipus de canvi.

---

## 12. Preguntes freqüents

**Una família diu que no pot veure un pressupost.**
Comproveu que la inscripció estigui *Enviada* i que els documents obligatoris estiguin pujats. Sense això, el pressupost no es genera.

**He validat un document per error.**
Obriu el document i premeu **Desvalida** (o torneu a pujar-lo des de la família). Quedarà registrat a l'auditoria.

**La família ha canviat les setmanes després d'acceptar el pressupost.**
No es pot, per seguretat. Anul·leu el pressupost (apartat 6.3), la família el torna a generar i tot queda registrat.

**He posat un import de pagament malament.**
Edita l'import i desa de nou. El registre d'auditoria conserva el canvi.

**Una factura té un error.**
Una factura emesa no es modifica. Cal avisar el suport tècnic i la gestoria.

**No veig el llistat actualitzat.**
Premeu la tecla **F5** o recarregueu la pàgina. Si segueix igual, tanqueu i torneu a entrar.

**Una família ha oblidat la contrasenya.**
Que premi «Has oblidat la contrasenya?» a la pantalla d'inici de sessió.

**Vull que una família elimini la seva inscripció.**
Només es pot fer si no té pagaments registrats. En cas contrari, cal avisar l'organització per tractar-ho amb calma.

---

## 13. Quan cal avisar el suport tècnic

Aviseu el suport tècnic si passa alguna d'aquestes coses:

- Una pantalla mostra un error que no desapareix en recarregar.
- No es poden emetre factures o aparèixen dades fiscals incorrectes.
- Els correus automàtics no surten.
- Una família diu que no pot entrar i el restabliment de contrasenya no funciona.
- Veieu dades d'una família que no és la vostra o un error de seguretat.

En avisar, indiqueu la pantalla on esteu, què esteu fent i, si hi ha, el missatge d'error exacte (feu-ne una captura).

**No envieu contrasenyes ni dades personals per correu.**
