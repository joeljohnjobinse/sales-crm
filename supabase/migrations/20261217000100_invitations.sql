create table invitations (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references organisations,
  email text not null check (email = lower(btrim(email))),
  role member_role not null default 'sales_rep',
  token_hash bytea not null unique,
  invited_by uuid not null,
  expires_at timestamptz not null default now() + interval '7 days',
  accepted_at timestamptz,
  revoked_at timestamptz
);
create unique index on invitations (organisation_id, email)
  where accepted_at is null and revoked_at is null;

alter table invitations enable row level security;
revoke all on invitations from anon, authenticated;
grant select (id, organisation_id, email, role, expires_at, accepted_at, revoked_at)
  on invitations to authenticated;
create policy invite_read on invitations for select using (app.role_in(organisation_id) = 'admin');

-- Returns the token once; only its hash is stored
create function public.create_invitation(org uuid, p_email text, p_role member_role default 'sales_rep')
returns text language plpgsql security definer set search_path = '' as $$
declare
  token text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  addr text := lower(btrim(p_email));
begin
  if app.role_in(org) is distinct from 'admin' then raise exception 'admin only'; end if;
  update public.invitations set revoked_at = now()
    where organisation_id = org and email = addr and accepted_at is null and revoked_at is null;
  insert into public.invitations (organisation_id, email, role, token_hash, invited_by)
    values (org, addr, p_role, sha256(convert_to(token,'UTF8')), auth.uid());
  return token;
end $$;

create function public.revoke_invitation(invitation uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.invitations set revoked_at = now()
    where id = invitation and accepted_at is null and app.role_in(organisation_id) = 'admin';
  if not found then raise exception 'invitation not found'; end if;
end $$;

-- Caller must own the invited, confirmed email address
create function public.accept_invitation(token text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare inv public.invitations;
begin
  select i.* into inv from public.invitations i
    join auth.users u on lower(u.email) = i.email
    where i.token_hash = sha256(convert_to(token,'UTF8')) and u.id = auth.uid()
      and u.email_confirmed_at is not null
      and i.accepted_at is null and i.revoked_at is null and i.expires_at > now()
    for update of i;
  if not found then raise exception 'invalid or expired invitation'; end if;
  insert into public.organisation_members as m (organisation_id, user_id, role)
    values (inv.organisation_id, auth.uid(), inv.role)
    on conflict (organisation_id, user_id)
    do update set role = excluded.role, active = true where not m.active;
  update public.invitations set accepted_at = now() where id = inv.id;
  return inv.organisation_id;
end $$;

revoke execute on function public.create_invitation, public.revoke_invitation,
  public.accept_invitation from public, anon;
grant execute on function public.create_invitation, public.revoke_invitation,
  public.accept_invitation to authenticated;
