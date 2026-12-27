-- Run once in Supabase Dashboard > SQL Editor before publishing the matching site changes.
-- Counts successful browser form submissions by broad acquisition category and Amsterdam day.
-- No name, contact detail, message, IP address or per-visitor identifier is stored here.
-- These client-side counts are directional and are not confirmed-booking records.

create table if not exists public.booking_conversion_counts (
  recorded_on date not null,
  source text not null check (source in (
    'google_search', 'other_search', 'social', 'paid_campaign',
    'referral', 'campaign', 'direct_unknown'
  )),
  request_count bigint not null default 0 check (request_count >= 0),
  primary key (recorded_on, source)
);

alter table public.booking_conversion_counts enable row level security;
revoke all on public.booking_conversion_counts from public, anon, authenticated;

create or replace function public.increment_booking_conversion(p_source text)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if p_source is null or p_source not in (
    'google_search', 'other_search', 'social', 'paid_campaign',
    'referral', 'campaign', 'direct_unknown'
  ) then
    raise exception 'Invalid source category';
  end if;

  insert into public.booking_conversion_counts (recorded_on, source, request_count)
  values ((now() at time zone 'Europe/Amsterdam')::date, p_source, 1)
  on conflict (recorded_on, source) do update
  set request_count = public.booking_conversion_counts.request_count + 1;
end;
$$;

create or replace function public.booking_conversion_stats()
returns table (source text, last_30 bigint, total bigint)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_booking_admin() then
    raise exception 'Not authorized';
  end if;

  return query
  select c.source,
    coalesce(sum(c.request_count) filter (where c.recorded_on >=
      (now() at time zone 'Europe/Amsterdam')::date - 29), 0)::bigint,
    sum(c.request_count)::bigint
  from public.booking_conversion_counts c
  group by c.source
  order by c.source;
end;
$$;

revoke all on function public.increment_booking_conversion(text) from public;
revoke all on function public.booking_conversion_stats() from public;
grant execute on function public.increment_booking_conversion(text) to anon, authenticated;
grant execute on function public.booking_conversion_stats() to authenticated;
