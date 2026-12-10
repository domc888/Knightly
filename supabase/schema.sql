-- KNIGHTLY CHESS: run this entire file in Supabase → SQL Editor.
-- This creates the social/game tables, Row Level Security policies and Realtime publication.

create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text not null unique check (username ~ '^[a-z0-9_]{3,20}$'),
  display_name text not null default 'Player',
  avatar_url text,
  rating integer not null default 1200,
  games_played integer not null default 0,
  win_rate numeric(5,2) not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.friendships (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null references public.profiles(id) on delete cascade,
  addressee_id uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint friendships_not_self check (requester_id <> addressee_id),
  constraint friendships_one_pair unique (requester_id, addressee_id)
);

create table if not exists public.games (
  id uuid primary key default gen_random_uuid(),
  white_player uuid not null references public.profiles(id) on delete cascade,
  black_player uuid not null references public.profiles(id) on delete cascade,
  fen text not null,
  pgn text not null default '',
  status text not null default 'waiting' check (status in ('waiting', 'active', 'finished', 'abandoned')),
  result text check (result in ('1-0', '0-1', '1/2-1/2')),
  time_control text not null default '10+0',
  is_public boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint games_two_players check (white_player <> black_player)
);

create table if not exists public.challenges (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references public.profiles(id) on delete cascade,
  recipient_id uuid not null references public.profiles(id) on delete cascade,
  game_id uuid not null references public.games(id) on delete cascade,
  time_control text not null default '10+0',
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined', 'expired')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint challenges_not_self check (sender_id <> recipient_id),
  constraint challenges_one_pending_game unique (game_id)
);

create table if not exists public.game_moves (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.games(id) on delete cascade,
  ply integer not null check (ply > 0),
  player_id uuid not null references public.profiles(id) on delete cascade,
  san text not null,
  uci text not null,
  fen_after text not null,
  created_at timestamptz not null default now(),
  constraint game_moves_unique_ply unique (game_id, ply)
);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references public.profiles(id) on delete cascade,
  recipient_id uuid not null references public.profiles(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 1000),
  created_at timestamptz not null default now(),
  constraint messages_not_self check (sender_id <> recipient_id)
);

create index if not exists friendships_addressee_status_idx on public.friendships(addressee_id, status);
create index if not exists friendships_requester_status_idx on public.friendships(requester_id, status);
create index if not exists games_status_updated_idx on public.games(status, updated_at desc);
create index if not exists games_white_player_idx on public.games(white_player);
create index if not exists games_black_player_idx on public.games(black_player);
create index if not exists challenges_recipient_status_idx on public.challenges(recipient_id, status);
create index if not exists messages_conversation_idx on public.messages(sender_id, recipient_id, created_at);

-- Automatically create a public profile for every new authenticated account.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  base_name text;
  safe_name text;
begin
  base_name := lower(regexp_replace(coalesce(new.raw_user_meta_data ->> 'username', split_part(coalesce(new.email, 'player'), '@', 1)), '[^a-zA-Z0-9_]', '', 'g'));
  if char_length(base_name) < 3 then base_name := 'player'; end if;
  safe_name := left(base_name, 20);
  if exists (select 1 from public.profiles where username = safe_name) then
    safe_name := left(base_name, 14) || '_' || left(replace(new.id::text, '-', ''), 5);
  end if;

  insert into public.profiles (id, username, display_name)
  values (
    new.id,
    safe_name,
    coalesce(nullif(new.raw_user_meta_data ->> 'display_name', ''), safe_name)
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created_knightly on auth.users;
create trigger on_auth_user_created_knightly
after insert on auth.users
for each row execute procedure public.handle_new_user();

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists profiles_set_updated_at on public.profiles;
create trigger profiles_set_updated_at before update on public.profiles for each row execute procedure public.set_updated_at();
drop trigger if exists friendships_set_updated_at on public.friendships;
create trigger friendships_set_updated_at before update on public.friendships for each row execute procedure public.set_updated_at();
drop trigger if exists challenges_set_updated_at on public.challenges;
create trigger challenges_set_updated_at before update on public.challenges for each row execute procedure public.set_updated_at();
drop trigger if exists games_set_updated_at on public.games;
create trigger games_set_updated_at before update on public.games for each row execute procedure public.set_updated_at();

-- Row Level Security
alter table public.profiles enable row level security;
alter table public.friendships enable row level security;
alter table public.games enable row level security;
alter table public.challenges enable row level security;
alter table public.game_moves enable row level security;
alter table public.messages enable row level security;

-- Profiles expose only public chess profile fields. Do not store private account data here.
drop policy if exists "Profiles are visible" on public.profiles;
create policy "Profiles are visible" on public.profiles for select to anon, authenticated using (true);
drop policy if exists "Players update their own profile" on public.profiles;
create policy "Players update their own profile" on public.profiles for update to authenticated using (auth.uid() = id) with check (auth.uid() = id);

-- Friend requests and accepted friendships are visible only to their two participants.
drop policy if exists "Friendships visible to participants" on public.friendships;
create policy "Friendships visible to participants" on public.friendships for select to authenticated using (auth.uid() = requester_id or auth.uid() = addressee_id);
drop policy if exists "Players send friend requests" on public.friendships;
create policy "Players send friend requests" on public.friendships for insert to authenticated with check (auth.uid() = requester_id and requester_id <> addressee_id);
drop policy if exists "Participants respond to requests" on public.friendships;
create policy "Participants respond to requests" on public.friendships for update to authenticated using (auth.uid() = addressee_id and status = 'pending') with check (auth.uid() = addressee_id and status in ('accepted', 'declined'));
drop policy if exists "Requesters cancel requests" on public.friendships;
create policy "Requesters cancel requests" on public.friendships for delete to authenticated using (auth.uid() = requester_id);

-- Public games can be spectated. Private and in-progress game data is visible to players.
drop policy if exists "Public games or participants can read" on public.games;
create policy "Public games or participants can read" on public.games for select to authenticated using (is_public = true or auth.uid() = white_player or auth.uid() = black_player);
drop policy if exists "Players create their games" on public.games;
create policy "Players create their games" on public.games for insert to authenticated with check (auth.uid() = white_player or auth.uid() = black_player);
drop policy if exists "Players update their games" on public.games;
create policy "Players update their games" on public.games for update to authenticated using (auth.uid() = white_player or auth.uid() = black_player) with check (auth.uid() = white_player or auth.uid() = black_player);
drop policy if exists "White player can remove waiting game" on public.games;
create policy "White player can remove waiting game" on public.games for delete to authenticated using (auth.uid() = white_player and status = 'waiting');

-- Challenge recipients can accept or decline; senders can view their invitations.
drop policy if exists "Challenge participants can read" on public.challenges;
create policy "Challenge participants can read" on public.challenges for select to authenticated using (auth.uid() = sender_id or auth.uid() = recipient_id);
drop policy if exists "Players create challenges" on public.challenges;
create policy "Players create challenges" on public.challenges for insert to authenticated with check (
  auth.uid() = sender_id and exists (
    select 1 from public.friendships f
    where f.status = 'accepted'
      and ((f.requester_id = sender_id and f.addressee_id = recipient_id)
        or (f.requester_id = recipient_id and f.addressee_id = sender_id))
  )
);
drop policy if exists "Challenge participants can respond" on public.challenges;
create policy "Challenge participants can respond" on public.challenges for update to authenticated using (auth.uid() = recipient_id and status = 'pending') with check (auth.uid() = recipient_id and status in ('accepted', 'declined'));

-- Move history follows the same access rules as its parent game.
drop policy if exists "Game participants and spectators read moves" on public.game_moves;
create policy "Game participants and spectators read moves" on public.game_moves for select to authenticated using (
  exists (select 1 from public.games g where g.id = game_id and (g.is_public = true or auth.uid() = g.white_player or auth.uid() = g.black_player))
);
drop policy if exists "Players add moves to their games" on public.game_moves;
create policy "Players add moves to their games" on public.game_moves for insert to authenticated with check (
  auth.uid() = player_id and exists (select 1 from public.games g where g.id = game_id and (auth.uid() = g.white_player or auth.uid() = g.black_player))
);
-- Direct messages are private and limited to accepted friends.
drop policy if exists "Message participants can read" on public.messages;
create policy "Message participants can read" on public.messages for select to authenticated using (auth.uid() = sender_id or auth.uid() = recipient_id);
drop policy if exists "Friends can send direct messages" on public.messages;
create policy "Friends can send direct messages" on public.messages for insert to authenticated with check (
  auth.uid() = sender_id and exists (
    select 1 from public.friendships f
    where f.status = 'accepted'
      and ((f.requester_id = sender_id and f.addressee_id = recipient_id)
        or (f.requester_id = recipient_id and f.addressee_id = sender_id))
  )
);

-- Enable Realtime for the tables the client subscribes to.
do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'games') then
    alter publication supabase_realtime add table public.games;
  end if;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'friendships') then
    alter publication supabase_realtime add table public.friendships;
  end if;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'challenges') then
    alter publication supabase_realtime add table public.challenges;
  end if;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'messages') then
    alter publication supabase_realtime add table public.messages;
  end if;
end;
$$;

-- Explicit grants; RLS policies above still control which rows each role can access.
grant usage on schema public to anon, authenticated;
grant select on public.profiles to anon, authenticated;
revoke update on public.profiles from authenticated;
grant update (display_name, avatar_url) on public.profiles to authenticated;
grant select, insert, update, delete on public.friendships to authenticated;
revoke update on public.friendships from authenticated;
grant update (status, updated_at) on public.friendships to authenticated;
grant select, insert, update, delete on public.games to authenticated;
revoke update on public.games from authenticated;
grant update (fen, pgn, status, result, updated_at) on public.games to authenticated;
grant select, insert, update on public.challenges to authenticated;
revoke update on public.challenges from authenticated;
grant update (status, updated_at) on public.challenges to authenticated;
grant select, insert on public.game_moves to authenticated;
grant select, insert on public.messages to authenticated;
