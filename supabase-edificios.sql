-- Ejecutar una vez en SQL Editor de TU proyecto Supabase.
-- No modifica tablas de BIE, Correctivos, Hidrantes ni Sistemas.
begin;
create table if not exists public.edificios_projects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 150),
  data1 text not null default '', data2 text not null default '',
  revision bigint not null default 0,
  updated_at timestamptz not null default now()
);
create table if not exists public.edificios_records (
  project_id uuid not null references public.edificios_projects(id) on delete cascade,
  record_id text not null,
  payload jsonb not null,
  primary key(project_id,record_id),
  check (jsonb_typeof(payload)='object' and payload->>'id'=record_id)
);
create index if not exists edificios_projects_user on public.edificios_projects(user_id);
alter table public.edificios_projects enable row level security;
alter table public.edificios_records enable row level security;
drop policy if exists edificios_projects_owner on public.edificios_projects;
create policy edificios_projects_owner on public.edificios_projects for all to authenticated
using (user_id=(select auth.uid())) with check(user_id=(select auth.uid()));
drop policy if exists edificios_records_owner on public.edificios_records;
create policy edificios_records_owner on public.edificios_records for all to authenticated
using (exists(select 1 from public.edificios_projects p where p.id=project_id and p.user_id=(select auth.uid())))
with check(exists(select 1 from public.edificios_projects p where p.id=project_id and p.user_id=(select auth.uid())));
grant select,insert,update,delete on public.edificios_projects,public.edificios_records to authenticated;
revoke all on public.edificios_projects,public.edificios_records from anon;

create or replace function public.edificios_commit_project(p_id uuid,p_revision bigint,p_name text,p_data1 text,p_data2 text,p_records jsonb)
returns bigint language plpgsql security invoker set search_path=public as $$
declare current_revision bigint; next_revision bigint;
begin
  if auth.uid() is null then raise exception 'Login required'; end if;
  select revision into current_revision from public.edificios_projects where id=p_id and user_id=auth.uid() for update;
  if not found then raise exception 'Project not found'; end if;
  if current_revision<>p_revision then raise exception 'EDIFICIOS_CONCURRENT'; end if;
  if p_records is null or jsonb_typeof(p_records)<>'array' then raise exception 'Records must be an array'; end if;
  if exists(select 1 from jsonb_array_elements(p_records) r where coalesce(r->>'id','')='') then raise exception 'Missing record id'; end if;
  if (select count(*) from jsonb_array_elements(p_records))<>(select count(distinct r->>'id') from jsonb_array_elements(p_records) r) then raise exception 'Duplicate record id'; end if;
  insert into public.edificios_records(project_id,record_id,payload)
    select p_id,r->>'id',r from jsonb_array_elements(p_records) r
    on conflict(project_id,record_id) do update set payload=excluded.payload;
  delete from public.edificios_records r where r.project_id=p_id and not exists(select 1 from jsonb_array_elements(p_records) x where x->>'id'=r.record_id);
  update public.edificios_projects set name=p_name,data1=coalesce(p_data1,''),data2=coalesce(p_data2,''),revision=revision+1,updated_at=now()
    where id=p_id and user_id=auth.uid() returning revision into next_revision;
  return next_revision;
end $$;
create or replace function public.edificios_delete_project(p_id uuid,p_revision bigint)
returns void language plpgsql security invoker set search_path=public as $$
declare current_revision bigint;
begin
  select revision into current_revision from public.edificios_projects where id=p_id and user_id=auth.uid() for update;
  if not found then raise exception 'Project not found'; end if;
  if current_revision<>p_revision then raise exception 'EDIFICIOS_CONCURRENT'; end if;
  delete from public.edificios_projects where id=p_id and user_id=auth.uid();
end $$;
revoke all on function public.edificios_commit_project(uuid,bigint,text,text,text,jsonb) from public,anon;
revoke all on function public.edificios_delete_project(uuid,bigint) from public,anon;
grant execute on function public.edificios_commit_project(uuid,bigint,text,text,text,jsonb) to authenticated;
grant execute on function public.edificios_delete_project(uuid,bigint) to authenticated;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('edificios-photos','edificios-photos',false,15728640,array['image/jpeg','image/png','image/webp'])
on conflict(id) do nothing;
drop policy if exists edificios_photo_read on storage.objects;
create policy edificios_photo_read on storage.objects for select to authenticated using (
  bucket_id='edificios-photos' and (storage.foldername(name))[1]=auth.uid()::text
  and exists(select 1 from public.edificios_projects p where p.id::text=(storage.foldername(name))[2] and p.user_id=auth.uid())
);
drop policy if exists edificios_photo_insert on storage.objects;
create policy edificios_photo_insert on storage.objects for insert to authenticated with check (
  bucket_id='edificios-photos' and (storage.foldername(name))[1]=auth.uid()::text
  and exists(select 1 from public.edificios_projects p where p.id::text=(storage.foldername(name))[2] and p.user_id=auth.uid())
);
drop policy if exists edificios_photo_update on storage.objects;
create policy edificios_photo_update on storage.objects for update to authenticated using (
  bucket_id='edificios-photos' and (storage.foldername(name))[1]=auth.uid()::text
) with check (
  bucket_id='edificios-photos' and (storage.foldername(name))[1]=auth.uid()::text
  and exists(select 1 from public.edificios_projects p where p.id::text=(storage.foldername(name))[2] and p.user_id=auth.uid())
);
drop policy if exists edificios_photo_delete on storage.objects;
create policy edificios_photo_delete on storage.objects for delete to authenticated using (
  bucket_id='edificios-photos' and (storage.foldername(name))[1]=auth.uid()::text
);
commit;
