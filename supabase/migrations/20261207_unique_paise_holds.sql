-- =============================================================================
-- Migration: Collision-free unique paise reservations + release on unpaid/rejected
-- Project: TEDx CS Academy Coimbatore (zsidmjgtxsfxbfaciizf)
-- =============================================================================

-- 1. Active checkout holds table (1 active hold per user; expires automatically in 15 min)
create table if not exists public.paise_holds (
  user_id uuid primary key references auth.users(id) on delete cascade,
  base_rupees integer not null check (base_rupees >= 0),
  paise integer not null check (paise between 1 and 99),
  total_amount numeric(10,2) not null check (total_amount > 0),
  expires_at timestamptz not null,
  updated_at timestamptz not null default now()
);

-- 2. Indexes & DB uniqueness guarantee for paid (VERIFIED) bookings
create index if not exists idx_bookings_amount_status_created
  on public.bookings(total_amount, status, created_at desc);

create unique index if not exists idx_bookings_unique_verified_paise
  on public.bookings (total_amount)
  where status = 'VERIFIED'
    and round((total_amount - floor(total_amount)) * 100) between 1 and 99;

create index if not exists idx_paise_holds_base_expires
  on public.paise_holds(base_rupees, expires_at);

create index if not exists idx_paise_holds_amount_expires
  on public.paise_holds(total_amount, expires_at);

-- 3. Explicit grants & RLS
grant select, delete on public.paise_holds to authenticated;
alter table public.paise_holds enable row level security;

drop policy if exists "paise_holds_select_own" on public.paise_holds;
create policy "paise_holds_select_own"
on public.paise_holds for select
to authenticated
using ( (select auth.uid()) = user_id );

drop policy if exists "paise_holds_delete_own" on public.paise_holds;
create policy "paise_holds_delete_own"
on public.paise_holds for delete
to authenticated
using ( (select auth.uid()) = user_id );

-- 4. Update get_taken_paise: includes VERIFIED (forever) + active PENDING_VERIFICATION (<48h) + live holds.
-- Unpaid/abandoned/REJECTED/deleted slots are NOT returned so they can repeat cleanly.
create or replace function public.get_taken_paise(p_base_amount numeric)
returns integer[]
language sql
security definer
set search_path = public
as $$
  with active_paise as (
    select (round((b.total_amount - floor(b.total_amount)) * 100))::integer as paise
    from public.bookings b
    where (
      b.status = 'VERIFIED'
      or (
        b.status = 'PENDING_VERIFICATION'
        and b.created_at >= now() - interval '48 hours'
      )
    )
      and floor(b.total_amount) = floor(p_base_amount)
      and round((b.total_amount - floor(b.total_amount)) * 100) between 1 and 99
    union
    select h.paise
    from public.paise_holds h
    where h.base_rupees = floor(p_base_amount)::integer
      and h.expires_at > now()
  )
  select coalesce(array_agg(distinct paise), '{}'::integer[])
  from active_paise;
$$;

-- 5. Atomic checkout reservation RPC (uses pg_advisory_xact_lock to eliminate race conditions)
create or replace function public.claim_unique_paise(
  p_base_amount numeric,
  p_hold_minutes integer default 15,
  p_preferred_paise integer default null
)
returns table(
  total_amount numeric,
  base_rupees integer,
  paise integer,
  expires_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_uid uuid := auth.uid();
  v_base integer := floor(coalesce(p_base_amount, 0))::integer;
  v_ttl integer := greatest(5, least(30, coalesce(p_hold_minutes, 15)));
  v_expires timestamptz := now() + make_interval(mins => v_ttl);
  v_candidate_paise integer;
  v_candidate_base integer;
  v_candidate_amt numeric(10,2);
  v_search_base integer;
  v_chosen integer;
  v_offset integer;
  v_is_taken boolean;
begin
  if v_uid is null then
    raise exception 'Authentication required to reserve a unique payment amount.';
  end if;

  if v_base <= 0 then
    return query select 0::numeric(10,2), 0, 0, now();
    return;
  end if;

  perform pg_advisory_xact_lock(7100000 + v_base);

  delete from public.paise_holds h where h.expires_at <= now();

  delete from public.paise_holds h
  where h.user_id = v_uid
    and h.base_rupees not between v_base and v_base + 5;

  select h.base_rupees, h.paise into v_candidate_base, v_candidate_paise
  from public.paise_holds h
  where h.user_id = v_uid
    and h.base_rupees between v_base and v_base + 5
    and h.expires_at > now()
  limit 1;

  if v_candidate_paise is null and p_preferred_paise between 1 and 99 then
    v_candidate_base := v_base;
    v_candidate_paise := p_preferred_paise;
  end if;

  if v_candidate_paise between 1 and 99 then
    v_candidate_base := coalesce(v_candidate_base, v_base);
    v_candidate_amt := round((v_candidate_base + (v_candidate_paise::numeric / 100.0)), 2);
    select (
      exists (
        select 1 from public.bookings b
        where b.total_amount = v_candidate_amt
          and (
            b.status = 'VERIFIED'
            or (b.status = 'PENDING_VERIFICATION' and b.created_at >= now() - interval '48 hours')
          )
      )
      or exists (
        select 1 from public.paise_holds h
        where h.total_amount = v_candidate_amt
          and h.expires_at > now()
          and h.user_id <> v_uid
      )
    ) into v_is_taken;

    if not v_is_taken then
      insert into public.paise_holds (user_id, base_rupees, paise, total_amount, expires_at, updated_at)
      values (v_uid, v_candidate_base, v_candidate_paise, v_candidate_amt, v_expires, now())
      on conflict (user_id) do update
        set base_rupees = excluded.base_rupees,
            paise = excluded.paise,
            total_amount = excluded.total_amount,
            expires_at = excluded.expires_at,
            updated_at = now();

      return query select v_candidate_amt, v_candidate_base, v_candidate_paise, v_expires;
      return;
    end if;
  end if;

  for v_offset in 0..5 loop
    v_search_base := v_base + v_offset;
    select gs.p into v_chosen
    from generate_series(1, 99) as gs(p)
    where not exists (
      select 1 from public.bookings b
      where b.total_amount = round((v_search_base + (gs.p::numeric / 100.0)), 2)
        and (
          b.status = 'VERIFIED'
          or (b.status = 'PENDING_VERIFICATION' and b.created_at >= now() - interval '48 hours')
        )
    )
    and not exists (
      select 1 from public.paise_holds h
      where h.base_rupees = v_search_base
        and h.paise = gs.p
        and h.expires_at > now()
        and h.user_id <> v_uid
    )
    order by random()
    limit 1;

    if v_chosen is not null then
      v_candidate_amt := round((v_search_base + (v_chosen::numeric / 100.0)), 2);
      insert into public.paise_holds (user_id, base_rupees, paise, total_amount, expires_at, updated_at)
      values (v_uid, v_search_base, v_chosen, v_candidate_amt, v_expires, now())
      on conflict (user_id) do update
        set base_rupees = excluded.base_rupees,
            paise = excluded.paise,
            total_amount = excluded.total_amount,
            expires_at = excluded.expires_at,
            updated_at = now();

      return query select v_candidate_amt, v_search_base, v_chosen, v_expires;
      return;
    end if;
  end loop;

  raise exception 'No unique payment amounts available right now. Please try again shortly.';
end;
$$;

-- 6. Release hold RPC (for cancel / reset / tier or qty change / sign out)
create or replace function public.release_paise_hold()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    return;
  end if;
  delete from public.paise_holds where user_id = v_uid;
end;
$$;

-- 7. DB triggers: reject duplicate active/verified paise on insert + release hold after booking insert
create or replace function public.trg_guard_booking_paise()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_paise integer;
  v_conflict boolean := false;
begin
  v_paise := round((new.total_amount - floor(new.total_amount)) * 100)::integer;
  if new.status in ('PENDING_VERIFICATION', 'VERIFIED') and v_paise between 1 and 99 then
    perform pg_advisory_xact_lock(7100000 + floor(new.total_amount)::bigint);

    select (
      exists (
        select 1 from public.bookings b
        where b.total_amount = new.total_amount
          and (
            b.status = 'VERIFIED'
            or (b.status = 'PENDING_VERIFICATION' and b.created_at >= now() - interval '48 hours')
          )
      )
      or exists (
        select 1 from public.paise_holds h
        where h.total_amount = new.total_amount
          and h.expires_at > now()
          and h.user_id <> new.user_id
      )
    ) into v_conflict;

    if v_conflict then
      raise exception 'PAISE_TAKEN: This unique payment code (%.2f) is already assigned to another active/verified booking.', new.total_amount
        using errcode = 'P0001';
    end if;
  end if;
  return new;
end;
$$;

create or replace function public.trg_release_paise_hold_on_booking()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.paise_holds where user_id = new.user_id;
  return new;
end;
$$;

drop trigger if exists guard_booking_paise_before_insert on public.bookings;
create trigger guard_booking_paise_before_insert
  before insert on public.bookings
  for each row
  execute function public.trg_guard_booking_paise();

drop trigger if exists release_paise_hold_after_booking on public.bookings;
create trigger release_paise_hold_after_booking
  after insert on public.bookings
  for each row
  execute function public.trg_release_paise_hold_on_booking();

grant execute on function public.get_taken_paise(numeric) to anon, authenticated;
revoke all on function public.claim_unique_paise(numeric, integer, integer) from public;
grant execute on function public.claim_unique_paise(numeric, integer, integer) to authenticated;
revoke all on function public.release_paise_hold() from public;
grant execute on function public.release_paise_hold() to authenticated;
