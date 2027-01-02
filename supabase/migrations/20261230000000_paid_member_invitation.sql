-- The payment webhook provisions the organization before inviting the buyer.
alter table public.teams_checkout_purchases
  add column invitation_id uuid references public.invitations(id),
  add column invite_started_at timestamptz,
  add column invite_sent_at timestamptz;

revoke execute on function public.claim_teams_purchase(text, text) from authenticated;

create function public.prepare_teams_invitation(p_session_id text, p_owner_email text)
returns uuid language plpgsql security invoker set search_path = '' as $$
declare
  p public.teams_checkout_purchases;
  owner_user uuid;
  workspace uuid;
  owner_agent uuid;
  invite uuid;
begin
  select * into strict p from public.teams_checkout_purchases
    where session_id = p_session_id for update;
  if p.invitation_id is not null then return p.invitation_id; end if;
  if p.organization_id is not null then
    raise exception 'Existing workspace needs review before conversion';
  end if;
  select id into strict owner_user from auth.users
    where lower(email) = lower(p_owner_email) and email_confirmed_at is not null;
  if lower(p.email) = lower(p_owner_email) then
    raise exception 'Buyer and workspace owner must be distinct';
  end if;
  insert into public.organizations(name) values ('Teams · ' || p.email) returning id into workspace;
  insert into public.agents(organization_id,user_id,name,role)
    values(workspace,owner_user,'Conversia MX','owner') returning id into owner_agent;
  insert into public.invitations(organization_id,email,role,invited_by)
    values(workspace,p.email,'member',owner_agent) returning id into invite;
  update public.teams_checkout_purchases set organization_id=workspace, invitation_id=invite
    where session_id=p_session_id;
  return invite;
end;
$$;
-- Service role may execute the provisioner without direct access to auth.users.
alter function public.prepare_teams_invitation(text,text) security definer;
revoke all on function public.prepare_teams_invitation(text,text) from public, anon, authenticated;
grant execute on function public.prepare_teams_invitation(text,text) to service_role;
