import {PGlite} from '@electric-sql/pglite'
import {readFile} from 'node:fs/promises'
import assert from 'node:assert/strict'
const db = new PGlite()
const a='00000000-0000-4000-8000-000000000001', b=a.slice(0,-1)+'2', c=a.slice(0,-1)+'3'
await db.exec(`
create role anon; create role authenticated;
create schema auth;
create function auth.uid() returns uuid language sql as 'select current_setting(''app.uid'',true)::uuid';
grant usage on schema auth to authenticated,anon;
create table profiles(id uuid primary key,partner_id uuid,name text,avatar_url text,couple_start_date date,birthday date,last_seen timestamptz,invite_code text,onboarding_done boolean,public_key text,encryption_version int,mood text,mood_at timestamptz);
create table couples(id uuid default gen_random_uuid(),user_a uuid,user_b uuid,couple_start_date date,status text default 'active',unique(user_a,user_b));
create table messages(user_id uuid);
create table shopping_items(user_id uuid);
insert into profiles(id,partner_id) values ('${a}','${b}'),('${b}','${a}'),('${c}',null);
insert into shopping_items values ('${a}'),('${b}');
insert into messages select * from shopping_items;
alter table profiles enable row level security;
alter table messages enable row level security;
alter table shopping_items enable row level security;
create policy own on profiles using (id=auth.uid()) with check(id=auth.uid());
grant all on all tables in schema public to anon,authenticated;`)
const guard=await readFile('supabase/migrations/20261217203249_restrict_pair_access.sql','utf8')
await db.exec(guard)
await db.exec(guard)
await db.exec(`create policy pair_read on messages for select to authenticated using(user_id=auth.uid() or user_id=get_partner_id())`)
const scalar=async q=>(await db.query(q)).rows[0].v
for(const [role,id,n] of [['anon',null,0],['authenticated',c,0],['authenticated',a,2],['authenticated',b,2]]){
 await db.exec('reset role; set role '+role)
 if(id)await db.exec("set app.uid='"+id+"'")
 for(const t of ['messages','shopping_items']){
  assert.equal(await scalar('select count(*) v from '+t),n)
  assert.equal(await scalar("select has_table_privilege(current_user,'"+t+"','truncate') v"),false)
 }
 assert.equal(await scalar("select has_column_privilege(current_user,'profiles','partner_id','update') v"),false)
 assert.equal(await scalar("select has_table_privilege(current_user,'couples','insert') v"),false)
 if(id)await db.exec(`insert into profiles(id,name) values ('${id}','Test') on conflict(id) do update set id=excluded.id,name=excluded.name`)
}
await db.exec(`reset role;update profiles set partner_id=null where id='${a}';set role authenticated`)
assert.equal(await scalar('select count(*) v from messages'),1)
await db.exec(`reset role;update profiles set partner_id=null,invite_code='invite' where id='${b}';set role authenticated;set app.uid='${a}'`)
assert.equal(await scalar("select count(*) v from find_profile_by_invite_code('invite')"),1)
assert.equal(await scalar("select connect_partner_by_invite('invite')->>'partner_id' v"),b)
await db.exec(`set app.uid='${c}'`)
assert.ok(await scalar("select connect_partner_by_invite('invite')->>'error' v"))
assert.equal(await scalar("select count(*) v from find_profile_by_invite_code('invite')"),0)
assert.equal(await scalar("select count(*) v from messages"),0)
console.log('PASS guest, unrelated, both partners, unlink, role grants, onboarding upsert')
await db.close()
