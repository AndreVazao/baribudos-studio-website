type JsonResponse<T> = (body: unknown, init?: { status?: number }) => T;

export function handlePayPalWebhook<TResponse = unknown>(args: {
  request: {
    text(): Promise<string>;
    headers: { get(name: string): string | null };
  };
  webhookId: string;
  verifySignature: (input: {
    headers: {
      transmissionId: string | null;
      transmissionTime: string | null;
      certUrl: string | null;
      authAlgo: string | null;
      transmissionSig: string | null;
    };
    webhookId: string;
    event: unknown;
    rawBody: string;
  }) => Promise<boolean>;
  getPayPalCapture: (captureId: string) => Promise<any>;
  getPayPalOrder: (orderId: string) => Promise<any>;
  findCheckoutById: (checkoutId: string) => Promise<any>;
  processPayPalReversal: (input: {
    eventId: string;
    eventType: string;
    checkoutId: string;
    kind: "REFUNDED" | "REVOKED";
  }) => Promise<{ ok: true; duplicate: boolean } | { ok: false; reason: string }>;
  json: JsonResponse<TResponse>;
}): Promise<TResponse>;
