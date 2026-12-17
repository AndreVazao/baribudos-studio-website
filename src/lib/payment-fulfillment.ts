import { Prisma } from "@prisma/client";

type PayPalCaptureAmount = {
  currency_code?: unknown;
  value?: unknown;
};

type PayPalOrderCapture = {
  status?: unknown;
  amount?: PayPalCaptureAmount;
};

type PayPalPurchaseUnit = {
  custom_id?: unknown;
  payments?: {
    captures?: PayPalOrderCapture[];
  };
};

function parsePayPalAmountToCents(value: unknown): number | null {
  if (typeof value !== "string" || !/^\d+(?:\.\d{1,2})?$/.test(value)) {
    return null;
  }

  const [whole, fraction = ""] = value.split(".");
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return Number.isSafeInteger(cents) ? cents : null;
}

export function isValidPayPalCapture(
  capture: unknown,
  expected: { orderId: string; checkoutId: string; amountCents: number; currency: string },
): boolean {
  if (!capture || typeof capture !== "object") return false;
  if (!Number.isSafeInteger(expected.amountCents) || expected.amountCents <= 0) return false;
  if (!/^[A-Z]{3}$/.test(expected.currency)) return false;

  const value = capture as {
    id?: unknown;
    status?: unknown;
    purchase_units?: PayPalPurchaseUnit[];
  };

  if (value.id !== expected.orderId || value.status !== "COMPLETED") return false;
  if (!Array.isArray(value.purchase_units)) return false;

  // A checkout is bound to exactly one PayPal purchase unit. Duplicate custom
  // IDs are ambiguous and must never be accepted for entitlement fulfillment.
  const matchingUnits = value.purchase_units.filter(
    (unit) => unit && unit.custom_id === expected.checkoutId,
  );
  if (matchingUnits.length !== 1) return false;

  const captures = matchingUnits[0].payments?.captures;
  if (!Array.isArray(captures) || captures.length === 0) return false;

  // PayPal permits multiple partial captures. Validate the complete set rather
  // than accepting one matching capture while overlooking extra captured value.
  let totalCents = 0;
  for (const item of captures) {
    if (!item || item.status !== "COMPLETED" || !item.amount) return false;

    const currency = item.amount.currency_code;
    if (typeof currency !== "string" || currency.toUpperCase() !== expected.currency) {
      return false;
    }

    const amountCents = parsePayPalAmountToCents(item.amount.value);
    if (amountCents === null) return false;

    totalCents += amountCents;
    if (!Number.isSafeInteger(totalCents) || totalCents > expected.amountCents) return false;
  }

  return totalCents === expected.amountCents;
}

export function isValidStripePaidSession(session: { id?: unknown; mode?: unknown; payment_status?: unknown; amount_total?: unknown; currency?: unknown; metadata?: Record<string, unknown> | null }, checkout: { id: string; providerRef: string | null; provider: string; amountCents: number; currency: string }): boolean {
  return Boolean(checkout.provider === "STRIPE" && checkout.providerRef === session.id && session.metadata?.checkoutId === checkout.id && session.mode === "payment" && session.payment_status === "paid" && session.amount_total === checkout.amountCents && String(session.currency || "").toUpperCase() === checkout.currency.toUpperCase());
}

export async function fulfillPaidCheckout(tx: Prisma.TransactionClient, args: { checkoutId: string; provider: "PAYPAL" | "STRIPE"; providerRef: string; captureCapabilityHash?: string; captureCapabilityAuthorizedAt?: Date; captureLeaseId?: string }): Promise<{ ok: true; alreadyPaid: boolean } | { ok: false; reason: string }> {
  const checkout = await tx.checkout.findUnique({ where: { id: args.checkoutId }, include: { items: true } });
  if (!checkout || checkout.provider !== args.provider || checkout.providerRef !== args.providerRef) {
    return { ok: false, reason: "checkout_provider_reference_mismatch" };
  }

  const isGuestCapabilityCheckout = Boolean(checkout.captureCapabilityHash);
  const authorizedAt = args.captureCapabilityAuthorizedAt;

  if (isGuestCapabilityCheckout) {
    if (
      !args.captureCapabilityHash
      || args.captureCapabilityHash !== checkout.captureCapabilityHash
      || !authorizedAt
      || !Number.isFinite(authorizedAt.getTime())
      || !checkout.captureCapabilityExpiresAt
      || checkout.captureCapabilityExpiresAt <= authorizedAt
    ) {
      return { ok: false, reason: "capture_capability_invalid" };
    }
  } else if (args.captureCapabilityHash || authorizedAt) {
    return { ok: false, reason: "unexpected_capture_capability" };
  }

  if (args.captureLeaseId && checkout.captureLeaseId !== args.captureLeaseId) {
    return { ok: false, reason: "capture_lease_lost" };
  }

  if (checkout.status === "PAID") {
    return { ok: true, alreadyPaid: true };
  }

  if (checkout.status !== "PENDING") {
    return { ok: false, reason: "checkout_not_payable" };
  }

  if (isGuestCapabilityCheckout && checkout.captureCapabilityConsumedAt) {
    return { ok: false, reason: "capture_capability_invalid" };
  }

  // The conditional update is the one-time gate: status, capability hash,
  // expiry and consumption are checked and changed in a single SQL statement.
  const consumedAt = new Date();
  const transition = await tx.checkout.updateMany({
    where: {
      id: checkout.id,
      provider: args.provider,
      providerRef: args.providerRef,
      status: "PENDING",
      ...(args.captureLeaseId ? { captureLeaseId: args.captureLeaseId, captureLeaseExpiresAt: { gt: new Date() } } : {}),
      ...(isGuestCapabilityCheckout
        ? {
            captureCapabilityHash: args.captureCapabilityHash,
            captureCapabilityExpiresAt: { gt: authorizedAt },
            captureCapabilityConsumedAt: null,
          }
        : { captureCapabilityHash: null }),
    },
    data: {
      status: "PAID",
      ...(args.captureLeaseId ? { captureLeaseId: null, captureLeaseExpiresAt: null } : {}),
      ...(isGuestCapabilityCheckout ? { captureCapabilityConsumedAt: consumedAt } : {}),
    },
  });

  if (transition.count === 0) {
    const latest = await tx.checkout.findUnique({ where: { id: checkout.id } });
    if (
      latest?.status === "PAID"
      && latest.provider === args.provider
      && latest.providerRef === args.providerRef
      && (!isGuestCapabilityCheckout || latest.captureCapabilityHash === args.captureCapabilityHash)
    ) {
      return { ok: true, alreadyPaid: true };
    }
    if (args.captureLeaseId && (
      latest?.captureLeaseId !== args.captureLeaseId
      || !latest.captureLeaseExpiresAt
      || latest.captureLeaseExpiresAt <= new Date()
    )) {
      return { ok: false, reason: "capture_lease_lost" };
    }
    return { ok: false, reason: "checkout_not_payable" };
  }

  for (const item of checkout.items) {
    await tx.customerLibrary.upsert({
      where: { userId_productId: { userId: checkout.userId, productId: item.productId } },
      // A fresh, validated PAID checkout restores a previously revoked
      // entitlement for the same product. Replays return above and do not
      // silently resurrect revoked access.
      update: { revokedAt: null, revocationReason: null },
      create: { userId: checkout.userId, productId: item.productId },
    });
  }

  return { ok: true, alreadyPaid: false };
}
