-- Push notifications: one row per device that may be notified.
-- Written and read by the server only (service role); RLS is on with no policies.

create table public.push_tokens (
  token text primary key,             -- FCM registration token of one app install
  user_id uuid not null references auth.users (id) on delete cascade,
  platform text not null default 'android',
  updated_at timestamptz not null default now()
);

create index push_tokens_user_id_idx on public.push_tokens (user_id);

alter table public.push_tokens enable row level security;
