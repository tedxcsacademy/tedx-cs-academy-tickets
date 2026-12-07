-- =============================================================================
-- Migration: Track E-Ticket confirmation email delivery on public.tickets
-- Project: TEDx CS Academy Coimbatore (zsidmjgtxsfxbfaciizf)
-- =============================================================================

alter table public.tickets
  add column if not exists email_sent_at timestamptz;

alter table public.tickets
  add column if not exists email_sent_to text;

create index if not exists idx_tickets_verified_unsent_email
  on public.tickets (status, id)
  where status = 'VERIFIED' and email_sent_at is null;
