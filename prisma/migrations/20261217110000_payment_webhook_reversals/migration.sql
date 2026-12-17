CREATE TABLE "PaymentWebhookEvent" (
  "id" TEXT NOT NULL,
  "provider" "CheckoutProvider" NOT NULL,
  "eventId" TEXT NOT NULL,
  "eventType" TEXT NOT NULL,
  "checkoutId" TEXT NOT NULL,
  "processedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PaymentWebhookEvent_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "uq_PaymentWebhookEvent_provider_event" ON "PaymentWebhookEvent"("provider", "eventId");
CREATE INDEX "idx_PaymentWebhookEvent_checkout" ON "PaymentWebhookEvent"("checkoutId", "processedAt");
