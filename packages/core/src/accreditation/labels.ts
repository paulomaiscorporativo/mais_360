import type { DocumentDefinitionInput } from "../documents";

/**
 * Tamanhos de etiqueta térmica mais usados no credenciamento e o modelo
 * inicial proporcional de cada um: nome em destaque, empresa, cargo, faixa
 * da categoria invertida e QR com o código à direita. Vira um DocumentTemplate
 * comum — o operador ajusta no editor visual do motor de documentos.
 */

export const LABEL_SIZES = [
  { width: 100, height: 50 },
  { width: 90, height: 50 },
  { width: 80, height: 40 },
  { width: 70, height: 40 },
  { width: 60, height: 40 },
  { width: 60, height: 30 },
  { width: 50, height: 30 },
] as const;

const PT_PER_MM = 1 / 0.3528;
const r1 = (n: number) => Math.round(n * 10) / 10;

export function labelStarter(
  width: number,
  height: number,
  opts: { qr?: boolean; jobTitle?: boolean } = {},
): DocumentDefinitionInput {
  const withQr = opts.qr !== false;
  const withJob = opts.jobTitle !== false;
  const m = Math.max(2, Math.round(Math.min(width, height) * 0.06));
  const qr = withQr ? r1(Math.min(height * 0.62, width * 0.32)) : 0;
  const textW = r1(width - 2 * m - (qr ? qr + m : 0));
  const h = height - 2 * m;
  // Tamanho de fonte que ocupa ~78% da altura da linha
  const pt = (mm: number) => r1(mm * PT_PER_MM * 0.78);

  const elements: NonNullable<DocumentDefinitionInput["elements"]> = [
    {
      id: "name",
      label: "Nome",
      type: "field",
      field: "person.badgeName",
      x: m,
      y: m,
      w: textW,
      h: r1(h * 0.36),
      style: {
        size: pt(h * 0.2),
        minSize: 7,
        weight: "bold",
        maxLines: 2,
        lineHeight: 1.02,
        valign: "top",
        uppercase: true,
      },
    },
    {
      id: "company",
      label: "Empresa",
      type: "field",
      field: "organization.name",
      x: m,
      y: r1(m + h * 0.38),
      w: textW,
      h: r1(h * 0.2),
      style: {
        size: pt(h * 0.13),
        minSize: 5.5,
        weight: "semibold",
        maxLines: 2,
        uppercase: true,
        valign: "top",
      },
    },
  ];
  if (withJob)
    elements.push({
      id: "jobTitle",
      label: "Cargo",
      type: "field",
      field: "person.jobTitle",
      x: m,
      y: r1(m + h * 0.59),
      w: textW,
      h: r1(h * 0.14),
      style: { size: pt(h * 0.1), minSize: 5, maxLines: 1, valign: "top" },
    });
  elements.push({
    id: "category",
    label: "Faixa da categoria",
    type: "field",
    field: "registration.category",
    x: m,
    y: r1(m + h * 0.78),
    w: textW,
    h: r1(h * 0.22),
    style: {
      size: pt(h * 0.13),
      minSize: 5,
      weight: "bold",
      uppercase: true,
      align: "center",
      letterSpacing: 1,
      color: "white",
      background: "black",
      radius: 1,
      padding: 0.6,
    },
  });
  if (withQr) {
    elements.push({
      id: "qr",
      label: "QR do crachá",
      type: "qrcode",
      field: "registration.qrValue",
      x: r1(width - m - qr),
      y: m,
      size: qr,
    });
    elements.push({
      id: "code",
      label: "Código",
      type: "field",
      field: "registration.shortCode",
      x: r1(width - m - qr),
      y: r1(m + qr + 0.6),
      w: qr,
      h: r1(Math.max(3, Math.min(4, h - qr - 0.6))),
      style: {
        font: "mono",
        size: r1(Math.min(8, qr * 0.38)),
        align: "center",
        letterSpacing: 0.8,
      },
    });
  }
  return {
    kind: "LABEL",
    output: "thermal",
    monochrome: true,
    fileName: "etiqueta-{{registration.shortCode}}",
    page: { width, height, safeMargin: Math.min(2, m) },
    elements,
  };
}
