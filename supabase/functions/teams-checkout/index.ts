import { createClient } from "@supabase/supabase-js";
import { notifyTeamsOwner } from "./notification.ts";
import { paidTeamsPurchase, verifyStripe } from "./stripe.ts";

Deno.serve(async (request) => {
  if (request.method !== "POST") return new Response(null, { status: 405 });
  const secret = Deno.env.get("TEAMS_STRIPE_WEBHOOK_SECRET");
  const paymentLink = Deno.env.get("TEAMS_STRIPE_PAYMENT_LINK_ID");
  const app = Deno.env.get("TEAMS_APP_URL");
  const mode = Deno.env.get("TEAMS_STRIPE_MODE");
  if (!secret || !paymentLink || !app || (mode !== "test" && mode !== "live")) {
    return new Response("Teams checkout is unconfigured", { status: 503 });
  }
  const body = await request.text();
  if (!await verifyStripe(body, request.headers.get("stripe-signature") ?? "", secret)) {
    return new Response("Invalid signature", { status: 400 });
  }
  const purchase = paidTeamsPurchase(JSON.parse(body), paymentLink, mode === "live");
  if (!purchase) return new Response(null, { status: 204 });

  const url = Deno.env.get("SUPABASE_URL")!;
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { error: insertError } = await admin.from("teams_checkout_purchases")
    .upsert(purchase, { onConflict: "session_id", ignoreDuplicates: true });
  if (insertError) return new Response("Could not record purchase", { status: 500 });
  const { data, error: lookupError } = await admin.from("teams_checkout_purchases")
    .select("email_sent_at,owner_alert_sent_at").eq("session_id", purchase.session_id).single();
  if (lookupError) return new Response("Could not find purchase", { status: 500 });
  if (!data) return new Response("Missing purchase", { status: 500 });
  const paid = purchase;
  const deliveryMode = mode;

  async function sendBuyerLink() {
    if (data?.email_sent_at) return true;
    const redirect = new URL("/settings/organization/new", app);
    redirect.searchParams.set("purchase", paid.session_id);
    const auth = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { error } = await auth.auth.signInWithOtp({
      email: paid.email,
      options: { emailRedirectTo: redirect.toString(), shouldCreateUser: true },
    });
    if (error) return false;
    const { error: sentError } = await admin.from("teams_checkout_purchases")
      .update({ email_sent_at: new Date().toISOString() }).eq("session_id", paid.session_id);
    return !sentError;
  }

  async function sendOwnerAlert() {
    if (data?.owner_alert_sent_at) return true;
    const key = Deno.env.get("TEAMS_RESEND_API_KEY");
    const from = Deno.env.get("TEAMS_EMAIL_FROM");
    if (!key || !from) return false;
    if (!await notifyTeamsOwner(paid, deliveryMode, key, from)) return false;
    const { error } = await admin.from("teams_checkout_purchases")
      .update({ owner_alert_sent_at: new Date().toISOString() }).eq("session_id", paid.session_id);
    return !error;
  }

  const sent = await sendBuyerLink();
  if (!sent) return new Response(null, { status: 502 });

  EdgeRuntime.waitUntil(sendOwnerAlert().then((delivered) => {
    if (!delivered) console.error("Teams owner alert pending", paid.session_id);
  }).catch(() => console.error("Teams owner alert pending", paid.session_id)));
  return new Response(null, { status: 204 });
});
