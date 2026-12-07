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
  with bk as (
    select
      b.user_id,
      count(*)::bigint as bookings_count,
      count(*) filter (where b.status = 'VERIFIED')::bigint as verified_bookings,
      count(*) filter (where b.status = 'PENDING_VERIFICATION')::bigint as pending_bookings
    from public.bookings b
    group by b.user_id
  ),
  tk as (
    select
      t.user_id,
      count(*) filter (where t.status in ('PENDING_VERIFICATION', 'VERIFIED'))::bigint as active_tickets
    from public.tickets t
    group by t.user_id
  )
  select
    u.id as user_id,
    u.email::text as email,
    coalesce(u.raw_user_meta_data ->> 'full_name', u.raw_user_meta_data ->> 'name', '')::text as full_name,
    coalesce(u.raw_user_meta_data ->> 'avatar_url', u.raw_user_meta_data ->> 'picture', '')::text as avatar_url,
    coalesce(u.raw_app_meta_data ->> 'provider', 'google')::text as provider,
    u.created_at,
    u.last_sign_in_at,
    coalesce(bk.bookings_count, 0)::bigint as bookings_count,
    coalesce(bk.verified_bookings, 0)::bigint as verified_bookings,
    coalesce(bk.pending_bookings, 0)::bigint as pending_bookings,
    coalesce(tk.active_tickets, 0)::bigint as active_tickets,
    case when h.expires_at > now() then h.total_amount else null::numeric end as active_hold_amount
  from auth.users u
  left join bk on bk.user_id = u.id
  left join tk on tk.user_id = u.id
  left join public.paise_holds h on h.user_id = u.id
  where u.deleted_at is null
  order by coalesce(u.last_sign_in_at, u.created_at) desc;
end;
$$;

revoke all on function public.admin_get_google_users() from public, anon;
grant execute on function public.admin_get_google_users() to authenticated;
