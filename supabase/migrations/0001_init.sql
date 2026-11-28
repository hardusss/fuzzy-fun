-- fuzzy.fun: tables, row level security, leaderboard view, audio bucket.
-- The server uses the service role and is the only writer. The app only reads.

-- ---------- profiles ----------

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  handle text not null,            -- stored without '@'
  is_guest boolean not null default false,
  wallet text,
  created_at timestamptz not null default now()
);

-- Handle from the X account, else guest_xxxx.
create or replace function public.profile_handle(meta jsonb)
returns text
language sql
set search_path = ''
as $$
  select coalesce(
    nullif(ltrim(trim(coalesce(meta ->> 'user_name', meta ->> 'preferred_username', '')), '@'), ''),
    'guest_' || substr(md5(gen_random_uuid()::text), 1, 4)
  );
$$;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, handle, is_guest)
  values (new.id, public.profile_handle(new.raw_user_meta_data), coalesce(new.is_anonymous, false))
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- A guest who later links X stops being a guest and gets the X handle.
create or replace function public.handle_user_upgraded()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.profiles
  set is_guest = false,
      handle = coalesce(
        nullif(ltrim(trim(coalesce(new.raw_user_meta_data ->> 'user_name', new.raw_user_meta_data ->> 'preferred_username', '')), '@'), ''),
        handle
      )
  where id = new.id;
  return new;
end;
$$;

create trigger on_auth_user_upgraded
  after update of is_anonymous on auth.users
  for each row
  when (old.is_anonymous is true and new.is_anonymous is not true)
  execute function public.handle_user_upgraded();

-- ---------- games ----------

create table public.games (
  id uuid primary key default gen_random_uuid(),
  status text not null default 'scheduled'
    check (status in ('scheduled', 'live', 'finished', 'cancelled')),
  starts_at timestamptz not null,
  entry_lamports bigint not null check (entry_lamports > 0),
  pot_lamports bigint not null default 0,
  players_count integer not null default 0,
  total_questions integer not null check (total_questions > 0),
  seconds_per_question integer not null check (seconds_per_question > 0),
  chain_ref text not null,          -- whatever the chain adapter needs to find the game
  settle_signature text,            -- payout or refund transaction
  winners_count integer not null default 0,
  payout_lamports bigint not null default 0,
  refunded boolean not null default false,
  finished_event jsonb,             -- the FinishedEvent that was broadcast
  intro_audio_url text,
  created_at timestamptz not null default now()
);

create index games_status_starts_at on public.games (status, starts_at);

-- ---------- players ----------

create table public.players (
  game_id uuid not null references public.games (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  wallet text not null,
  join_signature text not null unique,
  -- join signatures this user already used in this game and was refunded for
  prior_signatures text[] not null default '{}',
  status text not null default 'in' check (status in ('in', 'out', 'left', 'winner')),
  out_question integer,
  out_reason text check (out_reason in ('wrong', 'slow')),
  joined_at timestamptz not null default now(),
  primary key (game_id, user_id)
);

-- One wallet plays a game once (a row of someone who left does not count).
create unique index players_game_wallet on public.players (game_id, wallet) where status <> 'left';
create index players_user on public.players (user_id);

-- ---------- questions (server only) ----------

create table public.questions (
  game_id uuid not null references public.games (id) on delete cascade,
  n integer not null check (n >= 1),
  text text not null,
  options jsonb not null,           -- array of 4 strings
  correct integer not null check (correct between 0 and 3),
  topic text not null,
  explanation text not null,
  audio_url text,
  reveal_audio_url text,
  primary key (game_id, n)
);

-- ---------- answers (server only) ----------

create table public.answers (
  game_id uuid not null,
  n integer not null,
  user_id uuid not null references public.profiles (id) on delete cascade,
  choice integer not null check (choice between 0 and 3),
  answered_at timestamptz not null default now(),
  primary key (game_id, n, user_id),
  foreign key (game_id, n) references public.questions (game_id, n) on delete cascade
);

-- ---------- results ----------

create table public.results (
  game_id uuid not null references public.games (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  won_lamports bigint not null default 0,
  correct_count integer not null default 0,
  created_at timestamptz not null default now(),
  primary key (game_id, user_id)
);

create index results_user on public.results (user_id);
create index results_created_at on public.results (created_at);

-- ---------- row level security ----------
-- No insert/update/delete policies anywhere: only the service role (which bypasses RLS)
-- writes. questions and answers have no policies at all, so only the service role reads.

alter table public.profiles enable row level security;
alter table public.games enable row level security;
alter table public.players enable row level security;
alter table public.questions enable row level security;
alter table public.answers enable row level security;
alter table public.results enable row level security;

create policy "signed-in users read profiles" on public.profiles
  for select to authenticated using (true);
create policy "signed-in users read games" on public.games
  for select to authenticated using (true);
create policy "signed-in users read players" on public.players
  for select to authenticated using (true);
create policy "signed-in users read results" on public.results
  for select to authenticated using (true);

revoke all on public.profiles, public.games, public.players, public.questions,
  public.answers, public.results from anon, authenticated;
grant select on public.profiles, public.games, public.players, public.results to authenticated;

-- ---------- leaderboard ----------
-- One row per user who ever played. "Week" starts on Monday 00:00 UTC.
-- A win is a result with a payout.

create view public.leaderboard
with (security_invoker = true)
as
select
  r.user_id,
  p.handle,
  count(*) filter (where r.won_lamports > 0 and r.created_at >= date_trunc('week', now()))::integer as wins_week,
  coalesce(sum(r.won_lamports) filter (where r.created_at >= date_trunc('week', now())), 0)::bigint as won_lamports_week,
  count(*) filter (where r.won_lamports > 0)::integer as wins_all,
  coalesce(sum(r.won_lamports), 0)::bigint as won_lamports_all
from public.results r
join public.profiles p on p.id = r.user_id
group by r.user_id, p.handle;

revoke all on public.leaderboard from anon, authenticated;
grant select on public.leaderboard to authenticated;

-- ---------- storage ----------
-- Public bucket for the host's voice. The server uploads with the service role.

insert into storage.buckets (id, name, public)
values ('audio', 'audio', true)
on conflict (id) do nothing;
