// Prueba supabase/schema.sql en PGlite imitando auth.users, auth.uid() y los roles de Supabase.
// Uso: npm i -D @electric-sql/pglite && node supabase/test-policies.mjs supabase/schema.sql
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';

const schema = readFileSync(process.argv[2], 'utf8');
const db = new PGlite();

await db.exec(`
  create schema auth;
  create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb default '{}');
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  create role anon nologin; create role authenticated nologin;
  grant usage on schema public to anon, authenticated;
  grant usage on schema auth to anon, authenticated;
  grant execute on function auth.uid() to anon, authenticated;
`);
await db.exec(schema);
// Sin permisos por defecto (como los proyectos nuevos de Supabase): solo los del esquema.

const U = {
  A: '00000000-0000-0000-0000-00000000000a',
  B: '00000000-0000-0000-0000-00000000000b',
  C: '00000000-0000-0000-0000-00000000000c',
  D: '00000000-0000-0000-0000-00000000000d',
};
const P = '11111111-1111-1111-1111-111111111111';
await db.exec(`
  insert into auth.users (id, email, raw_user_meta_data) values
    ('${U.A}', 'ana@tec.mx', '{"full_name":"Ana López"}'),
    ('${U.B}', 'beto@tec.mx', '{}'),
    ('${U.C}', 'caro@tec.mx', '{"name":"Caro"}'),
    ('${U.D}', 'dani@tec.mx', '{}');
`);

let fails = 0;
const check = (name, cond, extra = '') => {
  console.log(`${cond ? '✓' : '✗'} ${name}${extra ? ` — ${extra}` : ''}`);
  if (!cond) fails++;
};

async function as(user, sql, params) {
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${user ?? ''}', false); set role ${user ? 'authenticated' : 'anon'};`);
  try {
    return { rows: (await db.query(sql, params)).rows, error: null };
  } catch (e) {
    return { rows: [], error: e.message };
  } finally {
    await db.exec('reset role;');
  }
}
const affected = async (user, sql, params) => {
  const r = await as(user, `with x as (${sql} returning 1) select count(*)::int n from x`, params);
  return r.error ? `error: ${r.error}` : r.rows[0].n;
};

// Perfiles automáticos
const profs = (await db.query('select id, name from public.profiles order by name')).rows;
check('perfiles creados por el trigger', profs.length === 4, profs.map((p) => p.name).join(', '));

// Crear proyecto
let r = await as(U.A, 'select public.create_project($1, $2)', [P, 'Reto MA2004B']);
check('A crea un proyecto', !r.error, r.error ?? '');
r = await as(U.A, 'select public.project_role_of($1) role', [P]);
check('A es dueño', r.rows[0]?.role === 'owner');
r = await as(null, 'select public.create_project($1, $2)', ['22222222-2222-2222-2222-222222222222', 'x']);
check('anónimo no puede crear proyectos', !!r.error);
r = await as(U.B, 'insert into public.projects (id, name, created_by) values ($1, $2, $3)', ['33333333-3333-3333-3333-333333333333', 'x', U.B]);
check('no se puede crear proyecto sin la función', !!r.error);

// Visibilidad
r = await as(U.B, 'select * from public.projects');
check('B (no miembro) no ve el proyecto', r.rows.length === 0);
r = await as(U.B, 'select public.project_role_of($1) role', [P]);
check('B no tiene rol', r.rows[0]?.role === null);

// Invitaciones
r = await as(U.B, `insert into public.project_invites (project_id, role, created_by) values ($1, 'editor', $2) returning token`, [P, U.B]);
check('B no puede crear invitaciones', !!r.error);
r = await as(U.A, `insert into public.project_invites (project_id, role, created_by) values ($1, 'editor', $2) returning token`, [P, U.A]);
const tEditor = r.rows[0]?.token;
check('A crea invitación de editor', !!tEditor, r.error ?? '');
r = await as(U.A, `insert into public.project_invites (project_id, role, created_by) values ($1, 'owner', $2) returning token`, [P, U.A]);
check('no hay invitaciones de dueño', !!r.error);
r = await as(U.A, `insert into public.project_invites (project_id, role, created_by) values ($1, 'viewer', $2) returning token`, [P, U.A]);
const tViewer = r.rows[0]?.token;

r = await as(U.B, 'select * from public.invite_info($1)', [tEditor]);
check('B ve los datos de la invitación', r.rows[0]?.project_name === 'Reto MA2004B' && r.rows[0]?.valid === true);
r = await as(U.B, 'select * from public.project_invites');
check('B no puede listar invitaciones', r.rows.length === 0);
r = await as(U.B, 'select public.accept_invite($1) pid', [tEditor]);
check('B acepta y queda como editor', r.rows[0]?.pid === P, r.error ?? '');
r = await as(U.B, 'select public.project_role_of($1) role', [P]);
check('rol de B = editor', r.rows[0]?.role === 'editor');
r = await as(U.C, 'select public.accept_invite($1) pid', [tViewer]);
r = await as(U.C, 'select public.project_role_of($1) role', [P]);
check('rol de C = lector', r.rows[0]?.role === 'viewer');
r = await as(U.A, 'select public.accept_invite($1) pid', [tViewer]);
r = await as(U.A, 'select public.project_role_of($1) role', [P]);
check('el dueño sigue siendo dueño si acepta una invitación', r.rows[0]?.role === 'owner');

// Revocar
check('A revoca la invitación de lector', (await affected(U.A, 'update public.project_invites set revoked = true where token = $1', [tViewer])) === 1);
r = await as(U.D, 'select public.accept_invite($1) pid', [tViewer]);
check('invitación revocada ya no sirve', !!r.error);

// Renombrar
check('B (editor) renombra el proyecto', (await affected(U.B, `update public.projects set name = 'Reto final' where id = $1`, [P])) === 1);
check('C (lector) no puede renombrar', (await affected(U.C, `update public.projects set name = 'x' where id = $1`, [P])) === 0);

// Miembros
r = await as(U.C, 'select user_id, role, profiles(name) from public.project_members');
r = await as(U.C, 'select m.role, p.name from public.project_members m join public.profiles p on p.id = m.user_id order by p.name');
check('C ve a los miembros con sus nombres', r.rows.length === 3, r.rows.map((x) => `${x.name}:${x.role}`).join(', ') + (r.error ?? ''));
r = await as(U.D, 'select * from public.profiles');
check('D (ajeno) solo ve su propio perfil', r.rows.length === 1);
check('B (editor) no puede quitar a C', (await affected(U.B, 'delete from public.project_members where user_id = $1', [U.C])) === 0);
check('A cambia a C a editor', (await affected(U.A, `update public.project_members set role = 'editor' where user_id = $1 and project_id = $2`, [U.C, P])) === 1);
r = await as(U.A, `update public.project_members set role = 'owner' where user_id = $1`, [U.B]);
check('no se puede nombrar otro dueño', !!r.error || (await affected(U.A, `update public.project_members set role = 'owner' where user_id = '${U.B}'`)) !== 1);
check('B no puede subirse a dueño', (await affected(U.B, `update public.project_members set role = 'owner' where user_id = $1`, [U.B])) === 0);
check('A no puede quitarse a sí mismo (dueño)', (await affected(U.A, 'delete from public.project_members where user_id = $1', [U.A])) === 0);
check('B puede salirse', (await affected(U.B, 'delete from public.project_members where user_id = $1', [U.B])) === 1);
r = await as(U.B, 'select * from public.projects');
check('B ya no ve el proyecto', r.rows.length === 0);

// Borrar
check('C (editor) no puede borrar el proyecto', (await affected(U.C, 'delete from public.projects where id = $1', [P])) === 0);
check('A (dueño) borra el proyecto', (await affected(U.A, 'delete from public.projects where id = $1', [P])) === 1);
const left = (await db.query('select count(*)::int n from public.project_members')).rows[0].n;
check('se borran miembros en cascada', left === 0);

console.log(fails ? `\n${fails} prueba(s) fallaron` : '\nTodas las pruebas pasaron');
process.exit(fails ? 1 : 0);
