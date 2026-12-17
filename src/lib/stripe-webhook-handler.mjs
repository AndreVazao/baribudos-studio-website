export async function handleStripeWebhook({
  request,
  getStripe,
  prisma,
  webhookSecret,
  paymentErrorPayload,
  recoverStripeProviderRefIfOrphan,
  isValidStripePaidSession,
  fulfillPaidCheckout,
  processStripeReversal,
  json,
}) {
  const body = await request.text();
  const signature = request.headers.get("stripe-signature");

  if (!signature) {
    return json(paymentErrorPayload("invalid_webhook_signature"), { status: 400 });
  }

  let stripe;
  try {
    stripe = getStripe();
  } catch {
    return json(paymentErrorPayload("webhook_configuration_error"), { status: 500 });
  }

  if (!String(webhookSecret || "").trim()) {
    return json(paymentErrorPayload("webhook_configuration_error"), { status: 500 });
  }

  let event;
  try {
    event = stripe.webhooks.constructEvent(body, signature, webhookSecret);
  } catch {
    return json(paymentErrorPayload("invalid_webhook_signature"), { status: 400 });
  }

  if (["charge.refunded", "charge.dispute.created"].includes(event.type)) {
    const charge = event.data?.object;
    const paymentIntentId = typeof charge?.payment_intent === "string"
      ? charge.payment_intent
      : charge?.payment_intent?.id;
    if (!paymentIntentId || typeof event.id !== "string" || !event.id) {
      return json({ error: "Evento de reversão sem referência de pagamento." }, { status: 400 });
    }

    let paymentIntent;
    try {
      paymentIntent = await stripe.paymentIntents.retrieve(paymentIntentId);
    } catch {
      return json({ error: "Não foi possível validar a referência do pagamento." }, { status: 503 });
    }

    const checkoutId = paymentIntent?.metadata?.checkoutId;
    if (typeof checkoutId !== "string" || !checkoutId) {
      return json({ error: "Pagamento sem checkout associado." }, { status: 409 });
    }
    if (event.type === "charge.refunded" && !(Number(charge.amount_refunded) > 0)) {
      return json({ error: "Reembolso sem montante confirmado." }, { status: 409 });
    }

    const result = await processStripeReversal({
      eventId: event.id,
      eventType: event.type,
      checkoutId,
      kind: event.type === "charge.dispute.created" ? "REVOKED" : "REFUNDED",
    });
    if (!result.ok) return json({ error: result.reason }, { status: 409 });
    return json({ ok: true, duplicate: result.duplicate });
  }

  if (![
    "checkout.session.completed",
    "checkout.session.async_payment_succeeded",
    "checkout.session.async_payment_failed",
  ].includes(event.type)) {
    return json({ ok: true });
  }

  const session = event.data?.object;
  const checkoutId = session?.metadata?.checkoutId;
  if (!checkoutId) {
    return json({ error: "Checkout metadata em falta." }, { status: 400 });
  }

  let checkout = await prisma.checkout.findUnique({
    where: { id: checkoutId },
    include: { items: true },
  });

  if (!checkout) {
    return json({ error: "Checkout não encontrado." }, { status: 404 });
  }

  if (
    checkout.provider !== "STRIPE"
    || session.mode !== "payment"
    || session.metadata?.checkoutId !== checkout.id
  ) {
    return json({ error: "Sessão Stripe não corresponde ao checkout." }, { status: 409 });
  }

  if (checkout.providerRef !== session.id) {
    const recovered = await recoverStripeProviderRefIfOrphan({
      checkout,
      session,
      updateMany: (args) => prisma.checkout.updateMany(args),
      findCheckout: (id) => prisma.checkout.findUnique({
        where: { id },
        include: { items: true },
      }),
    });
    if (!recovered) {
      return json({ error: "Sessão Stripe não corresponde ao checkout." }, { status: 409 });
    }
    checkout = recovered;
  }

  if (event.type === "checkout.session.async_payment_failed") {
    await prisma.checkout.updateMany({
      where: { id: checkout.id, status: "PENDING" },
      data: { status: "FAILED" },
    });
    return json({ ok: true });
  }

  if (session.payment_status !== "paid") {
    return json({ ok: true, pending: true });
  }

  if (!isValidStripePaidSession(session, checkout)) {
    return json(
      { error: "Valor, moeda ou estado Stripe não corresponde ao checkout." },
      { status: 409 },
    );
  }

  const fulfillment = await prisma.$transaction((tx) => fulfillPaidCheckout(tx, {
    checkoutId: checkout.id,
    provider: "STRIPE",
    providerRef: session.id,
  }));

  if (!fulfillment.ok) {
    return json({ error: fulfillment.reason }, { status: 409 });
  }

  return json({ ok: true });
}
