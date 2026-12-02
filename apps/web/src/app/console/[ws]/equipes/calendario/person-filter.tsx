"use client";

import { useRouter } from "next/navigation";
import { Select } from "@/components/ui/controls";

/** Filtra o calendário por uma pessoa (ou mostra a equipe toda). */
export function PersonFilter({
  value,
  members,
  month,
  base,
}: {
  value: string | null;
  members: { id: string; name: string }[];
  month: string;
  base: string;
}) {
  const router = useRouter();
  return (
    <Select
      aria-label="Pessoa"
      value={value ?? "all"}
      onValueChange={(v) => router.push(`${base}?mes=${month}${v === "all" ? "" : `&pessoa=${v}`}`)}
      options={[
        { value: "all", label: "Toda a equipe" },
        ...members.map((m) => ({ value: m.id, label: m.name })),
      ]}
    />
  );
}
