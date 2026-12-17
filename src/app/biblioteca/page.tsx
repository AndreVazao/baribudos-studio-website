export const dynamic = "force-dynamic";

import { prisma } from "@/lib/prisma";
import { requirePageUser } from "@/lib/auth-guards";

export default async function BibliotecaPage() {
  const user = await requirePageUser();

  const fullUser = await prisma.user.findUnique({
    where: { id: user.id },
    include: {
      library: {
        where: {
          revokedAt: null,
          product: {
            checkoutItems: {
              some: {
                checkout: { is: { userId: user.id, status: "PAID" } },
              },
            },
          },
        },
        include: {
          product: {
            include: {
              variant: {
                include: {
                  assets: true,
                },
              },
            },
          },
        },
      },
    },
  });

  return (
    <main className="page-shell">
      <div className="page-intro">
        <h1>Biblioteca</h1>
        <p className="notice">Conteúdos comprados e atribuídos à tua conta.</p>
      </div>

      <div className="grid">
        {fullUser?.library.map((entry) => {
          const privateFiles = entry.product.variant.assets.filter(
            (asset) =>
              asset.visibility === "private" &&
              asset.assetId &&
              ["PAID_EBOOK", "PAID_AUDIOBOOK", "PAID_VIDEO"].includes(asset.role)
          );

          return (
            <article key={entry.id} className="card">
              <h3>{entry.product.title}</h3>
              <p className="muted">{entry.product.type}</p>

              {privateFiles.length > 0 ? (
                <ul>
                  {privateFiles.map((asset) => (
                    <li key={asset.id}>
                      <a href={`/api/library/download/${encodeURIComponent(asset.assetId!)}`}>
                        Descarregar {asset.role === "PAID_EBOOK" ? "ebook" : asset.role === "PAID_AUDIOBOOK" ? "audiolivro" : "vídeo"}
                      </a>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="muted">Sem ficheiros disponíveis para esta compra.</p>
              )}
            </article>
          );
        })}
      </div>
    </main>
  );
                }
