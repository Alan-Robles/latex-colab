# LaTeX Colab

Editor de LaTeX para trabajar en equipo, gratuito y sin servidor de compilación:
el PDF se genera **dentro del navegador** con TeX Live 2026 compilado a WebAssembly
([texlyre-busytex](https://github.com/TeXlyre/texlyre-busytex)).

## Fase 2: edición simultánea ✔

- **Edición simultánea** como en Google Docs, sin límite de personas: el texto vive en un
  documento [Yjs](https://yjs.dev) (CRDT), así que dos personas pueden escribir en la misma
  línea sin conflictos. Deshacer (`Ctrl/⌘ + Z`) solo deshace *tus* cambios.
- **Presencia**: avatares de quién está conectado, en qué archivo está cada quien (en el árbol)
  y sus cursores con nombre dentro del editor.
- **Sin conexión**: cada navegador guarda una copia local (IndexedDB); los cambios hechos
  sin internet se envían al reconectar.
- Proyectos con varios `.tex`, un `.bib` compartido y carpetas; renombrar/mover/borrar se
  sincroniza al instante. Las imágenes se guardan en el servidor (por hash, máx. 20 MB c/u).
- Compilación en el navegador de cada quien (pdfLaTeX, XeLaTeX, LuaLaTeX, BibTeX, biber).
- Los proyectos locales de la fase 1 se convierten con "Hacer colaborativo".

## Fase 3: cuentas y permisos ✔

- **Inicio de sesión** con Google o con un enlace al correo (Supabase Auth).
- **Roles por proyecto**: dueño (todo, incluido borrar e invitar), editor (editar y renombrar),
  lector (ver y compilar, sin editar).
- **Invitaciones por enlace** (editor o lector), caducan a los 7 días y se pueden revocar.
  El dueño cambia roles o quita miembros desde "Compartir"; cualquiera puede salirse.
- **El servidor de Cloudflare verifica el rol** en cada conexión: sin sesión o sin ser miembro
  no se conecta, y lo que escriba un lector se descarta (no se reenvía ni se guarda).
- Borrar un proyecto (solo el dueño) elimina su contenido del servidor y su registro.
- Al cerrar sesión se borran de ese navegador las copias locales de los proyectos.

Limitaciones conocidas: si cambias el rol de alguien, lo verá al recargar; si quitas a alguien
que está conectado, pierde el acceso al reconectar (o en ≤ 60 s en conexiones nuevas).

### Configurar Supabase (gratis, una sola vez)

1. Crea un proyecto en [supabase.com](https://supabase.com) (plan Free).
2. **SQL Editor** → pega [`supabase/schema.sql`](supabase/schema.sql) → **Run**.
3. **Authentication → URL Configuration**: *Site URL* `http://localhost:5173` y en
   *Redirect URLs* agrega `http://localhost:5173/**` (y luego la URL donde publiques la app).
4. **Google** (opcional): en [Google Cloud Console](https://console.cloud.google.com/) crea un
   *OAuth client ID* tipo *Web application* con el *Authorized redirect URI*
   `https://TU-PROYECTO.supabase.co/auth/v1/callback`; luego en Supabase
   **Authentication → Sign In / Providers → Google** pega el Client ID y el Secret.
   El enlace por correo funciona sin configurar nada (el correo integrado de Supabase envía
   pocos correos por hora; para un equipo pequeño basta).
5. **Project Settings → API**: copia la *Project URL* y la clave pública (*anon* / *publishable*):
   - `.env.local` (app, ver `.env.example`): `VITE_SUPABASE_URL` y `VITE_SUPABASE_ANON_KEY`
   - `.dev.vars` (servidor, ver `.dev.vars.example`): `SUPABASE_URL` y `SUPABASE_ANON_KEY`
   - quita `VITE_AUTH_DISABLED` / `AUTH_DISABLED` de ambos.
6. Reinicia `npm run dev:server` y `npm run dev`.

Sin Supabase, para desarrollar: `VITE_AUTH_DISABLED=true` en `.env.local` y
`AUTH_DISABLED=true` en `.dev.vars` (cualquiera entra como dueño; nunca en producción).

### Pruebas

```bash
node supabase/test-policies.mjs supabase/schema.sql   # políticas RLS en PGlite (npm i -D @electric-sql/pglite)
node scripts/mock-supabase.mjs &                      # Supabase simulado en :54321
npm run test:auth                                     # autorización del servidor (con .dev.vars apuntando al simulador)
```

## Insertar (constructores visuales)

El botón **Insertar** (junto a Compilar) arma figuras con botones, las guarda en el proyecto
(`ecuacion1`, `tabla1`, `grafica1`…) y las pega donde está el cursor. Los paquetes que necesitan
se agregan solos al encabezado del documento que se compila.

| Tipo | Cómo se arma | LaTeX | Vista previa |
|---|---|---|---|
| Ecuación | Paleta estilo Wolfram (básico, cálculo, griego, relaciones, conjuntos, funciones, estadística, matrices) | amsmath | KaTeX, instantánea |
| Tabla | Cuadrícula, pegar desde Excel, celdas unidas, colores | booktabs / xcolor | instantánea |
| Gráfica | Funciones `y = …` o datos (líneas, puntos, barras) | pgfplots | SVG instantánea |
| Algoritmo | Pseudocódigo en español con sangrías | algorithm + algpseudocode | motor LaTeX |
| Árbol | Una línea por nodo, sangría = hijo | forest | motor LaTeX |
| Diagrama | Pasos de un diagrama de flujo, «No» a cualquier paso | TikZ | motor LaTeX |
| Circuito | Fuente + componentes en serie o paralelo | circuitikz | motor LaTeX |
| Molécula | Plantillas y botones de enlaces/anillos | chemfig | motor LaTeX |

Lo insertado queda entre `% [latexcolab:nombre]` y `% [/latexcolab:nombre]`: si después editas
el elemento, sus copias en el documento se actualizan solas. Lo que escribas a mano dentro de
esos marcadores se reemplaza al actualizar.

**Localizador:** doble clic en el PDF lleva a la línea del código; doble clic en el código lleva
al lugar del PDF (SyncTeX).

### Arquitectura

```
Navegador (React + CodeMirror + Yjs)            Cloudflare (plan gratuito)
 ├─ y-indexeddb: copia local                     Worker  server/index.ts
 ├─ YProvider ── WebSocket /parties/project/<id> ──▶ Durable Object ProjectServer (1 por proyecto)
 ├─ PUT/GET /parties/project/<id>?blob=<sha256> ──▶   ├─ SQLite: documento Yjs (en trozos de 1 MB)
 └─ motor LaTeX WASM (compila localmente)              └─ SQLite: imágenes/binarios
```

## Uso (desarrollo)

```bash
npm install
npm run setup:latex   # motor LaTeX (~700 MB, una sola vez) en public/core/busytex
npm run dev:server    # terminal 1: servidor de sincronización local (http://localhost:8787)
npm run dev           # terminal 2: app en http://localhost:5173
```

Para probar con "varias personas" en una sola computadora usa orígenes distintos (cada uno
tiene su propio nombre guardado): `http://localhost:5173`, `http://ana.localhost:5173`,
`http://beto.localhost:5173`…

La primera vez, el navegador descarga el paquete `recommended` (~200 MB) y lo guarda en caché.
Si un documento usa algo que solo está en `extra` (p. ej. `biblatex`, `csquotes`), el motor
descarga `extra` (~340 MB) automáticamente la primera vez.

## Publicar (Cloudflare, plan gratuito)

Un solo Worker sirve la app, el motor LaTeX y la sincronización:

```bash
npx wrangler login   # una vez: abre el navegador para autorizar tu cuenta de Cloudflare
npm run deploy       # build → partir archivos del motor → wrangler deploy
```

- Las claves de Supabase se toman de `.env.local` y se pasan al Worker al publicar
  (no se guardan en el repositorio). `npm run deploy` se niega si está activo el modo sin cuentas.
- Cloudflare limita los archivos estáticos a 25 MiB: `scripts/split-assets.mjs` parte el motor
  (hasta 340 MB) en trozos de 20 MiB y el Worker los vuelve a unir al servirlos.
- Tras publicar, agrega la URL (`https://latex-colab.TU-SUBDOMINIO.workers.dev/**`) en
  Supabase → Authentication → URL Configuration → Redirect URLs, y ponla como *Site URL*.

## Paquetes de LaTeX que faltan

Algunos paquetes no vienen en ningún bundle del motor. Se agregan con:

```bash
npm run add-tex-packages -- babel-spanish biblatex-apa apacite
```

El script descarga cada paquete del **snapshot de TeX Live del 1 de marzo de 2026**
(misma versión que el motor; versiones más nuevas pueden ser incompatibles) a
`public/core/texmf-extra/`, y la app los inyecta en cada compilación.

Ya incluidos: `babel-spanish`, `biblatex-apa`, `apacite`, `algorithmicx`, `algorithms`, `simplekv` (para chemfig).

### Nota sobre APA + español

`biblatex-apa` y `\usepackage[spanish]{babel}` chocan (error
`Generic hooks cannot be added to '\@makecaption'`). Solución:

```latex
\usepackage[spanish,es-noshorthands]{babel}
\usepackage{csquotes}
\usepackage[style=apa,backend=biber]{biblatex}
```

## Estructura

```
src/
  lib/compiler.ts     motor LaTeX (worker WASM), detección de bibtex/biber, paquetes extra
  lib/logParser.ts    errores/avisos del log + sugerencias
  lib/projects.ts     proyecto de ejemplo, importar/exportar .zip
  lib/collab.ts       documento Yjs del proyecto, conexión, presencia, binarios
  lib/supabase.ts     cliente de Supabase · lib/auth.tsx sesión · lib/api.ts proyectos/miembros
  lib/sessions.ts     una conexión por proyecto abierto
  lib/storage.ts      proyectos locales de la fase 1 (solo para migrarlos)
  components/         Workspace, FileTree, Editor (CodeMirror 6), PdfViewer (pdf.js), …
server/index.ts       Worker + Durable Object (Yjs + binarios en SQLite)
server/auth.ts        verifica el rol del usuario con Supabase
supabase/schema.sql   tablas, políticas RLS y funciones
wrangler.jsonc        configuración de Cloudflare
scripts/add-tex-packages.mjs
```

## Licencias

El motor (texlyre-busytex) es AGPL-3.0: si se publica la app, su código debe estar disponible
(p. ej. un repositorio público). Los paquetes de TeX Live conservan sus licencias (LPPL, etc.).
