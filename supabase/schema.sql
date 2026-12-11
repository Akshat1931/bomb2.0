-- Bomb 2.0 — Supabase Schema for Multiplayer Collaboration Rooms
-- Run this in your Supabase SQL Editor to enable cross-device real-time room persistence.

create table if not exists public.bomb_rooms (
  code text primary key,
  host_id text not null,
  locked boolean not null default false,
  closed boolean not null default false,
  version integer not null default 1,
  state jsonb not null default '{}'::jsonb,
  participants jsonb not null default '[]'::jsonb,
  activity jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists bomb_rooms_updated_idx on public.bomb_rooms (updated_at desc);

-- Bug Reports table (Viewable inside /admin)
create table if not exists public.bomb_reports (
  id text primary key,
  username text not null default 'Guest',
  discord_id text default '',
  module_id text default 'general',
  message text not null default '',
  screenshot text default '',
  page_url text default '',
  status text not null default 'open',
  created_at timestamptz not null default now()
);

create index if not exists bomb_reports_created_idx on public.bomb_reports (created_at desc);
