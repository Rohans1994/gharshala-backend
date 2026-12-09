-- =============================================================================
-- Launch waitlist: the parent's 6-digit PIN code (required by the sign-up form),
-- so the team can see where families are waiting and where to open the first
-- neighbourhood circles. Requires 20261206000027 and 20261207000028.
-- =============================================================================

alter table public.launch_waitlist
  add column if not exists pincode text
    constraint launch_waitlist_pincode_format check (pincode is null or pincode ~ '^[1-9][0-9]{5}$');

create index if not exists idx_launch_waitlist_pincode on public.launch_waitlist (pincode);

-- Families waiting per PIN code, busiest first:
--   select * from public.launch_waitlist_pincode_demand;
create or replace view public.launch_waitlist_pincode_demand
with (security_invoker = true) as
select
  pincode,
  count(*)::int as families,
  max(created_at) as latest_signup_at
from public.launch_waitlist
where pincode is not null
group by pincode
order by families desc, pincode;

comment on view public.launch_waitlist_pincode_demand is
  'How many waitlist families are waiting in each PIN code (backend / SQL editor only).';

revoke all on public.launch_waitlist_pincode_demand from anon, authenticated;
