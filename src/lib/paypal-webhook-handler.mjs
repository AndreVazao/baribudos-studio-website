function failure(status, error) {
  return { status, body: { error } };
}

function getDisputedCaptureIds(resource) {
  const transactions = resource?.disputed_transactions;
  if (!Array.isArray(transactions) || transactions.length === 0) return [];
  return [...new Set(transactions.map((item) => item?.seller_transaction_id)
    .filter((value) => typeof value === "string" && value.length > 0))];
}

export async function handlePayPalWebhook({
  request,
  webhookId,
  verifySignature,
  getPayPalCapture,
  getPayPalOrder,
  findCheckoutById,
  processPayPalReversal,
  json,
}) {
  const rawBody = await request.text();
  let event;
  try {
    event = JSON.parse(rawBody);
  } catch {
    return failure(400, "invalid_webhook_payload");
  }

  if (!event || typeof event !== "object" || Array.isArray(event)) {
    return failure(400, "invalid_webhook_payload");
  }

  const headers = {
    transmissionId: request.headers.get("paypal-transmission-id"),
    transmissionTime: request.headers.get("paypal-transmission-time"),
    certUrl: request.headers.get("paypal-cert-url"),
    authAlgo: request.headers.get("paypal-auth-algo"),
    transmissionSig: request.headers.get("paypal-transmission-sig"),
  };
  if (
    !headers.transmissionId
    || !headers.transmissionTime
    || !headers.certUrl
    || !headers.authAlgo
    || !headers.transmissionSig
    || !String(webhookId || "").trim()
  ) {
    return failure(400, "invalid_webhook_signature");
  }

  let verified = false;
  try {
    verified = await verifySignature({ headers, webhookId, event, rawBody });
  } catch {
    verified = false;
  }
  if (!verified) return failure(400, "invalid_webhook_signature");

  if (!["PAYMENT.CAPTURE.REFUNDED", "CUSTOMER.DISPUTE.CREATED"].includes(event.event_type)) {
    return { status: 200, body: { ok: true, ignored: true } };
  }
  if (typeof event.id !== "string" || !event.id || typeof event.event_type !== "string") {
    return failure(400, "invalid_webhook_event");
  }

  const resource = event.resource;
  let captureIds = [];
  if (event.event_type === "PAYMENT.CAPTURE.REFUNDED") {
    const relatedCaptureId = resource?.supplementary_data?.related_ids?.capture_id;
    if (typeof relatedCaptureId === "string" && relatedCaptureId) {
      captureIds = [relatedCaptureId];
    } else if (resource?.resource_type === "capture" && typeof resource.id === "string" && resource.id) {
      captureIds = [resource.id];
    } else if (Array.isArray(resource?.links)) {
      // Refund resources may link to their parent capture. Extract only the
      // identifier from a known PayPal API path; never fetch a supplied URL.
      const parent = resource.links.find((link) => link?.rel === "up" && typeof link.href === "string");
      const match = parent?.href.match(/^https:\/\/api(?:-m)?\.(?:sandbox\.)?paypal\.com\/v2\/payments\/captures\/([A-Z0-9]+)$/i);
      if (match) captureIds = [match[1]];
    }
  } else {
    captureIds = getDisputedCaptureIds(resource);
  }
  if (captureIds.length !== 1) return failure(409, "paypal_capture_reference_ambiguous");

  try {
    const capture = await getPayPalCapture(captureIds[0]);
    if (!capture || capture.id !== captureIds[0]) {
      return failure(409, "paypal_capture_reference_mismatch");
    }
    const orderId = capture.supplementary_data?.related_ids?.order_id;
    if (typeof orderId !== "string" || !orderId) {
      return failure(409, "paypal_order_reference_missing");
    }

    const order = await getPayPalOrder(orderId);
    if (!order || order.id !== orderId || !Array.isArray(order.purchase_units)) {
      return failure(409, "paypal_order_reference_mismatch");
    }
    const matchingUnits = order.purchase_units.filter((unit) =>
      unit && unit.custom_id && typeof unit.custom_id === "string");
    if (matchingUnits.length !== 1) {
      return failure(409, "paypal_checkout_reference_ambiguous");
    }
    const checkoutId = matchingUnits[0].custom_id;
    const checkout = await findCheckoutById(checkoutId);
    if (
      !checkout
      || checkout.provider !== "PAYPAL"
      || checkout.providerRef !== orderId
    ) {
      return failure(409, "paypal_checkout_reference_mismatch");
    }

    const result = await processPayPalReversal({
      eventId: event.id,
      eventType: event.event_type,
      checkoutId: checkout.id,
      kind: event.event_type === "CUSTOMER.DISPUTE.CREATED" ? "REVOKED" : "REFUNDED",
    });
    if (!result.ok) return failure(409, result.reason);
    return { status: 200, body: { ok: true, duplicate: result.duplicate } };
  } catch {
    // Provider lookup or persistence failures are retryable. Never acknowledge
    // an event when its checkout could not be safely resolved and revoked.
    return failure(503, "paypal_webhook_processing_unavailable");
  }
}
