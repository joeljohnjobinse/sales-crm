create table teams (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references organisations,
  name text not null,
  manager_id uuid not null,
  unique (organisation_id, id),
  foreign key (organisation_id, manager_id) references organisation_members
);
alter table organisation_members add team_id uuid,
  add foreign key (organisation_id, team_id) references teams (organisation_id, id);

alter table teams enable row level security;
revoke all on teams from anon, authenticated;
grant select, insert, update on teams to authenticated;
grant update (team_id) on organisation_members to authenticated;
create policy team_read on teams for select using (app.role_in(organisation_id) is not null);
create policy team_add on teams for insert with check (app.role_in(organisation_id) = 'admin');
create policy team_edit on teams for update using (app.role_in(organisation_id) = 'admin');

-- Admins approve anything; managers approve their own group only
create function app.is_approver(org uuid, owner uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(app.role_in(org) = 'admin' or (app.role_in(org) = 'manager' and exists (
    select 1 from public.organisation_members m
    join public.teams t on t.id = m.team_id
    where m.organisation_id = org and m.user_id = owner and t.manager_id = auth.uid())), false)
$$;

-- Managers no longer see every unapproved record, only their group's
create or replace function app.can_access(org uuid, owner uuid) returns boolean
language sql stable set search_path = '' as $$
  select coalesce(app.is_approver(org, owner)
    or (app.role_in(org) is not null and owner = auth.uid()), false)
$$;

create function app.approval() returns trigger language plpgsql as $$
declare
  skip text[] := array['approval_status','reviewed_by','reviewed_at','review_note',
                      'updated_at','email_norm','phone_norm'];
  approver boolean := app.is_approver(new.organisation_id, new.owner_id);
begin
  if tg_op = 'INSERT' then
    new.approval_status := case when approver then 'approved' else 'pending' end;
    new.reviewed_by := case when approver then auth.uid() end;
    new.reviewed_at := case when approver then now() end;
  elsif approver then
    if new.approval_status <> old.approval_status then
      new.reviewed_by := auth.uid(); new.reviewed_at := now();
    end if;
  else
    if (new.approval_status, new.reviewed_by, new.reviewed_at, new.review_note)
       is distinct from (old.approval_status, old.reviewed_by, old.reviewed_at, old.review_note) then
      raise exception 'only your manager can approve';
    end if;
    if tg_table_name = 'opportunities' then
      skip := skip || array['stage','probability','next_action'];
    end if;
    if (to_jsonb(new) - skip) <> (to_jsonb(old) - skip) then
      new.approval_status := 'pending'; new.reviewed_by := null; new.reviewed_at := null;
    end if;
  end if;
  -- A contact or opportunity cannot be approved before its company
  if tg_table_name <> 'companies' and new.approval_status = 'approved' then
    if exists (select 1 from public.companies c
        where c.id = (to_jsonb(new)->>'company_id')::uuid and c.approval_status <> 'approved') then
      raise exception 'approve the company first';
    end if;
  end if;
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['companies','contacts','opportunities'] loop
    execute format($f$alter table %I
      add approval_status text not null default 'pending'
        check (approval_status in ('pending','approved','rejected')),
      add reviewed_by uuid, add reviewed_at timestamptz, add review_note text$f$, t);
    execute format('create trigger approval before insert or update on %I for each row execute function app.approval()', t);
    execute format($f$create policy approved_read on %I for select
      using (approval_status = 'approved' and app.role_in(organisation_id) is not null)$f$, t);
  end loop;
end $$;
