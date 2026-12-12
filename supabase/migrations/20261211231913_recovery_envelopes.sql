-- Preserve v1 vaults. v2 appends a 60-byte wrapped data key to the header.
alter table private.margines_vaults
  drop constraint margines_vaults_envelope_check,
  add constraint margines_vaults_envelope_check check (
    (octet_length(envelope) between 53 and 3145780
     and substring(envelope from 1 for 8) = decode('4d52474e01020101','hex'))
    or
    (octet_length(envelope) between 113 and 3145840
     and substring(envelope from 1 for 8) = decode('4d52474e02020101','hex'))
  );

-- Read metadata without pulling several MB on every poll.
create or replace function public.margines_read(include_payload boolean default false)
returns jsonb language sql stable security invoker set search_path = ''
as $$
  select jsonb_build_object(
    'revision', revision, 'updatedAt', updated_at,
    'hasRecovery', get_byte(envelope, 4) = 2,
    'payload', case when include_payload then replace(encode(envelope, 'base64'), E'\n', '') end
  )
  from private.margines_vaults
  where user_id = (select auth.uid());
$$;

-- NULL means another device won the race. Never trust a client-supplied owner.
create or replace function public.margines_write(expected_revision integer, payload text)
returns integer language plpgsql volatile security invoker set search_path = ''
as $$
declare
  account_id uuid := auth.uid();
  next_revision integer;
begin
  if account_id is null or expected_revision is null or expected_revision < 0
     or payload is null or octet_length(payload) > 4194456 then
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
      -- A client with no recovery wrapper must never remove an existing one.
      and (get_byte(envelope,4) = 1 or get_byte(decode(payload,'base64'),4) = 2)
    returning revision into next_revision;
  end if;
  return next_revision;
end;
$$;

revoke all on function public.margines_read(boolean), public.margines_write(integer, text)
  from public, anon, authenticated;
grant execute on function public.margines_read(boolean), public.margines_write(integer, text)
  to authenticated;
