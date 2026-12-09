-- =============================================================================
-- Migration: Admin-only Google Sign-Ins directory RPC (reads auth.users safely)
-- Project: TEDx CS Academy Coimbatore (zsidmjgtxsfxbfaciizf)
-- =============================================================================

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
