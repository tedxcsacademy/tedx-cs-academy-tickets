-- =============================================================================
-- Migration: Restore full service_role grants + get_my_verified_tickets() RPC
-- Fixes Postgres error 42501 ("permission denied for table bookings" / service_role)
-- =============================================================================

grant usage on schema public to anon, authenticated, service_role;

grant select, insert, update, delete on public.settings to service_role;
grant select, insert, update, delete on public.bookings to service_role;
grant select, insert, update, delete on public.tickets to service_role;
grant select, insert, update, delete on public.audit_logs to service_role;
grant select, insert, update, delete on public.private_config to service_role;
grant select, insert, update, delete on public.paise_holds to service_role;

grant usage, select on all sequences in schema public to authenticated, service_role;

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
      (
        coalesce(auth.jwt() ->> 'email', '') <> ''
        and lower(t.email) = lower(auth.jwt() ->> 'email')
      )
      or (
        t.user_id = auth.uid()
        and coalesce(upper(t.booking_ref), '') not like 'TEDX-SC-%'
        and coalesce(upper(t.booking_ref), '') not like 'SC-%'
        and coalesce(upper(t.booking_ref), '') not like 'TEDX-HS-%'
        and coalesce(upper(t.booking_ref), '') not like 'TEDX-LN-%'
        and coalesce(upper(t.ticket_id), '') not like 'TEDXLUNCH%'
        and lower(coalesce(t.referral_source, '')) not like '%sceene%'
        and lower(coalesce(t.referral_source, '')) not like '%hostel%'
        and lower(coalesce(t.referral_source, '')) not like '%lunch%'
      )
    )
  order by t.created_at desc;
$$;

revoke all on function public.get_my_verified_tickets() from public;
grant execute on function public.get_my_verified_tickets() to authenticated, service_role;
