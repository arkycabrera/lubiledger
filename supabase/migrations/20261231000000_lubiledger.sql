-- LubiLedger database: tables, seed accounts, rules, RLS and RPC functions.
-- All money is integer centavos (bigint). All dates are Asia/Manila calendar dates.
--
-- Clients never write to `entries` directly. Every change goes through the
-- SECURITY DEFINER functions below, which check permissions, keep transfers paired,
-- and (via triggers) block negative balances and write history.

-------------------------------------------------------------------------------
-- Tables
-------------------------------------------------------------------------------

create table public.profiles (
  id uuid primary key references auth.users (id),
  email text unique not null check (email = lower(email)),
  display_name text,
  role text not null check (role in ('admin', 'editor', 'viewer')),
  created_at timestamptz not null default now()
);

create table public.invites (
  email text primary key check (email = lower(email)),
  role text not null default 'viewer' check (role in ('admin', 'editor', 'viewer')),
  invited_by uuid references public.profiles (id),
  created_at timestamptz not null default now()
);

create table public.accounts (
  id uuid primary key default gen_random_uuid(),
  type text not null check (type in ('fund', 'wallet')),
  name text not null unique check (length(trim(name)) > 0),
  sort_order int not null default 0,
  archived boolean not null default false
);

create table public.entries (
  id uuid primary key default gen_random_uuid(),
  client_id uuid unique not null,
  account_id uuid not null references public.accounts (id),
  kind text not null check (kind in ('income', 'expense', 'transfer_out', 'transfer_in', 'withdrawal')),
  amount_centavos bigint not null check (amount_centavos > 0),
  description text not null check (length(trim(description)) > 0),
  entry_date date not null,
  transfer_group_id uuid,
  status text not null default 'posted' check (status in ('posted', 'needs_review')),
  review_note text,
  created_by uuid not null references public.profiles (id),
  created_at timestamptz not null default now(),
  deleted_at timestamptz,
  deleted_by uuid references public.profiles (id)
);

create index entries_account_timeline on public.entries (account_id, entry_date, created_at, id);
create index entries_transfer_group on public.entries (transfer_group_id) where transfer_group_id is not null;
create index entries_needs_review on public.entries (status) where status = 'needs_review';

create table public.entry_history (
  id uuid primary key default gen_random_uuid(),
  entry_id uuid not null references public.entries (id),
  action text not null check (action in ('create', 'edit', 'delete', 'restore', 'resolve')),
  before jsonb,
  after jsonb,
  changed_by uuid not null references public.profiles (id),
  changed_at timestamptz not null default now()
);

create index entry_history_entry on public.entry_history (entry_id, changed_at);

-------------------------------------------------------------------------------
-- Seed accounts (an admin can add more later from the app; no code change needed)
-------------------------------------------------------------------------------

insert into public.accounts (type, name, sort_order) values
  ('fund', 'Mainit', 1),
  ('fund', 'Compol', 2),
  ('wallet', 'Crisologo', 101),
  ('wallet', 'Jacobo', 102),
  ('wallet', 'Phyllis', 103),
  ('wallet', 'Joel', 104),
  ('wallet', 'Baldwin', 105),
  ('wallet', 'Irmore', 106),
  ('wallet', 'Babylane', 107),
  ('wallet', 'Elsie', 108),
  ('wallet', 'Alexis', 109);

-------------------------------------------------------------------------------
-- Small helpers
-------------------------------------------------------------------------------

create function public.entry_sign(p_kind text) returns int
language sql immutable as $$
  select case when p_kind in ('income', 'transfer_in') then 1 else -1 end
$$;

create function public.format_peso(p_centavos bigint) returns text
language sql immutable as $$
  select case when p_centavos < 0 then '-' else '' end
      || '₱' || to_char(abs(p_centavos) / 100.0, 'FM999,999,999,999,990.00')
$$;

create function public.format_day(p_date date) returns text
language sql immutable as $$
  select to_char(p_date, 'FMDD Mon YYYY')
$$;

-------------------------------------------------------------------------------
-- Roles and permissions
-------------------------------------------------------------------------------

-- The signed-in user's role, or null if they are not (or no longer) invited.
-- Removing someone's invite removes all their access immediately.
create function public.app_role() returns text
language sql stable security definer set search_path = public as $$
  select p.role
  from public.profiles p
  join public.invites i on i.email = p.email
  where p.id = auth.uid()
$$;

create function public.is_member() returns boolean
language sql stable security definer set search_path = public as $$
  select public.app_role() is not null
$$;

create function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.app_role() = 'admin', false)
$$;

-- >>> WHO MAY ADD, EDIT AND DELETE ENTRIES <<<
-- This is the single place that decides it. The owner chose: admin and editor.
-- For "editor only", change the list to ('editor').
create function public.can_write_entries() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.app_role() in ('admin', 'editor'), false)
$$;

create function public.assert_can_write() returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.can_write_entries() then
    raise exception 'You can view the ledger but not change it.' using errcode = '42501';
  end if;
end
$$;

create function public.assert_admin() returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then
    raise exception 'Only the admin can manage people and accounts.' using errcode = '42501';
  end if;
end
$$;

-------------------------------------------------------------------------------
-- Invite-only sign-in (second layer; public sign-ups are also off in Supabase)
-------------------------------------------------------------------------------

create function public.handle_auth_user_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.email is null or not exists (select 1 from public.invites where email = lower(new.email)) then
    raise exception 'This email has not been invited to LubiLedger.';
  end if;
  return new;
end
$$;

create trigger lubiledger_invite_only
  before insert on auth.users
  for each row execute function public.handle_auth_user_insert();

create function public.handle_auth_user_created() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, display_name, role)
  select new.id, lower(new.email), split_part(new.email, '@', 1), i.role
  from public.invites i
  where i.email = lower(new.email)
  on conflict (id) do nothing;
  return new;
end
$$;

create trigger lubiledger_create_profile
  after insert on auth.users
  for each row execute function public.handle_auth_user_created();

-------------------------------------------------------------------------------
-- Balances
-------------------------------------------------------------------------------

-- Balance counts only posted, not-deleted entries.
create function public.account_balance(p_account_id uuid) returns bigint
language sql stable set search_path = public as $$
  select coalesce(sum(public.entry_sign(kind) * amount_centavos), 0)::bigint
  from public.entries
  where account_id = p_account_id and status = 'posted' and deleted_at is null
$$;

-- Running balance over time, ordered by entry_date, then created_at.
create function public.running_balances(p_account_id uuid)
returns table (entry_id uuid, entry_date date, created_at timestamptz, signed_centavos bigint, balance_centavos bigint)
language sql stable set search_path = public as $$
  select e.id, e.entry_date, e.created_at,
         (public.entry_sign(e.kind) * e.amount_centavos)::bigint,
         (sum(public.entry_sign(e.kind) * e.amount_centavos)
            over (order by e.entry_date, e.created_at, e.id))::bigint
  from public.entries e
  where e.account_id = p_account_id and e.status = 'posted' and e.deleted_at is null
  order by e.entry_date, e.created_at, e.id
$$;

create view public.account_balances with (security_invoker = true) as
  select a.id, a.type, a.name, a.sort_order, a.archived,
         coalesce(sum(public.entry_sign(e.kind) * e.amount_centavos)
                    filter (where e.status = 'posted' and e.deleted_at is null), 0)::bigint as balance_centavos
  from public.accounts a
  left join public.entries e on e.account_id = a.id
  group by a.id;

-- Rule 1 and 2: the running balance may never dip below zero at any point.
-- Called after a change is applied; raises SQLSTATE LB001 with a friendly message.
create function public.check_account_timeline(p_account_id uuid, p_changed_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_name text;
  v_bad record;
  v_changed public.entries;
  v_before bigint;
  v_after_min bigint;
  v_available bigint;
begin
  -- Serialize writers per account so two devices can't overdraw at the same moment.
  select name into v_name from public.accounts where id = p_account_id for update;

  select * into v_bad from (
    select e.*, sum(public.entry_sign(e.kind) * e.amount_centavos)
                  over (order by e.entry_date, e.created_at, e.id) as bal
    from public.entries e
    where e.account_id = p_account_id and e.status = 'posted' and e.deleted_at is null
  ) t
  where t.bal < 0
  order by t.entry_date, t.created_at, t.id
  limit 1;

  if not found then
    return;
  end if;

  select * into v_changed from public.entries where id = p_changed_id;

  if v_changed.account_id = p_account_id
     and v_changed.status = 'posted' and v_changed.deleted_at is null
     and public.entry_sign(v_changed.kind) < 0 then
    -- Spending that is too big. Available = the most it could be without breaking
    -- the balance on its own date or any later date.
    with t as (
      select e.entry_date, e.created_at, e.id,
             sum(public.entry_sign(e.kind) * e.amount_centavos)
               over (order by e.entry_date, e.created_at, e.id) as bal
      from public.entries e
      where e.account_id = p_account_id and e.status = 'posted' and e.deleted_at is null
        and e.id <> v_changed.id
    )
    select
      coalesce((select bal from t
                where (t.entry_date, t.created_at, t.id) < (v_changed.entry_date, v_changed.created_at, v_changed.id)
                order by t.entry_date desc, t.created_at desc, t.id desc limit 1), 0),
      (select min(bal) from t
        where (t.entry_date, t.created_at, t.id) > (v_changed.entry_date, v_changed.created_at, v_changed.id))
    into v_before, v_after_min;

    v_available := greatest(least(v_before, coalesce(v_after_min, v_before)), 0);

    if v_after_min is not null and v_after_min < v_before then
      raise exception 'Not enough in % on %. Available: %. (Later entries already use the rest.)',
        v_name, public.format_day(v_changed.entry_date), public.format_peso(v_available)
        using errcode = 'LB001';
    else
      raise exception 'Not enough in %. Available: %.', v_name, public.format_peso(v_available)
        using errcode = 'LB001';
    end if;
  end if;

  -- Otherwise money was removed or moved that later entries depend on.
  raise exception 'Can''t do this: % would go below zero at the later entry on % "%" (%). The balance there would be %.',
    v_name, public.format_day(v_bad.entry_date), v_bad.description,
    public.format_peso(public.entry_sign(v_bad.kind) * v_bad.amount_centavos),
    public.format_peso(v_bad.bal::bigint)
    using errcode = 'LB001';
end
$$;

-------------------------------------------------------------------------------
-- Entry triggers: kind/account rules, balance checks, history, no hard deletes
-------------------------------------------------------------------------------

create function public.entries_before_write() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_account public.accounts;
  v_is_transfer boolean := new.kind in ('transfer_out', 'transfer_in');
begin
  select * into v_account from public.accounts where id = new.account_id;
  if v_account.id is null then
    raise exception 'That account doesn''t exist.';
  end if;

  if v_account.archived and (tg_op = 'INSERT' or new.account_id <> old.account_id) then
    raise exception '% is archived and can''t take new entries.', v_account.name;
  end if;

  if v_account.type = 'fund' and new.kind not in ('income', 'expense', 'transfer_out') then
    raise exception '% is a farm fund. It can only have income, expenses and transfers to heirs.', v_account.name;
  elsif v_account.type = 'wallet' and new.kind not in ('transfer_in', 'withdrawal') then
    raise exception '% is an heir wallet. It can only receive transfers and have withdrawals.', v_account.name;
  end if;

  if v_is_transfer and new.transfer_group_id is null then
    raise exception 'A transfer must have both halves.';
  elsif not v_is_transfer and new.transfer_group_id is not null then
    raise exception 'Only transfers can be linked.';
  end if;

  if new.amount_centavos <= 0 then
    raise exception 'Amount must be more than ₱0.00.';
  end if;
  if new.description is null or length(trim(new.description)) = 0 then
    raise exception 'Please add a description.';
  end if;

  if tg_op = 'UPDATE' then
    if new.client_id <> old.client_id
       or new.created_by <> old.created_by
       or new.created_at <> old.created_at
       or new.transfer_group_id is distinct from old.transfer_group_id
       or new.kind <> old.kind and (old.kind in ('transfer_out', 'transfer_in') or v_is_transfer) then
      raise exception 'That part of an entry can''t be changed.';
    end if;
  end if;

  return new;
end
$$;

create trigger entries_before_write
  before insert or update on public.entries
  for each row execute function public.entries_before_write();

create function public.entries_after_write() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_action text;
begin
  if tg_op = 'INSERT' then
    if new.status = 'posted' and new.deleted_at is null then
      perform public.check_account_timeline(new.account_id, new.id);
    end if;
    v_action := 'create';
  else
    if (new.status = 'posted' and new.deleted_at is null)
       or (old.status = 'posted' and old.deleted_at is null) then
      perform public.check_account_timeline(new.account_id, new.id);
      if old.account_id <> new.account_id then
        perform public.check_account_timeline(old.account_id, new.id);
      end if;
    end if;
    v_action := case
      when old.deleted_at is null and new.deleted_at is not null then 'delete'
      when old.deleted_at is not null and new.deleted_at is null then 'restore'
      when old.status = 'needs_review' and new.status = 'posted' then 'resolve'
      else 'edit'
    end;
  end if;

  insert into public.entry_history (entry_id, action, before, after, changed_by, changed_at)
  values (new.id, v_action,
          case when tg_op = 'UPDATE' then to_jsonb(old) end,
          to_jsonb(new),
          coalesce(auth.uid(), new.deleted_by, new.created_by),
          clock_timestamp());
  return null;
end
$$;

create trigger entries_after_write
  after insert or update on public.entries
  for each row execute function public.entries_after_write();

create function public.forbid_hard_delete() returns trigger
language plpgsql as $$
begin
  if tg_op = 'UPDATE' then
    raise exception 'History can''t be changed.';
  end if;
  raise exception 'Nothing in LubiLedger is ever hard-deleted.';
end
$$;

create trigger entries_no_delete before delete on public.entries
  for each row execute function public.forbid_hard_delete();
create trigger entry_history_no_delete before delete on public.entry_history
  for each row execute function public.forbid_hard_delete();
create trigger entry_history_no_update before update on public.entry_history
  for each row execute function public.forbid_hard_delete();

-------------------------------------------------------------------------------
-- Internal writers (not callable by clients)
-------------------------------------------------------------------------------

create function public._check_input(p_amount_centavos bigint, p_description text, p_entry_date date) returns void
language plpgsql immutable as $$
begin
  if p_amount_centavos is null or p_amount_centavos <= 0 then
    raise exception 'Amount must be more than ₱0.00.';
  end if;
  if p_description is null or length(trim(p_description)) = 0 then
    raise exception 'Please add a description.';
  end if;
  if p_entry_date is null then
    raise exception 'Please pick a date.';
  end if;
end
$$;

create function public._paired_client_id(p_client_id uuid) returns uuid
language sql immutable as $$
  select md5(p_client_id::text || ':transfer_in')::uuid
$$;

create function public._insert_entry(
  p_client_id uuid, p_account_id uuid, p_kind text, p_amount_centavos bigint,
  p_description text, p_entry_date date, p_status text, p_review_note text
) returns public.entries
language plpgsql security definer set search_path = public as $$
declare
  v public.entries;
begin
  if p_kind not in ('income', 'expense', 'withdrawal') then
    raise exception 'Transfers are added with "Transfer to heir".';
  end if;
  perform public._check_input(p_amount_centavos, p_description, p_entry_date);
  insert into public.entries (client_id, account_id, kind, amount_centavos, description, entry_date,
                              status, review_note, created_by, created_at)
  values (p_client_id, p_account_id, p_kind, p_amount_centavos, trim(p_description), p_entry_date,
          p_status, p_review_note, auth.uid(), clock_timestamp())
  returning * into v;
  return v;
end
$$;

create function public._insert_transfer(
  p_client_id uuid, p_fund_id uuid, p_wallet_id uuid, p_amount_centavos bigint,
  p_description text, p_entry_date date, p_status text, p_review_note text
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_group uuid := gen_random_uuid();
  v_now timestamptz := clock_timestamp();
begin
  perform public._check_input(p_amount_centavos, p_description, p_entry_date);
  insert into public.entries (client_id, account_id, kind, amount_centavos, description, entry_date,
                              transfer_group_id, status, review_note, created_by, created_at)
  values
    (p_client_id, p_fund_id, 'transfer_out', p_amount_centavos, trim(p_description), p_entry_date,
     v_group, p_status, p_review_note, auth.uid(), v_now),
    (public._paired_client_id(p_client_id), p_wallet_id, 'transfer_in', p_amount_centavos, trim(p_description), p_entry_date,
     v_group, p_status, p_review_note, auth.uid(), v_now);
  return v_group;
end
$$;

-------------------------------------------------------------------------------
-- Public RPCs: entries
-------------------------------------------------------------------------------

-- Income, expense or withdrawal. Idempotent on client_id.
create function public.create_entry(
  p_client_id uuid, p_account_id uuid, p_kind text, p_amount_centavos bigint,
  p_description text, p_entry_date date
) returns public.entries
language plpgsql security definer set search_path = public as $$
declare
  v public.entries;
begin
  perform public.assert_can_write();
  select * into v from public.entries where client_id = p_client_id;
  if found then
    return v;
  end if;
  return public._insert_entry(p_client_id, p_account_id, p_kind, p_amount_centavos,
                              p_description, p_entry_date, 'posted', null);
end
$$;

create function public.edit_entry(
  p_id uuid, p_account_id uuid, p_kind text, p_amount_centavos bigint,
  p_description text, p_entry_date date
) returns public.entries
language plpgsql security definer set search_path = public as $$
declare
  v public.entries;
begin
  perform public.assert_can_write();
  select * into v from public.entries where id = p_id for update;
  if v.id is null then
    raise exception 'Entry not found.';
  elsif v.transfer_group_id is not null then
    raise exception 'Edit transfers as a transfer, so both sides change together.';
  elsif v.deleted_at is not null then
    raise exception 'This entry was deleted. Restore it first.';
  elsif v.status = 'needs_review' then
    raise exception 'Fix this entry from the Needs review screen.';
  end if;
  perform public._check_input(p_amount_centavos, p_description, p_entry_date);
  if p_kind not in ('income', 'expense', 'withdrawal') then
    raise exception 'That kind of entry isn''t allowed here.';
  end if;

  update public.entries
     set account_id = p_account_id, kind = p_kind, amount_centavos = p_amount_centavos,
         description = trim(p_description), entry_date = p_entry_date
   where id = p_id
  returning * into v;
  return v;
end
$$;

create function public.create_transfer(
  p_client_id uuid, p_fund_id uuid, p_wallet_id uuid, p_amount_centavos bigint,
  p_description text, p_entry_date date
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_group uuid;
begin
  perform public.assert_can_write();
  select transfer_group_id into v_group from public.entries where client_id = p_client_id;
  if found then
    return v_group;
  end if;
  return public._insert_transfer(p_client_id, p_fund_id, p_wallet_id, p_amount_centavos,
                                 p_description, p_entry_date, 'posted', null);
end
$$;

create function public.edit_transfer(
  p_transfer_group_id uuid, p_fund_id uuid, p_wallet_id uuid, p_amount_centavos bigint,
  p_description text, p_entry_date date
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_out public.entries;
begin
  perform public.assert_can_write();
  perform 1 from public.entries where transfer_group_id = p_transfer_group_id for update;
  select * into v_out from public.entries
   where transfer_group_id = p_transfer_group_id and kind = 'transfer_out';
  if v_out.id is null then
    raise exception 'Transfer not found.';
  elsif v_out.deleted_at is not null then
    raise exception 'This transfer was deleted. Restore it first.';
  elsif v_out.status = 'needs_review' then
    raise exception 'Fix this transfer from the Needs review screen.';
  end if;
  perform public._check_input(p_amount_centavos, p_description, p_entry_date);

  update public.entries
     set account_id = p_fund_id, amount_centavos = p_amount_centavos,
         description = trim(p_description), entry_date = p_entry_date
   where transfer_group_id = p_transfer_group_id and kind = 'transfer_out';
  update public.entries
     set account_id = p_wallet_id, amount_centavos = p_amount_centavos,
         description = trim(p_description), entry_date = p_entry_date
   where transfer_group_id = p_transfer_group_id and kind = 'transfer_in';
  return p_transfer_group_id;
end
$$;

create function public.delete_transfer(p_transfer_group_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.assert_can_write();
  if not exists (select 1 from public.entries
                 where transfer_group_id = p_transfer_group_id and deleted_at is null) then
    raise exception 'Transfer not found or already deleted.';
  end if;
  -- Wallet side first: if the heir already spent it, that's the message they need to see.
  update public.entries set deleted_at = now(), deleted_by = auth.uid()
   where transfer_group_id = p_transfer_group_id and kind = 'transfer_in' and deleted_at is null;
  update public.entries set deleted_at = now(), deleted_by = auth.uid()
   where transfer_group_id = p_transfer_group_id and kind = 'transfer_out' and deleted_at is null;
end
$$;

create function public.delete_entry(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v public.entries;
begin
  perform public.assert_can_write();
  select * into v from public.entries where id = p_id;
  if v.id is null or v.deleted_at is not null then
    raise exception 'Entry not found or already deleted.';
  end if;
  if v.transfer_group_id is not null then
    perform public.delete_transfer(v.transfer_group_id);
  else
    update public.entries set deleted_at = now(), deleted_by = auth.uid() where id = p_id;
  end if;
end
$$;

create function public.restore_entry(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v public.entries;
begin
  perform public.assert_can_write();
  select * into v from public.entries where id = p_id;
  if v.id is null or v.deleted_at is null then
    raise exception 'Entry not found or not deleted.';
  end if;
  if v.transfer_group_id is not null then
    -- Fund side first, so an overdraw is reported against the fund.
    update public.entries set deleted_at = null, deleted_by = null
     where transfer_group_id = v.transfer_group_id and kind = 'transfer_out';
    update public.entries set deleted_at = null, deleted_by = null
     where transfer_group_id = v.transfer_group_id and kind = 'transfer_in';
  else
    update public.entries set deleted_at = null, deleted_by = null where id = p_id;
  end if;
end
$$;

-- Fix a flagged (needs_review) entry and post it. For a transfer, both halves.
-- To discard instead, call delete_entry.
create function public.resolve_entry(
  p_id uuid, p_amount_centavos bigint, p_description text, p_entry_date date
) returns void
language plpgsql security definer set search_path = public as $$
declare
  v public.entries;
begin
  perform public.assert_can_write();
  select * into v from public.entries where id = p_id;
  if v.id is null or v.deleted_at is not null then
    raise exception 'Entry not found.';
  elsif v.status <> 'needs_review' then
    raise exception 'This entry doesn''t need review.';
  end if;
  perform public._check_input(p_amount_centavos, p_description, p_entry_date);

  if v.transfer_group_id is not null then
    update public.entries
       set amount_centavos = p_amount_centavos, description = trim(p_description),
           entry_date = p_entry_date, status = 'posted', review_note = null
     where transfer_group_id = v.transfer_group_id and kind = 'transfer_out';
    update public.entries
       set amount_centavos = p_amount_centavos, description = trim(p_description),
           entry_date = p_entry_date, status = 'posted', review_note = null
     where transfer_group_id = v.transfer_group_id and kind = 'transfer_in';
  else
    update public.entries
       set amount_centavos = p_amount_centavos, description = trim(p_description),
           entry_date = p_entry_date, status = 'posted', review_note = null
     where id = p_id;
  end if;
end
$$;

-- Offline queue upload. Each item:
--   { client_id, kind: income|expense|withdrawal|transfer, account_id, wallet_id (transfers),
--     amount_centavos, description, entry_date }
-- Idempotent on client_id. An item that would overdraw is stored as needs_review
-- (excluded from balances) instead of being dropped.
-- Returns [{ client_id, result: posted|needs_review|duplicate|error, message? }].
create function public.sync_entries(p_entries jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_item jsonb;
  v_results jsonb := '[]'::jsonb;
  v_client uuid;
  v_status text;
  v_msg text;
begin
  perform public.assert_can_write();

  for v_item in select value from jsonb_array_elements(p_entries) loop
    v_client := (v_item ->> 'client_id')::uuid;

    select status into v_status from public.entries where client_id = v_client;
    if found then
      v_results := v_results || jsonb_build_object('client_id', v_client, 'result', 'duplicate', 'status', v_status);
      continue;
    end if;

    begin
      perform public._sync_one(v_item, 'posted', null);
      v_results := v_results || jsonb_build_object('client_id', v_client, 'result', 'posted');
    exception
      when sqlstate 'LB001' then
        v_msg := 'Added offline, but: ' || sqlerrm;
        begin
          perform public._sync_one(v_item, 'needs_review', v_msg);
          v_results := v_results || jsonb_build_object('client_id', v_client, 'result', 'needs_review', 'message', v_msg);
        exception when others then
          v_results := v_results || jsonb_build_object('client_id', v_client, 'result', 'error', 'message', sqlerrm);
        end;
      when others then
        v_results := v_results || jsonb_build_object('client_id', v_client, 'result', 'error', 'message', sqlerrm);
    end;
  end loop;

  return v_results;
end
$$;

create function public._sync_one(p_item jsonb, p_status text, p_note text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_item ->> 'kind' = 'transfer' then
    perform public._insert_transfer(
      (p_item ->> 'client_id')::uuid, (p_item ->> 'account_id')::uuid, (p_item ->> 'wallet_id')::uuid,
      (p_item ->> 'amount_centavos')::bigint, p_item ->> 'description', (p_item ->> 'entry_date')::date,
      p_status, p_note);
  else
    perform public._insert_entry(
      (p_item ->> 'client_id')::uuid, (p_item ->> 'account_id')::uuid, p_item ->> 'kind',
      (p_item ->> 'amount_centavos')::bigint, p_item ->> 'description', (p_item ->> 'entry_date')::date,
      p_status, p_note);
  end if;
end
$$;

-------------------------------------------------------------------------------
-- Public RPCs: people (admin) and profile
-------------------------------------------------------------------------------

create function public.set_display_name(p_display_name text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_member() then
    raise exception 'Not signed in.' using errcode = '42501';
  end if;
  update public.profiles set display_name = nullif(trim(p_display_name), '') where id = auth.uid();
end
$$;

-- Adds (or updates) an invite. The invite-user Edge Function calls this, then sends the email.
create function public.add_invite(p_email text, p_role text) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_email text := lower(trim(p_email));
begin
  perform public.assert_admin();
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'That doesn''t look like an email address.';
  end if;
  if p_role not in ('admin', 'editor', 'viewer') then
    raise exception 'Unknown role.';
  end if;
  insert into public.invites (email, role, invited_by) values (v_email, p_role, auth.uid())
  on conflict (email) do update set role = excluded.role;
  update public.profiles set role = p_role where email = v_email;
end
$$;

create function public.set_user_role(p_email text, p_role text) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_email text := lower(trim(p_email));
begin
  perform public.assert_admin();
  if p_role not in ('admin', 'editor', 'viewer') then
    raise exception 'Unknown role.';
  end if;
  if p_role <> 'admin' and exists (select 1 from public.invites where email = v_email and role = 'admin')
     and (select count(*) from public.invites where role = 'admin') = 1 then
    raise exception 'There must always be at least one admin.';
  end if;
  update public.invites set role = p_role where email = v_email;
  if not found then
    raise exception 'That person isn''t invited.';
  end if;
  update public.profiles set role = p_role where email = v_email;
end
$$;

-- Removes access. The profile stays so history still shows their name.
create function public.revoke_access(p_email text) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_email text := lower(trim(p_email));
begin
  perform public.assert_admin();
  if v_email = (select email from public.profiles where id = auth.uid()) then
    raise exception 'You can''t remove yourself.';
  end if;
  delete from public.invites where email = v_email;
end
$$;

create function public.list_people()
returns table (email text, role text, display_name text, user_id uuid, has_signed_in boolean, invited_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.assert_admin();
  return query
    select i.email, i.role, p.display_name, p.id, p.id is not null, i.created_at
    from public.invites i
    left join public.profiles p on p.email = i.email
    order by case i.role when 'admin' then 0 when 'editor' then 1 else 2 end, i.email;
end
$$;

-------------------------------------------------------------------------------
-- Row Level Security: everyone invited reads everything; nobody writes directly
-- (except admins managing accounts).
-------------------------------------------------------------------------------

alter table public.profiles enable row level security;
alter table public.invites enable row level security;
alter table public.accounts enable row level security;
alter table public.entries enable row level security;
alter table public.entry_history enable row level security;

create policy "members read profiles" on public.profiles for select to authenticated using (public.is_member());
create policy "admin reads invites" on public.invites for select to authenticated using (public.is_admin());
create policy "members read accounts" on public.accounts for select to authenticated using (public.is_member());
create policy "admin adds accounts" on public.accounts for insert to authenticated with check (public.is_admin());
create policy "admin edits accounts" on public.accounts for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy "members read entries" on public.entries for select to authenticated using (public.is_member());
create policy "members read history" on public.entry_history for select to authenticated using (public.is_member());

revoke all on all tables in schema public from anon, authenticated;
grant select on public.profiles, public.invites, public.accounts, public.entries,
                public.entry_history, public.account_balances to authenticated;
grant insert, update on public.accounts to authenticated;

revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function
  public.entry_sign(text), public.format_peso(bigint), public.format_day(date),
  public.app_role(), public.is_member(), public.is_admin(), public.can_write_entries(),
  public.account_balance(uuid), public.running_balances(uuid),
  public.create_entry(uuid, uuid, text, bigint, text, date),
  public.edit_entry(uuid, uuid, text, bigint, text, date),
  public.delete_entry(uuid), public.restore_entry(uuid),
  public.create_transfer(uuid, uuid, uuid, bigint, text, date),
  public.edit_transfer(uuid, uuid, uuid, bigint, text, date),
  public.delete_transfer(uuid),
  public.resolve_entry(uuid, bigint, text, date),
  public.sync_entries(jsonb),
  public.set_display_name(text), public.add_invite(text, text), public.set_user_role(text, text),
  public.revoke_access(text), public.list_people()
to authenticated;
