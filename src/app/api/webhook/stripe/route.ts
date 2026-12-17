import { NextResponse } from "next/server";
import { getStripe } from "@/lib/stripe";
import { prisma } from "@/lib/prisma";
import { isValidStripePaidSession, fulfillPaidCheckout } from "@/lib/payment-fulfillment";
import { recoverStripeProviderRefIfOrphan } from "@/lib/stripe-orphan-session-recovery.mjs";
import { handleStripeWebhook } from "@/lib/stripe-webhook-handler.mjs";
import { processStripeReversal } from "@/lib/payment-reversal";
import { paymentErrorPayload } from "@/lib/payment-error.mjs";

export async function POST(request: Request) {
  return handleStripeWebhook({
    request,
    getStripe,
    prisma,
    webhookSecret: String(process.env.STRIPE_WEBHOOK_SECRET || "").trim(),
    paymentErrorPayload,
    recoverStripeProviderRefIfOrphan,
    isValidStripePaidSession,
    fulfillPaidCheckout,
    processStripeReversal,
    json: (body, init) => NextResponse.json(body, init),
  });
}
