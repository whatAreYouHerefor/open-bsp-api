export async function verifyStripe(body: string, header: string, secret: string, now = Date.now()) {
  const parts = header.split(",");
  const timestamp = parts.find((part) => part.startsWith("t="))?.slice(2);
  if (!timestamp || !/^\d+$/.test(timestamp) || Math.abs(now / 1000 - Number(timestamp)) > 300) {
    return false;
  }
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"],
  );
  for (const part of parts) {
    if (!/^v1=[a-f0-9]{64}$/.test(part)) continue;
    const signature = Uint8Array.from(part.slice(3).match(/../g)!, (byte) => parseInt(byte, 16));
    if (await crypto.subtle.verify("HMAC", key, signature, encoder.encode(timestamp + "." + body))) {
      return true;
    }
  }
  return false;
}

type StripeEvent = {
  type: string;
  livemode: boolean;
  data: { object: {
    id: string;
    payment_link: string | null;
    payment_status: string;
    mode: string;
    customer_details?: { email?: string };
  } };
};

export function paidTeamsPurchase(event: StripeEvent, paymentLink: string, live: boolean) {
  if (event.livemode !== live ||
      !["checkout.session.completed", "checkout.session.async_payment_succeeded"].includes(event.type)) {
    return null;
  }
  const session = event.data.object;
  const email = session.customer_details?.email?.trim().toLowerCase();
  if (session.payment_link !== paymentLink || session.mode !== "payment" ||
      session.payment_status !== "paid" || !email) return null;
  return { session_id: session.id, email };
}
