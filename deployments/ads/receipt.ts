// Same authenticated route, distinct request. No order creation or write access here.
async function adsReceipt(request: Request, id: string): Promise<Response> {
  const key = process.env["STRIPE_SECRET_KEY"] ?? "";
  if (
    (process.env["MCA_CHECKOUT_ORIGIN"] ?? canonicalOrigin) !== canonicalOrigin ||
    !/^(sk|rk)_live_/.test(key) ||
    !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)
  ) {
    return reply({ error: "invalid_receipt_request" }, 400);
  }
  const user = await authenticatedUser(request);
  if (!user) return reply({ error: "sign_in_required" }, 401);
  const proof = await mcaRpc<{
    waiting?: boolean;
    session?: string;
    course?: string;
    intent?: string;
  } | null>("mca_ads_receipt", { p_order_id: id, p_user_id: user });
  if (proof?.waiting) return reply({ status: "pending" }, 202);
  if (
    !proof?.session ||
    !/^cs_live_[a-zA-Z0-9]+$/.test(proof.session) ||
    !proof.intent ||
    !/^pi_[a-zA-Z0-9]+$/.test(proof.intent) ||
    (proof.course !== basic && proof.course !== renovation)
  )
    return reply({ status: "unavailable" }, 404);

  // The fulfilment table has no amount column. Read the actual cents from Stripe.
  const paid = (await stripeSession(key, proof.session)) as StripeSession & {
    payment_status: string;
    payment_intent: string;
  };
  if (
    paid.id !== proof.session ||
    paid.livemode !== true ||
    paid.mode !== "payment" ||
    paid.status !== "complete" ||
    paid.payment_status !== "paid" ||
    paid.payment_intent !== proof.intent ||
    paid.client_reference_id !== id ||
    paid.metadata?.["integration"] !== "mca_courses_v1" ||
    paid.metadata["mca_order_id"] !== id ||
    paid.metadata["course_id"] !== proof.course ||
    paid.metadata["user_id"] !== user ||
    paid.currency !== "eur" ||
    !Number.isSafeInteger(paid.amount_total) ||
    paid.amount_total <= 0
  ) {
    return reply({ status: "unavailable" }, 409);
  }
  return reply({ transaction_id: id, value: paid.amount_total / 100, currency: "EUR" });
}
