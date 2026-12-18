-- Core CRM schema + tenant isolation
create schema if not exists app;

create type public.member_role as enum ('admin','manager','sales_rep');
create type public.opp_stage as enum ('new','contacted','qualified','requirement_identified','proposal','negotiation','won','lost');

create table organisations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  settings jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table profiles (
  id uuid primary key references auth.users on delete cascade,
  full_name text,
  email text,
  created_at timestamptz not null default now()
);

create table organisation_members (
  organisation_id uuid not null references organisations,
  user_id uuid not null references profiles,
  role member_role not null default 'sales_rep',
  active boolean not null default true,
  primary key (organisation_id, user_id)
);

create table companies (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references organisations,
  name text not null,
  website text, industry text, email text, phone text, country text,
  address jsonb, description text,
  custom_fields jsonb not null default '{}',
  owner_id uuid not null,
  created_by uuid not null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organisation_id, id),
  foreign key (organisation_id, owner_id) references organisation_members
);

create table contacts (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references organisations,
  company_id uuid,
  first_name text, last_name text, designation text, department text,
  email text, phone text, whatsapp text, notes text,
  email_norm text generated always as (nullif(lower(btrim(email)),'')) stored,
  phone_norm text generated always as (nullif(regexp_replace(phone,'\D','','g'),'')) stored,
  owner_id uuid not null,
  created_by uuid not null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organisation_id, id),
  check (coalesce(first_name,last_name,email,phone) is not null),
  foreign key (organisation_id, company_id) references companies (organisation_id, id),
  foreign key (organisation_id, owner_id) references organisation_members
);

create table opportunities (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references organisations,
  company_id uuid not null,
  primary_contact_id uuid,
  name text not null,
  stage opp_stage not null default 'new',
  estimated_value numeric(14,2) check (estimated_value >= 0),
  currency char(3) not null default 'AED',
  probability smallint check (probability between 0 and 100),
  expected_close_date date,
  next_action text, description text,
  custom_fields jsonb not null default '{}',
  owner_id uuid not null,
  created_by uuid not null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organisation_id, id),
  foreign key (organisation_id, company_id) references companies (organisation_id, id),
  foreign key (organisation_id, primary_contact_id) references contacts (organisation_id, id),
  foreign key (organisation_id, owner_id) references organisation_members
);

create table activities (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references organisations,
  company_id uuid, contact_id uuid, opportunity_id uuid,
  user_id uuid not null default auth.uid(),
  type text not null check (type in ('call','email','meeting','note','follow_up','other')),
  description text, outcome text,
  occurred_at timestamptz not null default now(),
  check (num_nonnulls(company_id, contact_id, opportunity_id) > 0),
  foreign key (organisation_id, company_id) references companies (organisation_id, id),
  foreign key (organisation_id, contact_id) references contacts (organisation_id, id),
  foreign key (organisation_id, opportunity_id) references opportunities (organisation_id, id),
  foreign key (organisation_id, user_id) references organisation_members
);

create table tasks (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references organisations,
  company_id uuid, contact_id uuid, opportunity_id uuid,
  assigned_to uuid not null,
  created_by uuid not null default auth.uid(),
  title text not null,
  priority text not null default 'normal' check (priority in ('low','normal','high')),
  due_at timestamptz,
  completed_at timestamptz,
  updated_at timestamptz not null default now(),
  foreign key (organisation_id, company_id) references companies (organisation_id, id),
  foreign key (organisation_id, contact_id) references contacts (organisation_id, id),
  foreign key (organisation_id, opportunity_id) references opportunities (organisation_id, id),
  foreign key (organisation_id, assigned_to) references organisation_members
);

create table audit_logs (
  id bigint generated always as identity primary key,
  organisation_id uuid not null,
  actor_id uuid,
  entity_type text not null,
  entity_id uuid not null,
  action text not null,
  before_data jsonb, after_data jsonb,
  created_at timestamptz not null default now()
);

create index on companies (organisation_id, lower(name));
create index on contacts (organisation_id, email_norm);
create index on contacts (organisation_id, phone_norm);
create index on opportunities (organisation_id, owner_id, stage);
create index on tasks (organisation_id, assigned_to, due_at) where completed_at is null;

-- Helpers (security definer avoids recursive RLS)
create function app.role_in(org uuid) returns public.member_role
language sql stable security definer set search_path = '' as $$
  select role from public.organisation_members
  where organisation_id = org and user_id = auth.uid() and active
$$;

create function app.can_access(org uuid, owner uuid) returns boolean
language sql stable set search_path = '' as $$
  select coalesce(app.role_in(org) in ('admin','manager')
    or (app.role_in(org) is not null and owner = auth.uid()), false)
$$;

create function app.new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, email, full_name)
  values (new.id, new.email, new.raw_user_meta_data->>'full_name');
  return new;
end $$;
create trigger on_auth_user after insert on auth.users
  for each row execute function app.new_user();

create function public.create_organisation(org_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare org uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  insert into public.organisations (name) values (org_name) returning id into org;
  insert into public.organisation_members values (org, auth.uid(), 'admin', true);
  return org;
end $$;

-- Org-wide duplicate check: reveals only that a match exists and who owns it
create function public.find_duplicate_contacts(org uuid, p_email text, p_phone text)
returns table (contact_id uuid, owner_id uuid)
language sql stable security definer set search_path = '' as $$
  select c.id, c.owner_id from public.contacts c
  where app.role_in(org) is not null and c.organisation_id = org
    and (c.email_norm = lower(btrim(p_email))
      or c.phone_norm = nullif(regexp_replace(p_phone,'\D','','g'),''))
$$;

create function app.guard() returns trigger language plpgsql as $$
begin
  if new.organisation_id <> old.organisation_id then
    raise exception 'organisation_id is immutable';
  end if;
  if to_jsonb(new)->>'created_by' is distinct from to_jsonb(old)->>'created_by' then
    raise exception 'created_by is immutable';
  end if;
  if to_jsonb(new) ? 'updated_at' then new.updated_at := now(); end if;
  return new;
end $$;

create function app.audit() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.audit_logs
    (organisation_id, actor_id, entity_type, entity_id, action, before_data, after_data)
  values (coalesce(new.organisation_id, old.organisation_id), auth.uid(), tg_table_name,
    coalesce(new.id, old.id), tg_op,
    case when tg_op <> 'INSERT' then to_jsonb(old) end,
    case when tg_op <> 'DELETE' then to_jsonb(new) end);
  return null;
end $$;

do $$
declare t text;
begin
  foreach t in array array['companies','contacts','opportunities','tasks'] loop
    execute format('create trigger guard before update on %I for each row execute function app.guard()', t);
    execute format('create trigger audit after insert or update or delete on %I for each row execute function app.audit()', t);
  end loop;
end $$;

-- RLS
do $$
declare t text;
begin
  foreach t in array array['organisations','profiles','organisation_members','companies',
    'contacts','opportunities','activities','tasks','audit_logs'] loop
    execute format('alter table %I enable row level security', t);
    execute format('revoke all on %I from anon, authenticated', t);
    execute format('grant select on %I to authenticated', t);
  end loop;
end $$;
grant insert, update, delete on companies, contacts, opportunities, tasks to authenticated;
grant insert on activities to authenticated;
grant update (name, settings) on organisations to authenticated;
grant update (full_name) on profiles to authenticated;
grant update (role, active) on organisation_members to authenticated;
grant usage on schema app to authenticated;

create policy org_read on organisations for select using (app.role_in(id) is not null);
create policy org_edit on organisations for update using (app.role_in(id) = 'admin');

create policy profile_read on profiles for select using (
  id = auth.uid() or exists (select 1 from organisation_members m where m.user_id = profiles.id));
create policy profile_edit on profiles for update using (id = auth.uid());

create policy member_read on organisation_members for select
  using (app.role_in(organisation_id) is not null);
create policy member_edit on organisation_members for update
  using (app.role_in(organisation_id) = 'admin' and user_id <> auth.uid());

create policy company_read on companies for select using (app.can_access(organisation_id, owner_id));
create policy company_add on companies for insert
  with check (app.can_access(organisation_id, owner_id) and created_by = auth.uid());
create policy company_edit on companies for update using (app.can_access(organisation_id, owner_id));
create policy company_del on companies for delete using (app.role_in(organisation_id) = 'admin');

-- Linked records must themselves be visible to the caller (subqueries obey RLS)
create policy contact_read on contacts for select using (app.can_access(organisation_id, owner_id));
create policy contact_add on contacts for insert with check (
  app.can_access(organisation_id, owner_id) and created_by = auth.uid()
  and (company_id is null or exists (select 1 from companies c where c.id = company_id)));
create policy contact_edit on contacts for update using (app.can_access(organisation_id, owner_id))
  with check (app.can_access(organisation_id, owner_id)
  and (company_id is null or exists (select 1 from companies c where c.id = company_id)));
create policy contact_del on contacts for delete using (app.role_in(organisation_id) = 'admin');

create policy opp_read on opportunities for select using (app.can_access(organisation_id, owner_id));
create policy opp_add on opportunities for insert with check (
  app.can_access(organisation_id, owner_id) and created_by = auth.uid()
  and exists (select 1 from companies c where c.id = company_id)
  and (primary_contact_id is null or exists (select 1 from contacts c where c.id = primary_contact_id)));
create policy opp_edit on opportunities for update using (app.can_access(organisation_id, owner_id))
  with check (app.can_access(organisation_id, owner_id)
  and exists (select 1 from companies c where c.id = company_id)
  and (primary_contact_id is null or exists (select 1 from contacts c where c.id = primary_contact_id)));
create policy opp_del on opportunities for delete using (app.role_in(organisation_id) = 'admin');

-- History follows the record: visible if you can see what it's attached to
create policy activity_read on activities for select using (
  app.can_access(organisation_id, user_id)
  or exists (select 1 from companies c where c.id = company_id)
  or exists (select 1 from contacts c where c.id = contact_id)
  or exists (select 1 from opportunities o where o.id = opportunity_id));
create policy activity_add on activities for insert with check (
  app.role_in(organisation_id) is not null and user_id = auth.uid()
  and (company_id is null or exists (select 1 from companies c where c.id = company_id))
  and (contact_id is null or exists (select 1 from contacts c where c.id = contact_id))
  and (opportunity_id is null or exists (select 1 from opportunities o where o.id = opportunity_id)));

create policy task_read on tasks for select using (app.can_access(organisation_id, assigned_to));
create policy task_add on tasks for insert with check (
  app.can_access(organisation_id, assigned_to) and created_by = auth.uid()
  and (company_id is null or exists (select 1 from companies c where c.id = company_id))
  and (contact_id is null or exists (select 1 from contacts c where c.id = contact_id))
  and (opportunity_id is null or exists (select 1 from opportunities o where o.id = opportunity_id)));
create policy task_edit on tasks for update using (app.can_access(organisation_id, assigned_to))
  with check (app.can_access(organisation_id, assigned_to)
  and (company_id is null or exists (select 1 from companies c where c.id = company_id))
  and (contact_id is null or exists (select 1 from contacts c where c.id = contact_id))
  and (opportunity_id is null or exists (select 1 from opportunities o where o.id = opportunity_id)));
create policy task_del on tasks for delete using (app.role_in(organisation_id) = 'admin');

create policy audit_read on audit_logs for select using (app.role_in(organisation_id) = 'admin');
