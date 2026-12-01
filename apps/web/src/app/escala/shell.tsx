import { PRODUCT } from "@/config/product";

/**
 * Moldura da área do colaborador: tela cheia, sem o console, pensada para o
 * celular (alvos de toque ≥ 48px, texto base 16px).
 */
export function CrewShell({
  workspaceName,
  children,
  actions,
}: {
  workspaceName: string;
  children: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <div className="bg-canvas text-fg min-h-dvh">
      <header className="border-border bg-surface/90 sticky top-0 z-10 border-b backdrop-blur">
        <div className="mx-auto flex h-14 max-w-2xl items-center gap-3 px-4">
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-semibold">{workspaceName}</span>
            <span className="text-fg-subtle block text-xs">Equipe de eventos</span>
          </span>
          {actions}
        </div>
      </header>
      <main className="mx-auto flex max-w-2xl flex-col px-4 pt-4 pb-16 text-base">{children}</main>
      <footer className="text-fg-faint pb-8 text-center text-xs">{PRODUCT.name}</footer>
    </div>
  );
}
