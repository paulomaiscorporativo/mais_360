import { describe, expect, it } from "vitest";
import { getField, parseDefinition, validateLayout } from "../documents";
import {
  FACE_DIM,
  FACE_STRICTNESS,
  KIOSK_TICKET_TTL_MS,
  LABEL_SIZES,
  attemptVerdict,
  averageDescriptors,
  choosePrintDriver,
  clampMargin,
  clampThreshold,
  compressHexRows,
  decodeKioskTicket,
  descriptorFromBytes,
  descriptorToBytes,
  descriptorsCoherent,
  detectPlatform,
  encodeKioskTicket,
  expandCompressedRows,
  faceRetentionExpired,
  faceRetentionUntil,
  groupByCompany,
  indexRow,
  kioskPrintDecision,
  labelDots,
  labelStarter,
  looksLikeScan,
  makePairingCode,
  matchFace,
  monoToHexRows,
  monoToZpl,
  normalizePairingCode,
  parseDescriptor,
  projectFaceDeadline,
  rgbaToMono,
  rotateMono,
  searchDesk,
  staffLinkState,
  type FaceDescriptor,
  type MonoBitmap,
} from "./index";

// Gerador determinístico (sem Math.random nos testes)
function seeded(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

function randomFace(seed: number): number[] {
  const r = seeded(seed);
  const v = Array.from({ length: FACE_DIM }, () => r() * 0.2 - 0.1);
  return v;
}

/** Rosto "parecido": mesmo vetor com um ruído controlado de norma ~`amount`. */
function jitter(base: number[], amount: number, seed: number): number[] {
  const r = seeded(seed);
  const noise = base.map(() => r() - 0.5);
  const norm = Math.sqrt(noise.reduce((a, n) => a + n * n, 0));
  return base.map((v, i) => v + (noise[i]! / norm) * amount);
}

const f32 = (v: number[]) => Float32Array.from(v) as FaceDescriptor;

describe("reconhecimento facial", () => {
  it("valida a assinatura de 128 números", () => {
    expect(parseDescriptor(randomFace(1))).toBeInstanceOf(Float32Array);
    expect(parseDescriptor([1, 2, 3])).toBeNull();
    expect(parseDescriptor(new Array(FACE_DIM).fill(0))).toBeNull(); // vetor nulo
    expect(parseDescriptor(new Array(FACE_DIM).fill(3))).toBeNull(); // fora da faixa
    const bad = randomFace(2);
    bad[5] = Number.NaN;
    expect(parseDescriptor(bad)).toBeNull();
    expect(parseDescriptor("x")).toBeNull();
  });

  it("faz a média de até 5 leituras e ignora as inválidas", () => {
    const base = randomFace(3);
    const reads = [jitter(base, 0.1, 1), jitter(base, 0.1, 2), [1, 2], jitter(base, 0.1, 3)];
    const avg = averageDescriptors(reads)!;
    expect(avg).toHaveLength(FACE_DIM);
    // A média fica mais perto do rosto real que cada leitura isolada
    const d = Math.hypot(...base.map((v, i) => v - avg[i]!));
    expect(d).toBeLessThan(0.1);
    expect(averageDescriptors([])).toBeNull();
    expect(averageDescriptors("nada")).toBeNull();
    const many = Array.from({ length: 9 }, (_, i) => jitter(base, 0.05, i + 10));
    expect(averageDescriptors(many)).not.toBeNull();
  });

  it("recusa leituras incoerentes no cadastro", () => {
    const a = randomFace(4);
    const b = randomFace(99);
    expect(descriptorsCoherent([f32(a), f32(jitter(a, 0.1, 5))])).toBe(true);
    expect(averageDescriptors([a, b], { requireCoherent: true })).toBeNull();
  });

  it("reconhece abaixo do limiar e com folga do segundo", () => {
    const maria = randomFace(10);
    const joao = randomFace(20);
    const candidates = [
      { id: "maria", descriptor: f32(maria) },
      { id: "joao", descriptor: f32(joao) },
    ];
    const r = matchFace(f32(jitter(maria, 0.3, 7)), candidates);
    expect(r).toMatchObject({ ok: true, id: "maria" });
    if (r.ok) expect(r.distance).toBeCloseTo(0.3, 2);
  });

  it("não reconhece acima do limiar (rigoroso é mais exigente)", () => {
    const maria = randomFace(10);
    const c = [{ id: "maria", descriptor: f32(maria) }];
    const probe = f32(jitter(maria, 0.46, 8));
    expect(matchFace(probe, c, { threshold: FACE_STRICTNESS.NORMAL }).ok).toBe(true);
    expect(matchFace(probe, c, { threshold: FACE_STRICTNESS.STRICT })).toMatchObject({
      ok: false,
      reason: "NO_MATCH",
    });
  });

  it("pede outra forma quando dois cadastros estão parecidos demais", () => {
    const maria = randomFace(10);
    const gemea = jitter(maria, 0.05, 30);
    const c = [
      { id: "maria", descriptor: f32(maria) },
      { id: "gemea", descriptor: f32(gemea) },
    ];
    expect(matchFace(f32(jitter(maria, 0.2, 9)), c)).toMatchObject({
      ok: false,
      reason: "AMBIGUOUS",
    });
    // Sem folga exigida, aceita o mais parecido
    expect(matchFace(f32(maria), c, { margin: 0 }).ok).toBe(true);
  });

  it("dois cadastros da mesma pessoa não contam como ambiguidade", () => {
    const maria = randomFace(10);
    const c = [
      { id: "maria", descriptor: f32(maria) },
      { id: "maria", descriptor: f32(jitter(maria, 0.05, 31)) },
    ];
    expect(matchFace(f32(maria), c)).toMatchObject({ ok: true, id: "maria" });
  });

  it("sem cadastros devolve o motivo certo", () => {
    expect(matchFace(f32(randomFace(1)), [])).toMatchObject({
      ok: false,
      reason: "NO_ENROLLMENTS",
    });
  });

  it("mantém limiar e folga em faixas seguras", () => {
    expect(clampThreshold(5)).toBe(0.6);
    expect(clampThreshold(0)).toBe(0.3);
    expect(clampThreshold(Number.NaN)).toBe(0.5);
    expect(clampMargin(-1)).toBe(0);
    expect(clampMargin(1)).toBe(0.2);
  });

  it("serializa o vetor em bytes e volta igual", () => {
    const v = f32(randomFace(42));
    const bytes = descriptorToBytes(v);
    expect(bytes.byteLength).toBe(FACE_DIM * 4);
    const back = descriptorFromBytes(bytes)!;
    expect(Array.from(back)).toEqual(Array.from(v));
    expect(descriptorFromBytes(new Uint8Array(10))).toBeNull();
  });

  it("apaga N dias após o fim do projeto", () => {
    const endsAt = new Date("2026-12-10T22:00:00Z");
    const until = faceRetentionUntil({
      startsAt: new Date("2026-12-09T12:00:00Z"),
      endsAt,
      retentionDays: 7,
      enrolledAt: new Date("2026-12-01T10:00:00Z"),
    });
    expect(until.toISOString()).toBe("2026-12-17T22:00:00.000Z");
    expect(faceRetentionExpired(until, new Date("2026-12-17T21:59:00Z"))).toBe(false);
    expect(faceRetentionExpired(until, new Date("2026-12-17T22:00:00Z"))).toBe(true);
  });

  it("prazo do projeto para a exclusão automática", () => {
    expect(
      projectFaceDeadline({
        startsAt: null,
        endsAt: new Date("2026-12-10T00:00:00Z"),
        retentionDays: 3,
      })?.toISOString(),
    ).toBe("2026-12-13T00:00:00.000Z");
    expect(projectFaceDeadline({ startsAt: null, endsAt: null, retentionDays: 3 })).toBeNull();
  });

  it("sem datas no projeto, conta do cadastro; prazo nunca passa de 90 dias", () => {
    const enrolledAt = new Date("2026-12-01T10:00:00Z");
    const until = faceRetentionUntil({
      startsAt: null,
      endsAt: null,
      retentionDays: 500,
      enrolledAt,
    });
    expect(until.getTime() - enrolledAt.getTime()).toBe(90 * 86_400_000);
  });

  it("cadastro depois do fim ainda dura ao menos 1 dia", () => {
    const enrolledAt = new Date("2027-01-30T10:00:00Z");
    const until = faceRetentionUntil({
      startsAt: null,
      endsAt: new Date("2027-01-01T00:00:00Z"),
      retentionDays: 1,
      enrolledAt,
    });
    expect(until.getTime() - enrolledAt.getTime()).toBe(86_400_000);
  });
});

describe("etiqueta em ZPL", () => {
  const bmp = (rows: string[]): MonoBitmap => {
    const width = rows[0]!.length;
    const dots = new Uint8Array(width * rows.length);
    rows.forEach((r, y) => [...r].forEach((c, x) => (dots[y * width + x] = c === "#" ? 1 : 0)));
    return { width, height: rows.length, dots };
  };

  it("calcula o tamanho em pontos a 203 dpi", () => {
    expect(labelDots(80, 40)).toEqual({ width: 640, height: 320 });
    expect(labelDots(100, 50)).toEqual({ width: 800, height: 400 });
  });

  it("converte RGBA em preto e branco (transparente é papel)", () => {
    const rgba = new Uint8ClampedArray([
      0, 0, 0, 255, 255, 255, 255, 255, 0, 0, 0, 0, 90, 90, 90, 255,
    ]);
    const m = rgbaToMono(rgba, 4, 1);
    expect(Array.from(m.dots)).toEqual([1, 0, 0, 1]);
  });

  it("gira em múltiplos de 90°", () => {
    const b = bmp(["#..", "..."]);
    const r90 = rotateMono(b, 90);
    expect([r90.width, r90.height]).toEqual([2, 3]);
    expect(r90.dots[0 * 2 + 1]).toBe(1); // canto superior esquerdo vai para o superior direito
    const r180 = rotateMono(b, 180);
    expect(r180.dots[1 * 3 + 2]).toBe(1);
    const r270 = rotateMono(b, 270);
    expect(r270.dots[2 * 2 + 0]).toBe(1);
    expect(rotateMono(b, 0)).toBe(b);
  });

  it("empacota 1 bit por ponto, bit alto à esquerda", () => {
    const { bytesPerRow, rows } = monoToHexRows(bmp(["#........#", ".........."]));
    expect(bytesPerRow).toBe(2);
    expect(rows).toEqual(["8040", "0000"]);
  });

  it("gera o programa ZPL completo com ^GFA, escurecimento e cópias", () => {
    const zpl = monoToZpl(bmp(["#.......", "########"]), {
      darkness: 50,
      copies: 2,
      compress: false,
    });
    expect(zpl).toBe("^XA^CI28^PW8^LL2^LH0,0^MD30^FO0,0^GFA,2,2,1,80FF^FS^PQ2^XZ");
  });

  it("a compressão ACS é sem perdas", () => {
    const rows = [
      "00000000",
      "FFFFFFFF",
      "FFFFFFFF",
      "80000000",
      "AAAAAAA0",
      "0F0F0000",
      "0F0F0000",
      "12345678",
    ];
    const packed = compressHexRows(rows);
    expect(packed.length).toBeLessThan(rows.join("").length);
    expect(expandCompressedRows(packed, 4)).toEqual(rows);
  });

  it("a compressão aguenta linhas longas (contadores acima de 20 e de 400)", () => {
    const long = "A".repeat(450) + "F".repeat(30) + "0".repeat(20);
    const rows = [long, "C".repeat(500)];
    const packed = compressHexRows(rows);
    expect(expandCompressedRows(packed, 250)).toEqual(rows);
  });
});

describe("escolha do caminho de impressão", () => {
  it("detecta a plataforma pelo navegador", () => {
    expect(detectPlatform("Mozilla/5.0 (Linux; Android 14; SM-T225) Chrome/131")).toBe("android");
    expect(detectPlatform("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131")).toBe("windows");
    expect(detectPlatform("Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)")).toBe("ios");
    expect(detectPlatform("Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)")).toBe("mac");
  });

  it("Android com WebUSB vai direto na Zebra", () => {
    const p = choosePrintDriver("AUTO", { platform: "android", webUsb: true, usbPaired: false });
    expect(p.driver).toBe("WEBUSB_ZPL");
    expect(p.fallbacks).toEqual(["BROWSER", "PDF"]);
  });

  it("Windows usa o navegador com o driver (a USB fica presa ao driver)", () => {
    const p = choosePrintDriver("AUTO", { platform: "windows", webUsb: true, usbPaired: false });
    expect(p.driver).toBe("BROWSER");
  });

  it("Windows com impressora já autorizada no WebUSB usa ZPL", () => {
    const p = choosePrintDriver("AUTO", { platform: "windows", webUsb: true, usbPaired: true });
    expect(p.driver).toBe("WEBUSB_ZPL");
  });

  it("escolha manual indisponível cai no próximo e explica", () => {
    const p = choosePrintDriver("WEBUSB_ZPL", {
      platform: "android",
      webUsb: false,
      usbPaired: false,
    });
    expect(p.driver).toBe("BROWSER");
    expect(p.reason).toMatch(/indisponível/);
  });

  it("crachá completo nunca vai por ZPL; iPhone/iPad preferem PDF", () => {
    expect(
      choosePrintDriver("AUTO", { platform: "android", webUsb: true, usbPaired: true }, "BADGE")
        .driver,
    ).toBe("BROWSER");
    expect(
      choosePrintDriver("AUTO", { platform: "ios", webUsb: false, usbPaired: false }).driver,
    ).toBe("PDF");
    expect(
      choosePrintDriver("PDF", { platform: "android", webUsb: true, usbPaired: true }).driver,
    ).toBe("PDF");
  });
});

describe("totem", () => {
  const rand = (() => {
    const r = seeded(7);
    return (max: number) => Math.floor(r() * max);
  })();

  it("gera código de pareamento legível e normaliza o que foi digitado", () => {
    const code = makePairingCode(rand);
    expect(code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    expect(code).not.toMatch(/[01IOL]/);
    expect(normalizePairingCode(code.toLowerCase().replace("-", " "))).toBe(code.replace("-", ""));
    expect(normalizePairingCode("ABC")).toBeNull();
    expect(normalizePairingCode("ABCD-EFG1")).toBeNull(); // "1" não existe no alfabeto
  });

  it("bloqueia depois do limite de falhas na janela e libera quando elas saem", () => {
    const now = new Date("2026-12-01T12:00:00Z");
    const ago = (min: number) => new Date(now.getTime() - min * 60_000);
    const failures = [ago(9), ago(8), ago(1)];
    expect(attemptVerdict({ failures, limit: 4, now }).allowed).toBe(true);
    const v = attemptVerdict({ failures, limit: 3, now });
    expect(v.allowed).toBe(false);
    if (!v.allowed) expect(v.retryAfterMs).toBe(60_000); // a de 9 min sai em 1 min
    // Falhas antigas (fora da janela de 10 min) não contam
    expect(attemptVerdict({ failures: [ago(30), ago(20), ago(11)], limit: 3, now }).allowed).toBe(
      true,
    );
  });

  it("bilhete de confirmação: assinado, preso ao totem e com validade", () => {
    // Assinatura de teste (soma polinomial) — no servidor é HMAC-SHA256
    const sign = (s: string) =>
      [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 1_000_000_007, 7).toString(36);
    const now = new Date("2026-12-01T12:00:00Z");
    const t = {
      kioskId: "k1",
      registrationId: "r1",
      method: "FACE" as const,
      expiresAt: now.getTime() + KIOSK_TICKET_TTL_MS,
    };
    const raw = encodeKioskTicket(t, sign);
    expect(decodeKioskTicket(raw, "k1", now, sign)).toEqual(t);
    expect(decodeKioskTicket(raw, "k2", now, sign)).toBeNull(); // outro totem
    expect(decodeKioskTicket(raw, "k1", new Date(t.expiresAt + 1), sign)).toBeNull(); // vencido
    expect(decodeKioskTicket(raw.replace("r1", "r2"), "k1", now, sign)).toBeNull(); // adulterado
    expect(decodeKioskTicket("lixo", "k1", now, sign)).toBeNull();
  });

  it("antifraude: segunda via só com permissão e nova confirmação", () => {
    const base = { printEnabled: true, allowReprint: false, reprintConfirmed: false };
    expect(kioskPrintDecision({ ...base, printCount: 0 })).toEqual({ print: true, reprint: false });
    expect(kioskPrintDecision({ ...base, printCount: 1 })).toEqual({
      print: false,
      reason: "ALREADY_PRINTED",
    });
    expect(kioskPrintDecision({ ...base, allowReprint: true, printCount: 1 })).toEqual({
      print: false,
      reason: "REPRINT_NEEDS_CONFIRMATION",
    });
    expect(
      kioskPrintDecision({ ...base, allowReprint: true, reprintConfirmed: true, printCount: 1 }),
    ).toEqual({ print: true, reprint: true });
    // Limite rígido de vias no totem
    expect(
      kioskPrintDecision({ ...base, allowReprint: true, reprintConfirmed: true, printCount: 2 }),
    ).toEqual({ print: false, reason: "ALREADY_PRINTED" });
    expect(kioskPrintDecision({ ...base, printEnabled: false, printCount: 0 })).toEqual({
      print: false,
      reason: "PRINT_OFF",
    });
  });
});

describe("busca do balcão", () => {
  const rows = [
    {
      id: "1",
      name: "José Antônio Araújo",
      email: "jose@frigorifico.com.br",
      phone: "+55 (11) 98765-4321",
      jobTitle: "Diretor Comercial",
      company: "Frigorífico São João",
      shortCode: "482913",
      category: "Expositor",
    },
    {
      id: "2",
      name: "Maria Conceição",
      email: "maria@exemplo.com",
      phone: "61 99999-0000",
      jobTitle: "Analista",
      company: "Açougue Central",
      shortCode: "100200",
    },
  ].map(indexRow);

  it("ignora acentos e caixa", () => {
    expect(searchDesk(rows, "jose antonio").map((r) => r.id)).toEqual(["1"]);
    expect(searchDesk(rows, "ACOUGUE").map((r) => r.id)).toEqual(["2"]);
    expect(searchDesk(rows, "conceicao").map((r) => r.id)).toEqual(["2"]);
  });

  it("acha por e-mail, cargo, empresa, telefone e código", () => {
    expect(searchDesk(rows, "maria@exemplo").map((r) => r.id)).toEqual(["2"]);
    expect(searchDesk(rows, "diretor").map((r) => r.id)).toEqual(["1"]);
    expect(searchDesk(rows, "são joão").map((r) => r.id)).toEqual(["1"]);
    expect(searchDesk(rows, "98765").map((r) => r.id)).toEqual(["1"]);
    expect(searchDesk(rows, "100200").map((r) => r.id)).toEqual(["2"]);
    expect(searchDesk(rows, "")).toEqual([]);
    expect(searchDesk(rows, "inexistente")).toEqual([]);
  });

  it("reconhece o que veio do leitor (QR ou código)", () => {
    expect(looksLikeScan("482913")).toBe(true);
    expect(looksLikeScan("https://abiec.mais.tur.br/c/Ab3dEf7hJk9mNp2qRs4tUv")).toBe(true);
    expect(looksLikeScan("Ab3dEf7hJk9mNp2qRs4tUv")).toBe(true);
    expect(looksLikeScan("maria")).toBe(false);
    expect(looksLikeScan("diretor comercial")).toBe(false);
  });

  it("agrupa o lote por empresa em ordem alfabética, sem empresa no fim", () => {
    const g = groupByCompany([
      { name: "Zé", company: "Beta" },
      { name: "Ana", company: "" },
      { name: "Bia", company: "Ácido" },
      { name: "Caio", company: "beta" },
      { name: "Abel", company: "Beta" },
    ]);
    expect(g.map((x) => x.company)).toEqual(["Ácido", "Beta", ""]);
    expect(g[1]!.rows.map((r) => r.name)).toEqual(["Abel", "Caio", "Zé"]);
  });
});

describe("modelos de etiqueta por tamanho", () => {
  it.each(LABEL_SIZES)("$width × $height mm é válido e cabe na página", ({ width, height }) => {
    const def = parseDefinition(labelStarter(width, height));
    expect(def.page).toMatchObject({ width, height });
    const problems = validateLayout(def, (k) => !!getField(k)).filter(
      (w) => w.code === "OUTSIDE_PAGE" || w.code === "UNKNOWN_FIELD",
    );
    expect(problems).toEqual([]);
  });

  it("sem QR, o texto ocupa a largura toda", () => {
    const def = parseDefinition(labelStarter(80, 40, { qr: false }));
    expect(def.elements.some((e) => e.type === "qrcode")).toBe(false);
    const name = def.elements.find((e) => e.id === "name");
    expect(name && "w" in name ? name.w : 0).toBeGreaterThan(70);
  });
});

describe("link da recepção", () => {
  it("expira e pode ser revogado", () => {
    const now = new Date("2026-12-01T12:00:00Z");
    expect(staffLinkState({ expiresAt: new Date("2026-12-02"), revokedAt: null }, now)).toBe(
      "ACTIVE",
    );
    expect(staffLinkState({ expiresAt: new Date("2026-11-30"), revokedAt: null }, now)).toBe(
      "EXPIRED",
    );
    expect(staffLinkState({ expiresAt: new Date("2026-12-02"), revokedAt: now }, now)).toBe(
      "REVOKED",
    );
  });
});
