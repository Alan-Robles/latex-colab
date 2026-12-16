#!/usr/bin/env node
// Después de `vite build`: Cloudflare sirve archivos estáticos de hasta 25 MiB, y el motor
// LaTeX tiene archivos de hasta ~340 MB. Este script los parte en trozos de 20 MiB
// (archivo.part0, .part1, …) y escribe dist/core/busytex/chunks.json; el Worker
// (server/index.ts) los vuelve a unir al servirlos. También quita lo que la app no usa.

import { closeSync, openSync, readSync, readdirSync, statSync, unlinkSync, writeFileSync, writeSync } from 'node:fs';
import { join } from 'node:path';

const DIR = new URL('../dist/core/busytex/', import.meta.url).pathname;
const LIMIT = 24 * 1024 * 1024;
const PART = 20 * 1024 * 1024;
const UNUSED = /^texlive-basic\./; // la app precarga "recommended" y usa "extra" bajo demanda

const manifest = {};
let removed = 0;
for (const name of readdirSync(DIR)) {
  const path = join(DIR, name);
  if (UNUSED.test(name)) {
    removed += statSync(path).size;
    unlinkSync(path);
    continue;
  }
  const size = statSync(path).size;
  if (size <= LIMIT || name.includes('.part')) continue;

  const fd = openSync(path, 'r');
  const buf = Buffer.alloc(PART);
  let parts = 0;
  for (let offset = 0; offset < size; offset += PART, parts++) {
    const n = readSync(fd, buf, 0, PART, offset);
    const out = openSync(`${path}.part${parts}`, 'w');
    writeSync(out, buf, 0, n);
    closeSync(out);
  }
  closeSync(fd);
  unlinkSync(path);
  manifest[name] = { size, parts, partSize: PART };
  console.log(`  ${name}: ${(size / 1048576).toFixed(0)} MB → ${parts} trozos`);
}

writeFileSync(join(DIR, 'chunks.json'), JSON.stringify(manifest, null, 2));
console.log(`✓ chunks.json (${Object.keys(manifest).length} archivos partidos; ${(removed / 1048576).toFixed(0)} MB sin usar eliminados)`);
