import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getPayPalCapture, getPayPalOrder, verifyPayPalWebhookSignature } from "@/lib/paypal";
import { processPayPalReversal } from "@/lib/payment-reversal";
import { handlePayPalWebhook } from "@/lib/paypal-webhook-handler.mjs";

export async function POST(request: Request) {
  return handlePayPalWebhook({
    request,
    webhookId: String(process.env.PAYPAL_WEBHOOK_ID || "").trim(),
    verifySignature: ({ headers, webhookId, event }) => verifyPayPalWebhookSignature({
      headers,
      webhookId,
      event,
    }),
    getPayPalCapture,
    getPayPalOrder,
    findCheckoutById: (id) => prisma.checkout.findUnique({ where: { id } }),
    processPayPalReversal,
    json: (body, init) => NextResponse.json(body, init),
  });
}
