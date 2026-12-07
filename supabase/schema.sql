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

-- 2. Indexes (FK + hot query filters)
create index if not exists idx_bookings_user_id on public.bookings(user_id);
create index if not exists idx_bookings_status on public.bookings(status);
create index if not exists idx_bookings_utr on public.bookings(lower(utr_number));
create index if not exists idx_tickets_user_id on public.tickets(user_id);
create index if not exists idx_tickets_booking_id on public.tickets(booking_id);
create index if not exists idx_tickets_status on public.tickets(status);
create index if not exists idx_tickets_email on public.tickets(lower(email));
create index if not exists idx_tickets_barcode on public.tickets(upper(barcode_payload));

-- 3. Explicit Data API Grants
grant usage on schema public to anon, authenticated;
grant select on public.settings to anon, authenticated;
grant insert, update, delete on public.settings to authenticated;

grant select, insert, update, delete on public.bookings to authenticated;
grant select, insert, update, delete on public.tickets to authenticated;
grant select, insert on public.audit_logs to authenticated;

-- 4. Enable Row-Level Security on EVERY public table
alter table public.settings enable row level security;
alter table public.bookings enable row level security;
alter table public.tickets enable row level security;
alter table public.audit_logs enable row level security;
alter table public.private_config enable row level security;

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
  group by t.tier_id;
$$;

create or replace function public.get_taken_paise(p_base_amount numeric)
returns integer[]
language sql
security definer
set search_path = public
as $$
  select coalesce(
    array_agg(distinct (round((b.total_amount - floor(b.total_amount)) * 100))::integer),
    '{}'::integer[]
  )
  from public.bookings b
  where b.status = 'PENDING_VERIFICATION'
    and floor(b.total_amount) = floor(p_base_amount)
    and b.created_at >= now() - interval '48 hours'
    and round((b.total_amount - floor(b.total_amount)) * 100) between 1 and 99;
$$;

grant execute on function public.get_taken_paise(numeric) to anon, authenticated;

grant execute on function public.get_tier_counts() to anon, authenticated;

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
    "timeDisplay": "09:00 AM – 01:30 PM IST",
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
    "instructions": "Scan the UPI QR code or tap Pay via UPI App to transfer the exact amount shown (including the unique paise). Those unique paise identify your booking automatically — UTR entry is optional."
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
