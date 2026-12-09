-- =============================================================================
-- Launch waitlist: features each parent wants to explore, plus a demand view so
-- the team can see which features to build first. Requires 20261206000027.
-- Feature keys are validated by the backend (src/modules/waitlist/waitlist.schemas.ts).
-- =============================================================================

alter table public.launch_waitlist
  add column if not exists interested_features text[] not null default '{}';

-- Parents per feature, most wanted first:
--   select * from public.launch_waitlist_feature_demand;
create or replace view public.launch_waitlist_feature_demand
with (security_invoker = true) as
select
  feature,
  count(*)::int as parents,
  max(created_at) as latest_signup_at
from public.launch_waitlist, unnest(interested_features) as feature
group by feature
order by parents desc, feature;

comment on view public.launch_waitlist_feature_demand is
  'How many waitlist parents want each feature (backend / SQL editor only).';

revoke all on public.launch_waitlist_feature_demand from anon, authenticated;
