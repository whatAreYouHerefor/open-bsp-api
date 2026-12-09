create table public.teams_checkout_purchases (
  session_id text primary key,
  email text not null,
  organization_id uuid references public.organizations(id),
  email_sent_at timestamptz
);

alter table public.teams_checkout_purchases enable row level security;
revoke all on public.teams_checkout_purchases from anon, authenticated;
grant select, insert, update on public.teams_checkout_purchases to service_role;

create function public.claim_teams_purchase(p_session_id text, p_name text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  purchase public.teams_checkout_purchases;
  buyer_email text;
  workspace_id uuid;
begin
  select lower(email) into buyer_email from auth.users
  where id = auth.uid() and email_confirmed_at is not null;
  if buyer_email is null then
    raise exception 'A verified email is required';
  end if;

  select * into purchase from public.teams_checkout_purchases
  where session_id = p_session_id and email = buyer_email for update;
  if not found then
    raise exception 'No paid workspace found for this email';
  end if;
  if purchase.organization_id is not null then
    return purchase.organization_id;
  end if;
  if p_name is null or char_length(trim(p_name)) not between 1 and 120 then
    raise exception 'Enter a workspace name of 1 to 120 characters';
  end if;

  -- The existing organization trigger assigns the current user as owner.
  insert into public.organizations (name) values (trim(p_name))
  returning id into workspace_id;
  update public.teams_checkout_purchases set organization_id = workspace_id
  where session_id = p_session_id;
  return workspace_id;
end;
$$;

revoke all on function public.claim_teams_purchase(text, text) from public;
grant execute on function public.claim_teams_purchase(text, text) to authenticated;
