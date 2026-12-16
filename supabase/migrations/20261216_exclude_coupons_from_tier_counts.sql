-- Migration: Exclude Lunch Coupons, Snack Coupons, and Hostel Bulk passes from public Early Bird / Standard pass quota counts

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
