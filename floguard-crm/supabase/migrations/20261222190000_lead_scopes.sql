-- Job scope shown to accounts with the limited CRM view (server/lib/limited-view.js).
-- Written for people who may not know the customer: no names, addresses or contact details.
create table if not exists public.lead_scopes (
  lead_id    uuid primary key references public.leads (id) on delete cascade,
  scope      text not null check (char_length(scope) between 3 and 400),
  updated_at timestamptz not null default now()
);

alter table public.lead_scopes enable row level security;
revoke all on table public.lead_scopes from anon, authenticated;
grant select, insert, update, delete on table public.lead_scopes to service_role;

comment on table public.lead_scopes is
  'Job scope for the limited CRM view. Never put a name, address, phone or email here.';
