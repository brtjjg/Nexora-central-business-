-- Run this in the Supabase SQL Editor for the Nexora Central Business project.
create table if not exists public.newsletter_subscribers (
    id uuid primary key default gen_random_uuid(),
    email text not null unique,
    status text not null default 'active' check (status in ('active', 'unsubscribed')),
    consent boolean not null default false,
    consent_at timestamptz,
    subscribed_at timestamptz not null default now(),
    unsubscribed_at timestamptz,
    source text not null default 'website',
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create index if not exists newsletter_subscribers_status_idx
    on public.newsletter_subscribers (status);

-- Keep the table private. The Express API accesses it using the server-side
-- SUPABASE_SERVICE_KEY; never expose that key in the website frontend.
alter table public.newsletter_subscribers enable row level security;
revoke all on public.newsletter_subscribers from anon, authenticated;
