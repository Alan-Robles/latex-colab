#!/usr/bin/env node
// Añade paquetes de TeX Live que no vienen en el bundle "recommended" del motor.
// Descarga el archivo oficial de cada paquete (tlnet, snapshot fechado), extrae sus archivos de
// ejecución (tex/, bibtex/) a public/core/texmf-extra/ y actualiza manifest.json.
// La app inyecta esos archivos en cada compilación.
//
// Uso: node scripts/add-tex-packages.mjs babel-spanish csquotes biblatex-apa

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, statSync, copyFileSync, writeFileSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, relative } from 'node:path';

// Se usa un snapshot de TeX Live de la MISMA fecha que el motor (texlive2026-20260301):
// paquetes más nuevos pueden ser incompatibles con su núcleo de LaTeX.
const SNAPSHOT = process.env.TL_SNAPSHOT ?? '2026/03/01';
const MIRROR = `https://texlive.info/tlnet-archive/${SNAPSHOT}/tlnet/archive`;
const OUT = new URL('../public/core/texmf-extra/', import.meta.url).pathname;
const MANIFEST = join(OUT, 'manifest.json');

const packages = process.argv.slice(2);
if (packages.length === 0) {
  console.error('Uso: node scripts/add-tex-packages.mjs <paquete> [...]');
  process.exit(1);
}

mkdirSync(OUT, { recursive: true });
const manifest = existsSync(MANIFEST) ? JSON.parse(readFileSync(MANIFEST, 'utf8')) : { packages: {}, files: [] };

const walk = (dir) =>
  readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });

for (const pkg of packages) {
  const tmp = mkdtempSync(join(tmpdir(), `tl-${pkg}-`));
  const archive = join(tmp, `${pkg}.tar.xz`);
  console.log(`↓ ${pkg}`);
  execFileSync('curl', ['-fsSL', '-o', archive, `${MIRROR}/${pkg}.tar.xz`]);
  execFileSync('tar', ['-xJf', archive, '-C', tmp]);
  const files = ['tex', 'bibtex']
    .map((d) => join(tmp, d))
    .filter(existsSync)
    .flatMap(walk);
  const names = [];
  const owners = Object.fromEntries(
    Object.entries(manifest.packages).flatMap(([p, names]) => (p === pkg ? [] : names.map((n) => [n, p]))),
  );
  for (const f of files) {
    const name = basename(f);
    if (owners[name]) console.warn(`   ⚠ ${name} ya venía de ${owners[name]}; se sobrescribe`);
    copyFileSync(f, join(OUT, name));
    names.push(name);
    console.log(`   ${relative(tmp, f)}`);
  }
  manifest.packages[pkg] = names;
  rmSync(tmp, { recursive: true, force: true });
}

manifest.files = [...new Set(Object.values(manifest.packages).flat())].sort();
writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2) + '\n');
console.log(`✓ ${manifest.files.length} archivos en public/core/texmf-extra/`);
