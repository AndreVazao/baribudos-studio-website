export const dynamic = "force-dynamic";

import { prisma } from "@/lib/prisma";
import { requirePageUser } from "@/lib/auth-guards";

export default async function BibliotecaPage() {
  const user = await requirePageUser();

  const fullUser = await prisma.user.findUnique({
    where: { id: user.id },
    include: {
      library: {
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
          // Never render stored legacy fileUrl values directly: they may be
          // public/reusable URLs and are not an entitlement-checked delivery route.
          const hasFiles = entry.product.variant.assets.some(
            (asset) => asset.role === "DOWNLOADABLE_FILE"
          );

          return (
            <article key={entry.id} className="card">
              <h3>{entry.product.title}</h3>
              <p className="muted">{entry.product.type}</p>

              {hasFiles ? (
                <p className="muted" role="status">
                  A entrega privada deste conteúdo está temporariamente indisponível. Os ficheiros não serão disponibilizados através de links públicos.
                </p>
              ) : (
                <p className="muted">Sem ficheiros disponíveis.</p>
              )}
            </article>
          );
        })}
      </div>
    </main>
  );
                }
