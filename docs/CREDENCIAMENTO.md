# Credenciamento, totens, biometria e etiquetas

Guia do operador e da equipe técnica do evento. O que está aqui funciona no projeto quando o
cliente tem os módulos contratados e os recursos ligados em **Projeto › Configurações**:

| Recurso do projeto      | Módulo do cliente                       | Libera                                          |
| ----------------------- | --------------------------------------- | ----------------------------------------------- |
| Credenciamento          | Credenciamento e acesso                 | Balcão, lista da recepção, etiquetas, Excel     |
| Autoatendimento         | Autoatendimento e reconhecimento facial | Totens                                          |
| Reconhecimento facial   | Autoatendimento e reconhecimento facial | Rosto no totem, selfie na credencial e balcão   |
| (Comunicação, opcional) | Comunicação                             | Envio do crachá digital por e-mail e WhatsApp   |
| (Documentos, opcional)  | Vouchers e documentos                   | Modelos próprios de etiqueta e lote por empresa |

Sem Comunicação, nada é enviado: o código de 6 dígitos aparece para a equipe no balcão. Sem
Documentos, o balcão e o totem imprimem a etiqueta 80 × 40 mm padrão da plataforma. O check-in
é **um só**: balcão, totem, lista da recepção e convites gravam o mesmo credenciamento, que
aparece em todos os relatórios.

---

## 1. Balcão (`Projeto › Credenciamento › Balcão`)

1. Escolha uma vez como **este aparelho** imprime (botão da impressora, no topo). O automático
   usa a Zebra pela USB no Android e a impressora do sistema no Windows.
2. Busque por nome, e-mail, telefone, empresa, cargo ou código — acentos e maiúsculas não
   importam. Com o **leitor USB**, basta ler o QR do crachá digital: o leitor "digita" e dá
   Enter, e o balcão credencia direto.
3. Toque na pessoa e em **Credenciar e imprimir etiqueta** (ou **Só credenciar**).
4. **Segunda via** pede o motivo; fica registrada como reimpressão na auditoria.
5. Se a impressora não responder, a via não conta — é só tentar de novo.
6. **Enviar crachá digital** (com Comunicação) e **Rosto para o totem** (com reconhecimento
   facial; leia o texto de consentimento para a pessoa antes) ficam no painel da pessoa.
7. **Desfazer** corrige um check-in feito por engano.

## 2. Lista da recepção (equipe sem login)

`Credenciamento › Lista da recepção › Novo link`: dê um nome, escolha a validade (6 h a 1
semana) e se o link permite check-in e Excel. O endereço aparece **uma vez** — copie e envie à
equipe. A lista mostra nome, empresa, cargo, categoria, código e a situação do convite (sem
e-mail e telefone na tela). **Revogar** derruba o acesso na próxima ação. **Baixar Excel**
entrega a planilha agrupada por empresa, em ordem alfabética.

## 3. Etiquetas

`Credenciamento › Etiquetas`:

- **Modelo em uso:** o que balcão e totens imprimem. "Automático" usa o padrão do projeto, depois
  o do cliente, depois a etiqueta da plataforma.
- **Nova etiqueta:** escolha o tamanho do rolo (100×50, 90×50, 80×40, 70×40, 60×40, 60×30,
  50×30 mm). O modelo nasce com nome, empresa, cargo, faixa da categoria e QR + código; ajuste
  no editor visual (**Editar**), inclusive elementos só para certas categorias (ex.: faixa
  PALESTRANTE).
- **Prévia fiel:** "Ver como sai na térmica" mostra o bitmap 203 dpi em preto e branco — é
  exatamente o que vai para a Zebra.
- **Escurecimento:** ajuste fino de −30 a 30 (só na impressão pela USB).
- **Lote por empresa:** todas as etiquetas ativas, agrupadas por empresa, para deixar prontas
  antes do evento (térmica ou PDF).
- **Teste nesta impressora** e **página de calibração** (régua e cruz) antes de abrir as portas.

## 4. Totens

`Projeto › Totens`:

1. **Novo totem:** nome, local, formas de identificação (rosto, QR do crachá digital, código de
   6 dígitos), impressão, modelo, caminho de impressão, segunda via, confirmação, tempo de volta
   ao início e limite de erros de código.
2. **Gerar código de pareamento:** aparece um código de 8 caracteres (ex.: `K7QM-2XPA`), válido
   por 15 minutos e uma única vez. No aparelho, abra `https://<cliente>.<domínio>/totem` (ou
   `/t/<cliente>/totem` no ambiente local) e digite o código. Parear outro aparelho desconecta o
   anterior; **Desfazer pareamento** e **Desativar** derrubam o totem na hora.
3. Fluxo do visitante: boas-vindas → rosto, QR ou código → "É você?" (só nome e empresa) →
   check-in → etiqueta → "Retire sua etiqueta e cole no crachá". Sem toque, volta ao início.
4. **Antifraude:** a confirmação só vale com um bilhete assinado emitido na identificação (3 min,
   preso ao aparelho). Por padrão, a segunda via fica com o balcão; ligando "Permitir segunda
   via", o totem pergunta de novo e imprime no máximo uma via extra. Código/QR errado conta
   para o limite de erros (bloqueio por 10 minutos); rosto não reconhecido tem limite próprio,
   bem mais alto. Tudo vai para a auditoria e para os indicadores do totem.
5. Mudanças de configuração chegam ao totem em até 1 minuto (ele recarrega sozinho).

## 5. Reconhecimento facial (LGPD)

- **Consentimento específico e destacado**, registrado em `Consent` (finalidade BIOMETRIC,
  versão do texto, origem e IP). Quem não consente usa QR ou código.
- **Nada de foto:** o celular/tablet calcula a assinatura de 128 números com o face-api servido
  pela própria plataforma (`/vendor/face-api`, nenhum serviço externo). O servidor guarda só a
  assinatura, **cifrada** com `ENCRYPTION_KEY`.
- **Onde cadastrar:** na credencial digital (`/c/<token>`, seção "Check-in pelo rosto"; a
  inscrição pública leva até ela) ou no balcão.
- **Comparação** no servidor, só entre inscritos ativos do projeto. Rigor normal (distância até
  0,50) ou rigoroso (0,42), com folga até o segundo mais parecido (0,06): na dúvida, o totem pede
  QR ou código. Prova de vida opcional por piscada (dificulta foto impressa).
- **Exclusão automática** N dias após o fim do projeto (`Credenciamento › Biometria`, padrão 7,
  de 1 a 90): o worker verifica de hora em hora e apaga com registro na auditoria. A pessoa pode
  apagar a qualquer momento na credencial; o gestor pode apagar tudo do projeto.

---

## 6. Configuração dos aparelhos

### Tablet Android + Zebra por USB (WebUSB, sem driver) — recomendado para totem

Referência: Samsung Galaxy Tab A7 Lite + Zebra ZD220 203 dpi (ZPL).

1. Zebra em modo **ZPL** (padrão de fábrica da ZD220/ZD230). Calibre o sensor de etiqueta
   (segure o botão de avanço até piscar duas vezes) com o rolo certo instalado.
2. Cabo **USB-OTG** (USB-C macho → USB-A fêmea) ligando o tablet à Zebra.
3. **Google Chrome** atualizado. Abra o endereço do totem por **https** (WebUSB e câmera exigem
   contexto seguro).
4. No totem pareado, com o caminho "Automático" ou "Zebra direto pela USB", toque em
   **Conectar a impressora (equipe)** e escolha a Zebra. O Chrome lembra a autorização: depois
   disso, reconecta sozinho ao religar o cabo.
5. Modo quiosque: Configurações › Segurança › **Fixar janelas** (fixar app) com o Chrome em tela
   cheia; desative a suspensão de tela; brilho alto; som de toque baixo.
6. Teste: `Credenciamento › Etiquetas › Teste nesta impressora` (abra o console no próprio
   tablet uma vez) e um check-in pelo código.

### Windows + driver da Zebra (balcão e totem com computador)

No Windows o driver "segura" a USB: o WebUSB não consegue abrir a Zebra, e por isso o caminho
é a impressão pelo navegador.

1. Instale o **ZDesigner** (driver da Zebra) e crie a impressora. Em Preferências de impressão,
   defina o **tamanho da etiqueta** (ex.: 80 × 40 mm), escurecimento e velocidade; imprima a
   página de configuração.
2. Deixe a Zebra como **impressora padrão** do Windows.
3. Crie um atalho do Chrome com impressão silenciosa:

   ```
   "C:\Program Files\Google\Chrome\Application\chrome.exe" --kiosk-printing --kiosk https://<cliente>.<domínio>/totem
   ```

   Para o balcão, troque `--kiosk` + endereço do totem pelo endereço do console (sem
   `--kiosk`, para manter as abas). Feche **todas** as janelas do Chrome antes de abrir pelo
   atalho — a opção só vale se o Chrome iniciar com ela.

4. No aparelho, escolha "Impressora do sistema" (ou deixe no automático). A etiqueta sai em
   `@page` do tamanho exato, sem margens e sem diálogo.
5. Na primeira impressão, confira na janela de impressão (sem `--kiosk-printing`): margens
   **Nenhuma**, escala **100%**, papel igual ao da etiqueta. Use a **página de calibração** e o
   ajuste X/Y do modelo se a etiqueta sair deslocada.

### PDF (último recurso)

Qualquer aparelho: o PDF abre numa aba para imprimir ou salvar. Útil em iPhone/iPad e em
impressoras sem driver configurado.

### Câmera

Câmera (rosto e QR) só funciona em **https** (ou `localhost`). No totem, a câmera frontal lê o
QR do celular da pessoa e o rosto; mantenha o tablet na altura do rosto (≈1,50 m), com luz
frontal e sem contraluz.

---

## 7. Referência técnica

| Item                  | Onde                                                                                                                                                   |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Regras puras          | `packages/core/src/accreditation` (`@mais/core/accreditation`)                                                                                         |
| SVG da etiqueta       | `renderSvgPages` em `@mais/documents`                                                                                                                  |
| Rasterização + ZPL    | `apps/web/src/lib/printing/print-client.ts`, `zebra-usb.ts`                                                                                            |
| face-api no navegador | `apps/web/src/lib/face/face-client.ts`, `public/vendor/face-api` (MIT)                                                                                 |
| Biometria (servidor)  | `apps/web/src/server/face-core.ts` (cifra, 1:N com cache por projeto)                                                                                  |
| Totem (servidor)      | `apps/web/src/server/kiosk.ts` (sessão, bilhete), `kiosk-core.ts`                                                                                      |
| Exclusão automática   | `apps/worker/src/face-purge.ts` (tarefa `face.sweep`, job `face.purge`)                                                                                |
| Modelos               | `AccreditationSettings`, `StaffAccessLink`, `KioskDevice`, `BadgePrint`, `FaceEnrollment`                                                              |
| Auditoria             | `registration.checkin`, `badge.print`, `badge.reprint`, `badge.print.failed`, `face.enroll`, `face.remove`, `face.purge`, `kiosk.*`, `accreditation.*` |
