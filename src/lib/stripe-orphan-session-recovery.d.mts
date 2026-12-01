export type RecoveryCheckout = {
  id: string;
  provider: string;
  status: string;
  providerRef: string | null;
  amountCents: number;
  currency: string;
  [key: string]: unknown;
};

export type RecoverySession = {
  id: string;
  mode: string | null;
  metadata?: { checkoutId?: string | null } | null;
  amount_total: number | null;
  currency: string | null;
};

export function recoverStripeProviderRefIfOrphan(args: {
  checkout: RecoveryCheckout | null;
  session: RecoverySession;
  updateMany: (args: {
    where: { id: string; provider: "STRIPE"; status: "PENDING"; providerRef: null };
    data: { providerRef: string };
  }) => Promise<unknown>;
  findCheckout: (id: string) => Promise<RecoveryCheckout | null>;
}): Promise<RecoveryCheckout | null>;
