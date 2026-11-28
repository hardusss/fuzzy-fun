-- Accounts created before 0001_init.sql was applied have no row in `profiles`: the
-- trigger that makes one only fires for new sign-ups. Without that row a player cannot
-- join a game (players.user_id points at profiles). This creates the missing rows.
-- Safe to run more than once.

insert into public.profiles (id, handle, is_guest)
select u.id, public.profile_handle(u.raw_user_meta_data), coalesce(u.is_anonymous, false)
from auth.users u
on conflict (id) do nothing;
