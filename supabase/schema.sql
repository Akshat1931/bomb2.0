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
