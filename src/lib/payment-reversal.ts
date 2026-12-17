import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

type ReversalKind = "REFUNDED" | "REVOKED";

export async function processStripeReversal(args: {
  eventId: string;
  eventType: string;
  checkoutId: string;
  kind: ReversalKind;
}): Promise<{ ok: true; duplicate: boolean } | { ok: false; reason: string }> {
  if (!args.eventId || !args.checkoutId || !["REFUNDED", "REVOKED"].includes(args.kind)) {
    return { ok: false, reason: "invalid_reversal_event" };
  }

  try {
    return await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const checkout = await tx.checkout.findUnique({
        where: { id: args.checkoutId },
        include: { items: true },
      });
      if (!checkout || checkout.provider !== "STRIPE") {
        return { ok: false as const, reason: "checkout_not_found" };
      }
      const reversibleStatuses: string[] = ["PAID", "PENDING", "REFUNDED", "REVOKED"];
      if (!reversibleStatuses.includes(checkout.status)) {
        return { ok: false as const, reason: "checkout_not_reversible" };
      }

      await tx.paymentWebhookEvent.create({
        data: {
          provider: "STRIPE",
          eventId: args.eventId,
          eventType: args.eventType,
          checkoutId: checkout.id,
        },
      });

      const nextStatus = checkout.status === "REVOKED" || args.kind === "REVOKED"
        ? "REVOKED"
        : "REFUNDED";
      if (checkout.status !== "REVOKED") {
        await tx.checkout.updateMany({
          where: { id: checkout.id, status: { in: ["PAID", "PENDING", "REFUNDED"] } },
          data: { status: nextStatus },
        });
      }

      const productIds = checkout.items.map((item) => item.productId);
      if (productIds.length) {
        await tx.customerLibrary.updateMany({
          where: {
            userId: checkout.userId,
            productId: { in: productIds },
            revokedAt: null,
          },
          data: {
            revokedAt: new Date(),
            revocationReason: args.kind === "REVOKED" ? "stripe_dispute" : "stripe_refund",
          },
        });
      }
      return { ok: true as const, duplicate: false };
    });
  } catch (error) {
    if (
      error
      && typeof error === "object"
      && "code" in error
      && (error as { code?: string }).code === "P2002"
    ) {
      const existing = await prisma.paymentWebhookEvent.findUnique({
        where: { provider_eventId: { provider: "STRIPE", eventId: args.eventId } },
        select: { id: true },
      });
      if (existing) return { ok: true, duplicate: true };
    }
    throw error;
  }
}
