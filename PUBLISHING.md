# Veröffentlichung des MCP-Servers auf npm (interne Anleitung)

Diese Anleitung beschreibt Schritt für Schritt, wie `mcp-easycompliance`
in ein eigenes öffentliches Repository überführt und auf npm veröffentlicht
wird. Sie folgt dem erprobten Ablauf des n8n-Pakets
(`n8n-nodes-easycompliance/PUBLISHING.md`, Erstveröffentlichung 2026-07-31)
und übernimmt dessen gelernte Betriebsfakten.

---

## Schritt 1: Eigenes öffentliches GitHub-Repository anlegen

Der Ordner `mcp-easycompliance/` wird in ein **eigenes, öffentliches**
Repository überführt: `github.com/Siemssen-Consulting-GmbH/mcp-easycompliance`
(`repository.url`/`bugs.url` in `package.json` zeigen bereits dorthin).

Beim Anlegen auf GitHub **keine** Startdateien generieren lassen (README,
.gitignore und LICENSE bringt das Paket selbst mit).

**Datei-Upload-Liste** (Lehre aus dem n8n-Release: die Dotfiles wurden beim
ersten Upload vergessen – hier sind sie explizit aufgeführt):

```
.eslintrc.js                         ← DOTFILE, nicht vergessen!
.gitignore                           ← DOTFILE, nicht vergessen!
.github/workflows/npm-publish.yml    ← DOTFILE-Ordner, nicht vergessen!
LICENSE
PUBLISHING.md
README.md
deploy/DEPLOYMENT.md
deploy/Dockerfile.example
deploy/mcp-easycompliance.service.example
deploy/nginx_mcp.conf.example
package.json
package-lock.json
src/api.ts
src/config.ts
src/http.ts
src/server.ts
src/stdio.ts
src/tools.ts
test/livetest.mjs
test/livetest_http.mjs
test/offline.mjs
tsconfig.json
```

(`node_modules/` und `dist/` werden NICHT hochgeladen – `.gitignore` deckt
beide ab; `dist/` entsteht beim Build.)

## Schritt 2: Lokal bauen, linten, testen

```bash
cd mcp-easycompliance
npm ci
npm run lint     # Standard-TypeScript-Lint – Findings beheben
npm run build    # kompiliert nach dist/
npm run test:offline  # nachgebaute API, ohne Key; vergleicht im Monorepo auch api/mcp.php
EC_API_KEY=<Testkunden-Key> npm run livetest        # Live-Harness (STDIO-Logik)
EC_API_KEY=<Testkunden-Key> npm run livetest:http   # Live-Harness (Streamable HTTP)
```

Der Testkunden-Key kommt vom Maintainer, wird nur als Umgebungsvariable
gesetzt und nie committet.

## Schritt 3: Auf npm veröffentlichen ✅ ERLEDIGT (2026-08-12)

**Status:** `mcp-easycompliance@0.1.0` ist veröffentlicht – über den
GitHub-Actions-Workflow im Org-Repo, inklusive Provenance-Attestation
(Registry-Feld `dist.attestations`). Verifiziert per Registry-Abfrage,
Testinstallation und Live-Lauf des installierten Pakets über echten
STDIO-Transport gegen die Produktions-API (4/4 PASS, 2026-08-12).

**Beim Erstrelease gelernter Betriebsfakt:** Der Workflow-Lauf erzeugte die
GitHub-Warnung „Node.js 20 is deprecated … being forced to run on
Node.js 24" – `actions/checkout@v4` und `actions/setup-node@v4` targeten
die abgekündigte Node-20-Runner-Runtime. Der Workflow in diesem Repo nutzt
seit dem Fix **v5** beider Actions; die Kopie im Org-Repo entsprechend
nachziehen.

**Noch offen (Maintainer):** In den npm-Paketeinstellungen den **Trusted
Publisher** auf das Org-Repo/Workflow konfigurieren, danach den
Granular-Token widerrufen und das GitHub-Secret `NPM_TOKEN` löschen.
Wichtig dafür: Der Workflow enthält seit dem Codex-Fix einen
`npm install -g npm@latest`-Schritt vor dem Publish – Trusted Publishing
(OIDC) setzt npm CLI ≥ 11.5.1 voraus, Node 22 bündelt eine ältere
Version. Beim Nachziehen der Workflow-Kopie im Org-Repo (v5-Actions)
diesen Schritt mit übernehmen.

Ursprüngliche Anleitung (der Vollständigkeit halber):

Der Actions-Workflow `.github/workflows/npm-publish.yml` ist 1:1 vom
n8n-Repo übernommen (workflow_dispatch + release-Trigger,
`npm publish --provenance --access public`). Gelernte Betriebsfakten
aus dem n8n-Release, die hier bereits berücksichtigt sind:

- **`node-version: 22`** (nicht 20) im Workflow.
- **Granular-Token für die Erstveröffentlichung:** Berechtigung *Read and
  write* mit Geltungsbereich **„All packages"** (ein auf einen Org-Scope
  beschränkter Token darf ein unscoped Paket nicht anlegen → 403) und
  **„Bypass two-factor authentication"** angehakt (CI kann kein OTP
  liefern). Token als GitHub-Secret `NPM_TOKEN` im neuen Repo hinterlegen.
- **Nach der Erstveröffentlichung:** In den npm-Paketeinstellungen den
  **Trusted Publisher** auf das GitHub-Repo/Workflow konfigurieren
  (wie beim n8n-Paket bereits eingerichtet), danach den Granular-Token
  **widerrufen** und das Secret `NPM_TOKEN` löschen. Zukünftige Releases
  laufen dann tokenlos über den Actions-Workflow mit Provenance-Signatur.

Ablauf der Erstveröffentlichung:

1. Paketname prüfen: `npm view mcp-easycompliance` → „404" = frei
   (Stand 2026-08-12: frei).
2. Granular-Token anlegen (siehe oben), als `NPM_TOKEN`-Secret hinterlegen.
3. Workflow „Publish to npm" manuell starten (workflow_dispatch) oder ein
   GitHub-Release `v0.1.0` anlegen.
4. Verifizieren: `npm view mcp-easycompliance version`, Testinstallation
   `npx -y mcp-easycompliance` (mit gesetztem `EC_API_KEY`) und ein
   Live-Lauf des installierten Pakets.
5. Trusted Publisher konfigurieren, Token widerrufen, Secret löschen.

## Schritt 4: Pflege

- Jede Änderung als neue **semver**-Version über den Actions-Workflow
  releasen (`version` in `package.json` erhöhen, Release anlegen).
- **WICHTIG – Version IMMER zuerst erhöhen:** npm verweigert das erneute
  Veröffentlichen einer bereits publizierten Version („You cannot publish
  over the previously published versions"). Genau daran scheiterte der
  Workflow-Lauf vom 2026-08-12 (zweiter Lauf mit unveränderter 0.1.0 –
  ohne Schaden: 0.1.0 war bereits vollständig auf npm). Ablauf je Release:
  `version` in `package.json` **und** `package-lock.json` erhöhen (im
  Monorepo erledigt, Stand: 0.2.1), Dateien ins GitHub-Repo übernehmen,
  dann Release anlegen bzw. den Workflow starten.
- Die npm-Warnungen des Fehlversuchs sind behoben bzw. unkritisch:
  `repository.url` steht jetzt normalisiert mit `git+`-Präfix in der
  package.json (npm hatte das beim Publish selbst korrigiert); die Warnung
  „Unknown user config always-auth" stammt aus einer `.npmrc` auf dem
  GitHub-Runner-Image bzw. einer global gesetzten npm-Konfiguration – im
  Paket selbst gibt es keine `.npmrc`, mit npm 11 verschwindet die Option.
- API-Änderungen von easycompliance (neue Parameter, Methoden, Antwort-Header,
  Kennungen in `X-Notes`) in `src/tools.ts`/`src/api.ts` UND wortgleich in
  `api/mcp.php` nachziehen und im README dokumentieren; `npm run test:offline`
  meldet jede Abweichung zwischen Paket und PHP-Endpunkt.
- **0.2.0 (22.12.2026):** Hinweise der API (`notes`), Stand und
  Parameter der 50%-Regeln (`rules50`, `rules50_notes`), getroffene Schreibweise
  (`matchedName`), Meldungstext bei 503. Der Remote-Endpunkt hat denselben Stand.
- **0.2.1 (24.12.2026):** Beschreibungen nennen die Felder `additionalNameParts` und
  `searchedName` (vorher `zusatzname`, `zusatz_teile`, `schreibweise`), dazu die
  Kennung `additional-name-parts` in `notes`. Der Remote-Endpunkt hat diese Texte
  seit PR #694; seine eigene Versionsnummer (`EC_MCP_VERSION`) bleibt.
- Bei SDK-Major-Updates (`@modelcontextprotocol/sdk`) die Livetests
  gegen die Produktions-API wiederholen, bevor released wird.
