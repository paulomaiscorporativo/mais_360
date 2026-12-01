"use client";

import { CircleAlert } from "lucide-react";
import { Button, EmptyState } from "@/components/ui";

export default function CrewError({ reset }: { error: Error; reset: () => void }) {
  return (
    <EmptyState
      icon={<CircleAlert />}
      title="Não conseguimos carregar a equipe"
      description="Pode ter sido uma falha momentânea de conexão. Tente de novo; se continuar, fale com o suporte."
      action={<Button onClick={reset}>Tentar de novo</Button>}
    />
  );
}
