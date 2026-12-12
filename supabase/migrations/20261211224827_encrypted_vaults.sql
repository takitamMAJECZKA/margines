-- Existing accounts keep their rows for an explicit, one-time import. New
-- accounts only need auth.users. Do not copy email or user metadata into public.
drop trigger if exists on_auth_user_created on auth.users;
drop trigger if exists on_auth_user_email_updated on auth.users;
drop function if exists private.handle_new_user();
drop function if exists private.handle_user_email_update();

revoke all on public.profiles, public.dictionaries, public.words, public.word_sets,
  public.set_words, public.user_preferences from public, anon, authenticated;
grant select on public.dictionaries, public.words, public.word_sets,
  public.set_words, public.user_preferences to authenticated;

-- Only expose narrow RPCs via PostgREST. Keep "private" out of exposed schemas.
create table private.margines_vaults (
  user_id uuid primary key references auth.users(id) on delete cascade,
  revision integer not null check (revision > 0),
  envelope bytea not null check (
    octet_length(envelope) between 53 and 3145780
    and substring(envelope from 1 for 8) = decode('4d52474e01020101','hex')
  ),
  updated_at timestamptz not null default now()
);
alter table private.margines_vaults enable row level security;
alter table private.margines_vaults force row level security;
revoke all on private.margines_vaults from public, anon, authenticated;
grant usage on schema private to authenticated;
grant select, insert, update (revision, envelope, updated_at) on private.margines_vaults to authenticated;

create policy "Email accounts own their vault" on private.margines_vaults
  for all to authenticated
  using (
    user_id = (select auth.uid())
    and coalesce((select auth.jwt() ->> 'is_anonymous'), 'false') = 'false'
    and coalesce((select auth.jwt() ->> 'email'), '') <> ''
  )
  with check (
    user_id = (select auth.uid())
    and coalesce((select auth.jwt() ->> 'is_anonymous'), 'false') = 'false'
    and coalesce((select auth.jwt() ->> 'email'), '') <> ''
  );

-- Read metadata without pulling several MB on every poll.
create function public.margines_read(include_payload boolean default false)
returns jsonb language sql stable security invoker set search_path = ''
as $$
  select jsonb_build_object(
    'revision', revision, 'updatedAt', updated_at,
    'payload', case when include_payload then replace(encode(envelope, 'base64'), E'\n', '') end
  )
  from private.margines_vaults
  where user_id = (select auth.uid());
$$;

-- NULL means another device won the race. Never trust a client-supplied owner.
create function public.margines_write(expected_revision integer, payload text)
returns integer language plpgsql volatile security invoker set search_path = ''
as $$
declare
  account_id uuid := auth.uid();
  next_revision integer;
begin
  if account_id is null or expected_revision is null or expected_revision < 0
     or payload is null or octet_length(payload) > 4194376 then
    raise exception 'Invalid vault request' using errcode = '22023';
  end if;
  if expected_revision = 0 then
    insert into private.margines_vaults (user_id, revision, envelope)
    values (account_id, 1, decode(payload, 'base64'))
    on conflict (user_id) do nothing returning revision into next_revision;
  else
    update private.margines_vaults
    set revision = revision + 1, envelope = decode(payload, 'base64'), updated_at = now()
    where user_id = account_id and revision = expected_revision
    returning revision into next_revision;
  end if;
  return next_revision;
end;
$$;

revoke all on function public.margines_read(boolean), public.margines_write(integer, text)
  from public, anon, authenticated;
grant execute on function public.margines_read(boolean), public.margines_write(integer, text)
  to authenticated;
