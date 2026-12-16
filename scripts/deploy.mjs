#!/usr/bin/env node
// Publica LaTeX Colab en Cloudflare: build → partir archivos del motor → wrangler deploy.
// Las claves de Supabase se toman de .env.local (no se guardan en el repositorio).
// Uso: npm run deploy            (o `npm run deploy -- --dry-run` para solo preparar)

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

const root = new URL('..', import.meta.url).pathname;
const run = (cmd, args) => execFileSync(cmd, args, { cwd: root, stdio: 'inherit' });

const envFile = `${root}.env.local`;
if (!existsSync(envFile)) throw new Error('Falta .env.local con VITE_SUPABASE_URL y VITE_SUPABASE_ANON_KEY');
const env = Object.fromEntries(
  readFileSync(envFile, 'utf8')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#') && l.includes('='))
    .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
);
if (env.VITE_AUTH_DISABLED === 'true') throw new Error('Quita VITE_AUTH_DISABLED de .env.local antes de publicar');
if (!env.VITE_SUPABASE_URL || !env.VITE_SUPABASE_ANON_KEY) throw new Error('Faltan VITE_SUPABASE_URL o VITE_SUPABASE_ANON_KEY en .env.local');
if (!existsSync(`${root}public/core/busytex/busytex.wasm`)) throw new Error('Falta el motor LaTeX: npm run setup:latex');

console.log('1/3 Construyendo la app…');
run('npm', ['run', 'build']);
console.log('2/3 Partiendo archivos grandes del motor…');
run('node', ['scripts/split-assets.mjs']);
console.log('3/3 Publicando en Cloudflare…');
const args = [
  'wrangler',
  'deploy',
  '--var',
  `SUPABASE_URL:${env.VITE_SUPABASE_URL}`,
  '--var',
  `SUPABASE_ANON_KEY:${env.VITE_SUPABASE_ANON_KEY}`,
];
if (process.argv.includes('--dry-run')) args.push('--dry-run', '--outdir', 'node_modules/.tmp/wrangler-dry-run');
run('npx', args);
