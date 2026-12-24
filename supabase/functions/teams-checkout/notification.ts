export async function notifyTeamsOwner(
  purchase: { session_id: string; email: string },
  mode: "test" | "live",
  apiKey: string,
  from: string,
  phone?: string | null,
) {
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      "Idempotency-Key": `teams-purchase/${purchase.session_id}`,
    },
    body: JSON.stringify({
      from,
      to: ["ConversiaMEX@proton.me"],
      subject: mode === "test" ? "[TEST] WhatsApp for Teams purchase" : "New WhatsApp for Teams purchase",
      text: [
        "Stripe confirmed the WhatsApp for Teams setup payment.",
        `Buyer: ${purchase.email}`,
        `Callback number: ${phone?.trim() || "Email the buyer to arrange follow-up"}`,
        `Checkout session: ${purchase.session_id}`,
      ].join("\n"),
    }),
    signal: AbortSignal.timeout(8_000),
  });
  return response.ok;
}
