import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

const db = new PGlite()
const a = '00000000-0000-4000-8000-000000000001'
const b = '00000000-0000-4000-8000-000000000002'
const c = '00000000-0000-4000-8000-000000000003'
const scalar = async (q, args) => Object.values((await db.query(q, args)).rows[0])[0]
const migration = name => readFile('supabase/migrations/' + name + '.sql', 'utf8')

before(async () => {
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema auth;
    create schema storage;
    create function auth.uid() returns uuid language sql as
      'select current_setting(''app.uid'', true)::uuid';
    create function auth.role() returns text language sql as 'select current_user::text';
    create table auth.users(id uuid primary key);
    insert into auth.users values ('${a}'), ('${b}'), ('${c}');
    create table public.profiles(id uuid primary key, partner_id uuid);
    insert into public.profiles values ('${a}', '${b}'), ('${b}', '${a}'), ('${c}', null);
    create table public.plans(id uuid primary key,user_id uuid, completed boolean, completed_at timestamptz);
    create table public.messages (id uuid primary key default gen_random_uuid(), read_at timestamptz,
      reactions jsonb, is_pinned boolean default false, user_id uuid, text text, is_encrypted boolean, ciphertext text,
      check (text is null or ciphertext is null));
    create table public.time_capsules (id uuid primary key, user_id uuid, partner_id uuid, message text,
      is_sent boolean default false, sent_at timestamptz);
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(name text, owner_id text, bucket_id text);
    create function storage.foldername(text) returns text[] language sql as
      'select (string_to_array($1, ''/''))[1:-1 + array_length(string_to_array($1,''/''),1)]';
    alter table storage.objects enable row level security;
    grant usage on schema storage, auth to authenticated;
    grant select,insert,delete on storage.objects to authenticated;
    grant select on public.profiles to authenticated;
  `)
  await db.exec(await migration('20260411_subscriptions'))
  for (const name of ['202612150001_pair_media','202612150002_premium','202612150003_capsules','202612160001_pair_actions']) {
    const sql = await migration(name)
    await db.exec(sql)
    await db.exec(sql)
  }
})
after(async () => db.close())

test('New photos are private, readable by the pair and deletable only by the owner', async () => {
  assert.equal(await scalar("select public from storage.buckets where id='pair-media'"), false)
  try {
    await db.exec(`set role authenticated; set app.uid = '${a}';
      insert into storage.objects values ('${a}/${b}/photo','${a}','pair-media');`)
    assert.equal(await scalar('select count(*) from storage.objects'), 1)
    await db.exec(`set app.uid = '${b}'; delete from storage.objects`)
    assert.equal(await scalar('select count(*) from storage.objects'), 1)
    await db.exec(`set app.uid = '${c}'`)
    assert.equal(await scalar('select count(*) from storage.objects'), 0)
    await db.exec(`set app.uid = '${a}'; delete from storage.objects`)
    assert.equal(await scalar('select count(*) from storage.objects'), 0)
  } finally { await db.exec('reset role') }
})

test('Verified payments extend once. Canceled attempts preserve paid time.', async () => {
  const pay = (id, status, amount = 299) => scalar(
    "select public.record_love_payment($1,$2,'premium',$3,$4)", [id,a,amount,'payment.' + status])
  const expiry = () => scalar('select expires_at::text from public.subscriptions')
  try {
    await db.exec('set role service_role')
    assert.equal(await pay('one','succeeded'), true)
    const paidUntil = await expiry()
    assert.equal(await pay('one','succeeded'), false)
    await pay('two','canceled')
    assert.equal(await expiry(), paidUntil)
    await assert.rejects(pay('bad','succeeded',1), /Invalid payment/)
    await pay('three','succeeded')
    assert.equal(await scalar("select expires_at = $1::timestamptz + interval '1 month' from public.subscriptions",[paidUntil]), true)
    assert.equal(await scalar('select count(*) from public.payment_events'), 3)
    await db.exec('set role authenticated')
    await assert.rejects(pay('four','succeeded'), /permission denied/)
  } finally { await db.exec('reset role') }
})

test('The two capsule schedulers deliver only once and skip former partners', async () => {
  await db.exec(`insert into time_capsules(id,user_id,partner_id,message) values
    ('${a}','${a}','${b}','love:v1:sealed'), ('${b}','${a}','${c}','old letter')`)
  const deliver = id => scalar('select public.deliver_love_capsule($1)',[id])
  assert.equal(await deliver(a), true)
  assert.equal(await deliver(a), false)
  assert.equal(await deliver(b), false)
  assert.deepEqual((await db.query('select text,ciphertext,is_encrypted from messages')).rows,
    [{ text:null, ciphertext:'sealed', is_encrypted:true }])
})

test('Partners share completion and pinning, with independent reactions and incoming receipts', async () => {
  const as = id => db.exec("set app.uid = '" + id + "'")
  const done = enabled => scalar('select (public.love_plan_done($1,$2)).completed_at',[a,enabled])
  const action = (name, enabled=true) => scalar('select public.love_chat_action($1,$2,$3)',[a,name,enabled])
  const read = () => scalar('select public.love_chat_read($1)',[[a]])
  try {
    await db.exec(`insert into messages(id,user_id) values ('${a}','${a}');
      insert into plans(id,user_id) values ('${a}','${a}'); set role anon;`)
    await assert.rejects(done(true), /permission denied/)
    await db.exec('set role authenticated')
    await as(c)
    await assert.rejects(done(true), /Plan unavailable/)
    await assert.rejects(action('pin'), /Message unavailable/)
    assert.equal(await read(), 0)
    await as(a)
    assert.equal(await read(), 0)
    await action('❤️')
    await as(b)
    const stamp = await done(true)
    assert.ok(stamp)
    assert.deepEqual(await done(true),stamp)
    assert.equal(await done(false),null)
    assert.equal((await action('pin')).is_pinned, true)
    assert.deepEqual((await action('❤️')).reactions, {'❤️':[a,b]})
    assert.deepEqual((await action('❤️',false)).reactions, {'❤️':[a]})
    assert.equal(await read(),1)
    assert.equal(await read(),0)
    await assert.rejects(action('text'), /Unknown action/)
    await db.exec(`reset role; update profiles set partner_id=null where id='${a}'; set role authenticated`)
    await assert.rejects(action('pin'), /Message unavailable/)
    await assert.rejects(done(true), /Plan unavailable/)
  } finally {
    await db.exec(`reset role; update profiles set partner_id='${b}' where id='${a}';
      delete from messages where id='${a}'; delete from plans where id='${a}'`)
  }
})


test('Legacy photos remain owner-bound, with only referenced files shared to the original pair', async()=>{
  const sql=await migration('20261217093227_limit_legacy_media')
  const visible=async id=>{
    await db.exec("set role authenticated; set app.uid = '"+id+"'")
    const rows=(await db.query("select name from storage.objects where bucket_id='photos' or name like '%/solo/avatar-%' order by name")).rows
    await db.exec("reset role")
    return rows.map(r=>r.name)
  }
  await db.exec(`begin;
    alter table profiles add column avatar_url text;
    alter table messages add column photo_url text, add column thumb_url text, add column audio_url text, add column video_url text;
    create table moments(user_id uuid,photo_url text,thumb_url text);
    create table calendar_events(user_id uuid,photo_url text,thumb_url text);
    grant select on moments,calendar_events,messages to authenticated;
    insert into storage.objects values ('old.jpg','${a}','photos'),('unused.jpg','${a}','photos'),
      ('${a}/solo/avatar-one','${a}','pair-media'),('${a}/solo/avatar-two','${a}','pair-media');
    insert into moments values ('${a}','https://example.test/storage/v1/object/public/photos/old.jpg?v=2',null);
    update profiles set avatar_url='pair-media:${a}/solo/avatar-one' where id='${a}';
    create policy view_photos on storage.objects for select using(bucket_id='photos');
  `)
  try {
    await db.exec(sql)
    assert.equal((await visible(a)).length,4)
    assert.deepEqual(await visible(b),[a+'/solo/avatar-one','old.jpg'])
    assert.deepEqual(await visible(c),[])
    await db.exec('savepoint remove_moment; delete from moments')
    assert.deepEqual(await visible(b),[a+'/solo/avatar-one'])
    assert.equal((await visible(a)).length,4)
    await db.exec('rollback to remove_moment')
    await db.exec(`update profiles set partner_id='${c}' where id='${a}';
      update profiles set partner_id='${a}' where id='${c}';`)
    await db.exec(sql)
    assert.deepEqual(await visible(b),[])
    assert.deepEqual(await visible(c),[a+'/solo/avatar-one'])
  } finally {await db.exec('rollback')}
})

test('Reminder schedule preserves both jobs, refuses incomplete setup and stores no secret in job text', async()=>{
  const sql=await readFile('supabase/reminder-schedules.sql','utf8')
  await db.exec(`begin;
    create schema vault;
    create table vault.decrypted_secrets(name text,decrypted_secret text);
    insert into vault.decrypted_secrets values ('love_reminder_origin','https://fixture.supabase.co');
    create schema cron;
    create table cron.job(jobid bigint,jobname text,active boolean,command text);
    insert into cron.job values(1,'daily-reminders',true,'https://fixture.supabase.co/functions/v1/daily-reminders'),
      (2,'meeting-reminder',true,'https://fixture.supabase.co/functions/v1/meeting-reminder');
    create function cron.alter_job(id bigint, command text) returns void language sql as
      'update cron.job set command=$2 where jobid=$1';
    savepoint before_setup;`)
  try {
    await db.exec(await migration('20261217132321_reminder_verifier'))
    await db.exec('savepoint before_setup')
    await assert.rejects(db.exec(sql),/Check reminder Vault settings/)
    await db.exec("rollback to before_setup; insert into vault.decrypted_secrets values ('love_reminder_token', repeat('Z',48))")
    await db.exec(sql)
    await db.exec(sql)
    assert.equal(await scalar("select length(fingerprint) from public.love_job_auth"),64)
    for (const role of ['anon','authenticated']) {
      assert.equal(await scalar("select has_table_privilege($1,'public.love_job_auth','SELECT')",[role]),false)
    }
    assert.equal(await scalar("select has_table_privilege('service_role','public.love_job_auth','SELECT')"),true)
    const jobs=(await db.query('select * from cron.job')).rows
    assert.equal(jobs.length,2)
    for (const job of jobs) {
      assert.ok(job.command.includes('/functions/v1/'+job.jobname))
      assert.match(job.command,/love_reminder_token/)
      assert.doesNotMatch(job.command,/ZZZZZ/)
    }
  } finally {await db.exec('rollback')}
})

test('Pair helpers deny guests but preserve logged-in calls and invite generation',async()=>{
  await db.exec(`begin;
    create function public.get_partner_id() returns uuid language sql stable as
      'select partner_id from public.profiles where id=auth.uid()';
    create function public.get_couple_id() returns uuid language sql stable as 'select auth.uid()';
    create function public.generate_invite_code() returns trigger language plpgsql as $$
      begin new.code=lower(substring(replace(gen_random_uuid()::text,'-',''),1,8)); return new; end $$;
    create table test_invites(code text);
    create trigger make_invite before insert on test_invites
      for each row execute function public.generate_invite_code();
    grant execute on function public.get_partner_id(), public.get_couple_id() to anon;`)
  try {
    const sql=await migration('20261217133245_restrict_pair_helpers')
    await db.exec(sql)
    await db.exec(sql)
    for (const fn of ['get_partner_id','get_couple_id']) {
      const can=role=>scalar("select has_function_privilege($1,$2,'execute')",[role,'public.'+fn+'()'])
      assert.equal(await can('anon'),false)
      assert.equal(await can('authenticated'),true)
      assert.equal(await can('service_role'),true)
    }
    assert.match(await scalar('insert into test_invites default values returning code'),/^[0-9a-f]{8}$/)
    await db.exec("set role authenticated; set app.uid = '"+a+"'")
    assert.equal(await scalar('select public.get_partner_id()'),b)
  } finally {await db.exec('rollback')}
})
