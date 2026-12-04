export async function recoverStripeProviderRefIfOrphan({
  checkout,
  session,
  updateMany,
  findCheckout,
}) {
  if (!checkout || checkout.provider !== "STRIPE" || session.mode !== "payment") return null;
  if (session.metadata?.checkoutId !== checkout.id) return null;
  if (checkout.providerRef === session.id) return checkout;

  const canRecover = checkout.status === "PENDING"
    && checkout.providerRef === null
    && session.amount_total === checkout.amountCents
    && String(session.currency || "").toUpperCase() === checkout.currency.toUpperCase();

  if (!canRecover) return null;

  await updateMany({
    where: {
      id: checkout.id,
      provider: "STRIPE",
      status: "PENDING",
      providerRef: null,
    },
    data: { providerRef: session.id },
  });

  const refreshed = await findCheckout(checkout.id);
  if (!refreshed || refreshed.providerRef !== session.id) return null;
  return refreshed;
}
