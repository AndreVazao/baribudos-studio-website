export type RecoveryCheckoutShape = {
  id: string;
  provider: string;
  status: string;
  providerRef: string | null;
  amountCents: number;
  currency: string;
};

export type RecoverySession = {
  id: string;
  mode: string | null;
  metadata?: { checkoutId?: string | null } | null;
  amount_total: number | null;
  currency: string | null;
};

export function recoverStripeProviderRefIfOrphan<Checkout extends RecoveryCheckoutShape>(args: {
  checkout: Checkout | null;
  session: RecoverySession;
  updateMany: (args: {
    where: { id: string; provider: "STRIPE"; status: "PENDING"; providerRef: null };
    data: { providerRef: string };
  }) => Promise<unknown>;
  findCheckout: (id: string) => Promise<Checkout | null>;
}): Promise<Checkout | null>;
