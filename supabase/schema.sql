-- =============================================================================
-- TEDx CS Academy Coimbatore — Supabase Postgres Schema, RLS & Storage
-- Project: https://zsidmjgtxsfxbfaciizf.supabase.co
-- Run this once in Supabase Dashboard -> SQL Editor
-- =============================================================================

-- 1. Tables
create table if not exists public.settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.bookings (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  user_email text not null,
  booking_ref text unique not null,
  primary_name text not null,
  primary_email text not null,
  primary_phone text not null,
  tier_id text not null,
  tier_name text not null,
  unit_price numeric(10,2) not null check (unit_price >= 0),
  quantity integer not null check (quantity between 1 and 5),
  total_amount numeric(10,2) not null check (total_amount >= 0),
  payment_method text not null default 'UPI',
  payment_provider text not null default 'DIRECT',
  utr_number text not null,
  payment_date text,
  payment_note text,
  screenshot_path text,
  status text not null default 'PENDING_VERIFICATION'
    check (status in ('PENDING_VERIFICATION', 'VERIFIED', 'REJECTED')),
  rejection_reason text,
  verified_by text,
  verified_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.tickets (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  ticket_id text unique not null,
  booking_id bigint not null references public.bookings(id) on delete cascade,
  booking_ref text not null,
  barcode_payload text not null,
  signature text not null,
  tier_id text not null,
  tier_name text not null,
  seat_zone text not null,
  full_name text not null,
  email text not null,
  phone text not null,
  dob date not null,
  age integer not null check (age between 5 and 110),
  gender text,
  category text not null,
  institution text,
  campus text,
  grade_or_role text,
  roll_or_id text,
  city text,
  dietary text not null default 'Veg',
  tshirt_size text,
  emergency_name text not null,
  emergency_phone text not null,
  referral_source text,
  status text not null default 'PENDING_VERIFICATION'
    check (status in ('PENDING_VERIFICATION', 'VERIFIED', 'REJECTED')),
  checked_in boolean not null default false,
  checked_in_at timestamptz,
  email_sent_at timestamptz,
  email_sent_to text,
  created_at timestamptz not null default now()
);

create table if not exists public.audit_logs (
  id bigint generated always as identity primary key,
  actor_id uuid references auth.users(id) on delete set null,
  action text not null,
  actor text not null,
  target_id text,
  details jsonb,
  created_at timestamptz not null default now()
);

-- Private secrets table (NO policies for anon/authenticated; server/service_role only)
create table if not exists public.private_config (
  key text primary key,
  value text not null,
  updated_at timestamptz not null default now()
);

-- Temporary active checkout paise holds (prevents two concurrent buyers claiming the same paise;
-- expires automatically in 15 min or releases immediately if payment is not made / booking is abandoned)
create table if not exists public.paise_holds (
  user_id uuid primary key references auth.users(id) on delete cascade,
  base_rupees integer not null check (base_rupees >= 0),
  paise integer not null check (paise between 1 and 99),
  total_amount numeric(10,2) not null check (total_amount > 0),
  expires_at timestamptz not null,
  updated_at timestamptz not null default now()
);

-- 2. Indexes (FK + hot query filters)
create index if not exists idx_bookings_user_id on public.bookings(user_id);
create index if not exists idx_bookings_status on public.bookings(status);
create index if not exists idx_bookings_utr on public.bookings(lower(utr_number));
create index if not exists idx_bookings_amount_status_created on public.bookings(total_amount, status, created_at desc);
create unique index if not exists idx_bookings_unique_verified_paise
  on public.bookings (total_amount)
  where status = 'VERIFIED'
    and payment_method = 'UPI'
    and round((total_amount - floor(total_amount)) * 100) between 1 and 99;
create index if not exists idx_paise_holds_base_expires on public.paise_holds(base_rupees, expires_at);
create index if not exists idx_paise_holds_amount_expires on public.paise_holds(total_amount, expires_at);
create index if not exists idx_tickets_user_id on public.tickets(user_id);
create index if not exists idx_tickets_booking_id on public.tickets(booking_id);
create index if not exists idx_tickets_status on public.tickets(status);
create index if not exists idx_tickets_email on public.tickets(lower(email));
create index if not exists idx_tickets_barcode on public.tickets(upper(barcode_payload));
create index if not exists idx_tickets_verified_unsent_email
  on public.tickets(status, id)
  where status = 'VERIFIED' and email_sent_at is null;

-- 3. Explicit Data API Grants
grant usage on schema public to anon, authenticated, service_role;
grant select on public.settings to anon, authenticated;
grant insert, update, delete on public.settings to authenticated;
grant select, insert, update, delete on public.settings to service_role;

grant select, insert, update, delete on public.bookings to authenticated, service_role;
grant select, insert, update, delete on public.tickets to authenticated, service_role;
grant select, insert on public.audit_logs to authenticated;
grant select, insert, update, delete on public.audit_logs to service_role;
grant select, insert, update, delete on public.private_config to service_role;
grant select, delete on public.paise_holds to authenticated;
grant select, insert, update, delete on public.paise_holds to service_role;
grant usage, select on all sequences in schema public to authenticated, service_role;

-- 4. Enable Row-Level Security on EVERY public table
alter table public.settings enable row level security;
alter table public.bookings enable row level security;
alter table public.tickets enable row level security;
alter table public.audit_logs enable row level security;
alter table public.private_config enable row level security;
alter table public.paise_holds enable row level security;

-- Helper inline check used in policies:
-- Admin is strictly Google-verified email tedxcsacademy@gmail.com

-- SETTINGS POLICIES
drop policy if exists "settings_public_read" on public.settings;
create policy "settings_public_read"
on public.settings for select
to anon, authenticated
using (true);

drop policy if exists "settings_admin_insert" on public.settings;
create policy "settings_admin_insert"
on public.settings for insert
to authenticated
with check (
  lower(coalesce((select auth.jwt()) ->> 'email', '')) = 'tedxcsacademy@gmail.com'
);

drop policy if exists "settings_admin_update" on public.settings;
create policy "settings_admin_update"
on public.settings for update
to authenticated
using (
  lower(coalesce((select auth.jwt()) ->> 'email', '')) = 'tedxcsacademy@gmail.com'
)
with check (
  lower(coalesce((select auth.jwt()) ->> 'email', '')) = 'tedxcsacademy@gmail.com'
);

drop policy if exists "settings_admin_delete" on public.settings;
create policy "settings_admin_delete"
on public.settings for delete
to authenticated
using (
  lower(coalesce((select auth.jwt()) ->> 'email', '')) = 'tedxcsacademy@gmail.com'
);

-- BOOKINGS POLICIES
drop policy if exists "bookings_select_owner_or_admin" on public.bookings;
create policy "bookings_select_owner_or_admin"
on public.bookings for select
to authenticated
using (
  (select auth.uid()) = user_id
  or lower(primary_email) = lower(coalesce((select auth.jwt()) ->> 'email', ''))
  or lower(coalesce((select auth.jwt()) ->> 'email', '')) = 'tedxcsacademy@gmail.com'
);

drop policy if exists "bookings_insert_owner" on public.bookings;
create policy "bookings_insert_owner"
on public.bookings for insert
to authenticated
with check (
  (select auth.uid()) = user_id
  and status = 'PENDING_VERIFICATION'
);

drop policy if exists "bookings_update_admin_only" on public.bookings;
create policy "bookings_update_admin_only"
on public.bookings for update
to authenticated
using (
  lower(coalesce((select auth.jwt()) ->> 'email', '')) = 'tedxcsacademy@gmail.com'
)
with check (
  lower(coalesce((select auth.jwt()) ->> 'email', '')) = 'tedxcsacademy@gmail.com'
);

drop policy if exists "bookings_delete_admin_only" on public.bookings;
create policy "bookings_delete_admin_only"
on public.bookings for delete
to authenticated
using (
  lower(coalesce((select auth.jwt()) ->> 'email', '')) = 'tedxcsacademy@gmail.com'
);

-- TICKETS POLICIES
drop policy if exists "tickets_select_owner_or_admin" on public.tickets;
create policy "tickets_select_owner_or_admin"
on public.tickets for select
to authenticated
using (
  (select auth.uid()) = user_id
  or lower(email) = lower(coalesce((select auth.jwt()) ->> 'email', ''))
  or lower(coalesce((select auth.jwt()) ->> 'email', '')) = 'tedxcsacademy@gmail.com'
);

drop policy if exists "tickets_insert_owner" on public.tickets;
create policy "tickets_insert_owner"
on public.tickets for insert
to authenticated
with check (
  (select auth.uid()) = user_id
  and status = 'PENDING_VERIFICATION'
  and checked_in = false
);

drop policy if exists "tickets_update_admin_only" on public.tickets;
create policy "tickets_update_admin_only"
on public.tickets for update
to authenticated
using (
  lower(coalesce((select auth.jwt()) ->> 'email', '')) = 'tedxcsacademy@gmail.com'
)
with check (
  lower(coalesce((select auth.jwt()) ->> 'email', '')) = 'tedxcsacademy@gmail.com'
);

drop policy if exists "tickets_delete_admin_only" on public.tickets;
create policy "tickets_delete_admin_only"
on public.tickets for delete
to authenticated
using (
  lower(coalesce((select auth.jwt()) ->> 'email', '')) = 'tedxcsacademy@gmail.com'
);

-- AUDIT LOGS POLICIES
drop policy if exists "audit_insert_auth" on public.audit_logs;
create policy "audit_insert_auth"
on public.audit_logs for insert
to authenticated
with check (true);

drop policy if exists "audit_select_admin_only" on public.audit_logs;
create policy "audit_select_admin_only"
on public.audit_logs for select
to authenticated
using (
  lower(coalesce((select auth.jwt()) ->> 'email', '')) = 'tedxcsacademy@gmail.com'
);

-- PAISE_HOLDS POLICIES (users can only see/release their own checkout hold)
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

-- 5. Public Seat Count & Collision-Free Unique Paise RPCs (exposes counts/offsets only, never PII)
create or replace function public.get_tier_counts()
returns table(tier_id text, booked_count bigint)
language sql
security definer
set search_path = public
as $$
  select t.tier_id, count(*)::bigint as booked_count
  from public.tickets t
  where t.status in ('PENDING_VERIFICATION', 'VERIFIED')
    and coalesce(t.tier_id, '') not in ('lunch-coupon', 'snack-coupon', 'hostel-pass')
    and coalesce(upper(t.ticket_id), '') not like 'TEDXLUNCH%'
    and coalesce(upper(t.ticket_id), '') not like 'TEDXSNACK%'
    and coalesce(upper(t.booking_ref), '') not like 'TEDX-LN-%'
    and coalesce(upper(t.booking_ref), '') not like 'TEDX-SN-%'
    and coalesce(upper(t.booking_ref), '') not like 'TEDX-HS-%'
  group by t.tier_id;
$$;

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

  -- Serialize allocations for the same base amount to prevent race conditions
  perform pg_advisory_xact_lock(7100000 + v_base);

  -- Clear expired checkout holds (unpaid abandoned checkouts release their paise automatically)
  delete from public.paise_holds h where h.expires_at <= now();

  -- If user switched to a different base amount, release their previous hold immediately
  delete from public.paise_holds h
  where h.user_id = v_uid
    and h.base_rupees not between v_base and v_base + 5;

  -- Check if user already holds a paise for this base amount or passed a preferred one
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
            expires_at = case
              when paise_holds.base_rupees = excluded.base_rupees
                and paise_holds.paise = excluded.paise
                and paise_holds.expires_at > now()
              then paise_holds.expires_at
              else excluded.expires_at
            end,
            updated_at = now();

      return query select v_candidate_amt, v_candidate_base, v_candidate_paise,
        coalesce((select h.expires_at from public.paise_holds h where h.user_id = v_uid), v_expires);
      return;
    end if;
  end if;

  -- Allocate a random free paise (1..99), spilling +1 rupee only if all 99 slots on base are active/verified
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
grant execute on function public.get_tier_counts() to anon, authenticated;
revoke all on function public.claim_unique_paise(numeric, integer, integer) from public;
grant execute on function public.claim_unique_paise(numeric, integer, integer) to authenticated;
revoke all on function public.release_paise_hold() from public;
grant execute on function public.release_paise_hold() to authenticated;

-- Admin-only directory of everyone who signed in with Google (reads auth.users + booking stats)
create or replace function public.admin_get_google_users()
returns table(
  user_id uuid,
  email text,
  full_name text,
  avatar_url text,
  provider text,
  created_at timestamptz,
  last_sign_in_at timestamptz,
  bookings_count bigint,
  verified_bookings bigint,
  pending_bookings bigint,
  active_tickets bigint,
  active_hold_amount numeric
)
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  if lower(coalesce((select auth.jwt()) ->> 'email', '')) <> 'tedxcsacademy@gmail.com' then
    raise exception 'Admin access required.';
  end if;

  return query
  select
    u.id as user_id,
    u.email::text as email,
    coalesce(u.raw_user_meta_data ->> 'full_name', u.raw_user_meta_data ->> 'name', '')::text as full_name,
    coalesce(u.raw_user_meta_data ->> 'avatar_url', u.raw_user_meta_data ->> 'picture', '')::text as avatar_url,
    coalesce(u.raw_app_meta_data ->> 'provider', 'google')::text as provider,
    u.created_at,
    u.last_sign_in_at,
    (
      select count(*)::bigint from public.bookings b
      where lower(coalesce(b.primary_email, '')) = lower(coalesce(u.email, ''))
         or (
           b.user_id = u.id
           and coalesce(upper(b.payment_method), '') not in ('SCEENE', 'HOSTEL_BULK')
           and coalesce(upper(b.booking_ref), '') not like 'TEDX-SC-%'
           and coalesce(upper(b.booking_ref), '') not like 'SC-%'
           and coalesce(upper(b.booking_ref), '') not like 'TEDX-HS-%'
         )
    ) as bookings_count,
    (
      select count(*)::bigint from public.bookings b
      where b.status = 'VERIFIED'
        and (
          lower(coalesce(b.primary_email, '')) = lower(coalesce(u.email, ''))
          or (
            b.user_id = u.id
            and coalesce(upper(b.payment_method), '') not in ('SCEENE', 'HOSTEL_BULK')
            and coalesce(upper(b.booking_ref), '') not like 'TEDX-SC-%'
            and coalesce(upper(b.booking_ref), '') not like 'SC-%'
            and coalesce(upper(b.booking_ref), '') not like 'TEDX-HS-%'
          )
        )
    ) as verified_bookings,
    (
      select count(*)::bigint from public.bookings b
      where b.status = 'PENDING_VERIFICATION'
        and (
          lower(coalesce(b.primary_email, '')) = lower(coalesce(u.email, ''))
          or (
            b.user_id = u.id
            and coalesce(upper(b.payment_method), '') not in ('SCEENE', 'HOSTEL_BULK')
            and coalesce(upper(b.booking_ref), '') not like 'TEDX-SC-%'
            and coalesce(upper(b.booking_ref), '') not like 'SC-%'
            and coalesce(upper(b.booking_ref), '') not like 'TEDX-HS-%'
          )
        )
    ) as pending_bookings,
    (
      select count(*)::bigint from public.tickets t
      where t.status in ('PENDING_VERIFICATION', 'VERIFIED')
        and (
          lower(coalesce(t.email, '')) = lower(coalesce(u.email, ''))
          or (
            t.user_id = u.id
            and coalesce(upper(t.booking_ref), '') not like 'TEDX-SC-%'
            and coalesce(upper(t.booking_ref), '') not like 'SC-%'
            and coalesce(upper(t.booking_ref), '') not like 'TEDX-HS-%'
            and lower(coalesce(t.referral_source, '')) not like '%sceene%'
            and lower(coalesce(t.referral_source, '')) not like '%hostel%'
          )
        )
    ) as active_tickets,
    case when h.expires_at > now() then h.total_amount else null::numeric end as active_hold_amount
  from auth.users u
  left join public.paise_holds h on h.user_id = u.id
  where u.deleted_at is null
  order by coalesce(u.last_sign_in_at, u.created_at) desc;
end;
$$;

revoke all on function public.admin_get_google_users() from public, anon;
grant execute on function public.admin_get_google_users() to authenticated;

create or replace function public.get_my_verified_tickets()
returns table (
  id bigint,
  ticket_id text,
  full_name text,
  tier_name text,
  booking_ref text,
  email text
)
language sql
security definer
set search_path = public
as $$
  select t.id, t.ticket_id, t.full_name, t.tier_name, t.booking_ref, t.email
  from public.tickets t
  where t.status = 'VERIFIED'
    and (
      t.user_id = auth.uid()
      or (
        coalesce(auth.jwt() ->> 'email', '') <> ''
        and lower(t.email) = lower(auth.jwt() ->> 'email')
      )
    )
  order by t.created_at desc;
$$;

revoke all on function public.get_my_verified_tickets() from public;
grant execute on function public.get_my_verified_tickets() to authenticated, service_role;

-- 6. Storage Bucket for Payment Screenshots & Bank QR Code
insert into storage.buckets (id, name, public)
values ('tedx-media', 'tedx-media', true)
on conflict (id) do update set public = true;

drop policy if exists "tedx_media_public_read" on storage.objects;
create policy "tedx_media_public_read"
on storage.objects for select
to anon, authenticated
using (bucket_id = 'tedx-media');

drop policy if exists "tedx_media_user_upload_proof" on storage.objects;
create policy "tedx_media_user_upload_proof"
on storage.objects for insert
to authenticated
with check (
  bucket_id = 'tedx-media'
  and (
    (storage.foldername(name))[1] = 'screenshots'
    and (storage.foldername(name))[2] = (select auth.uid())::text
  )
);

drop policy if exists "tedx_media_admin_all" on storage.objects;
create policy "tedx_media_admin_all"
on storage.objects for all
to authenticated
using (
  bucket_id = 'tedx-media'
  and lower(coalesce((select auth.jwt()) ->> 'email', '')) = 'tedxcsacademy@gmail.com'
)
with check (
  bucket_id = 'tedx-media'
  and lower(coalesce((select auth.jwt()) ->> 'email', '')) = 'tedxcsacademy@gmail.com'
);

-- 7. Seed Initial Event, Bank, Tiers & Outroom Settings
insert into public.settings (key, value)
values
(
  'event',
  '{
    "brandMain": "TED",
    "brandSup": "x",
    "chapterLine1": "CS Academy",
    "chapterLine2": "Coimbatore",
    "chapterYouth": "Youth",
    "themeTitle": "What If?",
    "themeSubtitle": "The questions that change everything",
    "dateDisplay": "Friday, December 18, 2026",
    "dateISO": "2026-12-18",
    "timeDisplay": "08:30 AM – 01:30 PM IST",
    "gatesOpen": "08:15 AM IST",
    "venueName": "CS Hall, CS Academy Coimbatore",
    "venueAddress": "Kovaipudur, Coimbatore, Tamil Nadu 641042",
    "venueMapUrl": "https://share.google/V2NxaaXZuupWZ4OjQ",
    "contactEmail": "tedxcsacademy@gmail.com",
    "contactPhone": "+91 96119 82418",
    "totalCapacity": 100,
    "requireManualVerification": true,
    "disclaimer": "This independent TEDxYouth event is operated under license from TED."
  }'::jsonb
),
(
  'bank',
  '{
    "accountName": "TEDx CS Academy Coimbatore Youth",
    "bankName": "",
    "accountNumber": "",
    "ifsc": "",
    "branch": "",
    "upiId": "kratheesh2021-1@okaxis",
    "customQrPath": "",
    "instructions": "Copy the Exact Amount (including the unique paise) and scan the QR code or open Google Pay / any UPI app. Entering the exact paise verifies your booking automatically — UTR entry is optional."
  }'::jsonb
),
(
  'tiers',
  '[
    {
      "id": "early-bird",
      "name": "Early Bird Pass",
      "badge": "EARLY BIRD • SAVE ₹200",
      "price": 1199,
      "originalPrice": 1399,
      "quota": 100,
      "saleStart": "2026-12-06T00:00:00+05:30",
      "saleEnd": "2026-12-12T23:59:59+05:30",
      "windowLabel": "Dec 6 – Dec 12",
      "seatZone": "CS Hall Main Arena",
      "description": "Early Bird access open Dec 6 – Dec 12, 2026. Save ₹200 off the regular ₹1,399 pass.",
      "perks": [
        "Full-day access to all TEDx talks & live performances",
        "Scannable barcode E-Ticket & gate entry",
        "Refreshments & lunch included"
      ],
      "active": true
    },
    {
      "id": "standard",
      "name": "Standard Pass",
      "badge": "REGULAR PASS",
      "price": 1399,
      "originalPrice": null,
      "quota": 100,
      "saleStart": "2026-12-13T00:00:00+05:30",
      "saleEnd": "2026-12-17T23:59:59+05:30",
      "windowLabel": "Dec 13 – Dec 17",
      "seatZone": "CS Hall Main Arena",
      "description": "Regular admission pass open Dec 13 – Dec 17, 2026 at CS Hall.",
      "perks": [
        "Full-day access to all TEDx talks & live performances",
        "Scannable barcode E-Ticket & gate entry",
        "Refreshments & lunch included"
      ],
      "active": true
    }
  ]'::jsonb
),
(
  'outroom',
  '{
    "enabled": false,
    "eventUrl": "",
    "embedMode": "both",
    "autoVerifyWebhook": true
  }'::jsonb
)
on conflict (key) do nothing;
