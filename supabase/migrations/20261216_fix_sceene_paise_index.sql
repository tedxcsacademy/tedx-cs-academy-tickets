-- Migration: Scope exact-paise uniqueness strictly to manual UPI bookings
-- Prevents Sceene / Hostel / Lunch Coupon orders with coupon/tax decimals from triggering 409 conflicts.

drop index if exists public.idx_bookings_unique_verified_paise;

create unique index if not exists idx_bookings_unique_verified_paise
  on public.bookings (total_amount)
  where status = 'VERIFIED'
    and payment_method = 'UPI'
    and round((total_amount - floor(total_amount)) * 100) between 1 and 99;
