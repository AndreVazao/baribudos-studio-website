type JsonResponse<T> = (body: unknown, init?: { status?: number }) => T;

export function handleStripeWebhook<TResponse = unknown>(args: {
  request: {
    text(): Promise<string>;
    headers: { get(name: string): string | null };
  };
  getStripe: () => { webhooks: { constructEvent(body: string, signature: string, secret: string): any } };
  prisma: any;
  webhookSecret: string;
  paymentErrorPayload: (code: string) => unknown;
  recoverStripeProviderRefIfOrphan: (args: any) => Promise<any>;
  isValidStripePaidSession: (session: any, checkout: any) => boolean;
  fulfillPaidCheckout: (tx: any, args: any) => Promise<any>;
  json: JsonResponse<TResponse>;
}): Promise<TResponse>;
