# Progresso — Mais 360

Registro de onde o desenvolvimento está, para retomar sem perda (inclusive após
interrupção por limite de uso). Atualizado a cada etapa concluída.

## Estado em 19/11/2026

### Concluído e integrado no `main` — Fase 1 (fundação) completa

- Fundação do monorepo, CI (unitários + integração + build), ADRs 0001–0003, `CLAUDE.md`,
  `docs/DESIGN.md`, `docs/BLUEPRINT.md`, `docs/MAPEAMENTO-LEGADO.md`.
- **Frente 1 — Interface:** design system, shell responsivo, autenticação com sessão revogável,
  resolução de cliente por hostname (`proxy.ts`), console (plataforma, assinante, assistente de
  cliente, página do cliente), área pública do cliente, seed (planos, Mais Corporativo, ABIEC, ABRADILAN).
- **Frente 2 — Comunicação:** núcleo, `@mais/messaging`, `@mais/worker` (fila com SKIP LOCKED).
- **Frente 3 — Documentos:** núcleo, `@mais/documents` (PDF UTF-8, HTML térmico).
- **Frente 4 — Domínios:** 7 schemas, catálogo de serviços.
- 115 testes unitários + 22 de integração; tipagem limpa em todos os pacotes; build de produção ok.
- Rodar local: `npm run db:up`, depois `npx next start -p 3360` em `apps/web` (após `npm run build`)
  ou `npm run dev`. Login inicial: `SEED_MASTER_EMAIL` / `SEED_MASTER_PASSWORD` do `.env`.

### Pendências conhecidas da Fase 1

- Upload de arquivos (logo, banner) e rota `/api/files/<id>`.
- Rota HTTP do webhook de status do WhatsApp/Meta.
- Edição/suspensão de assinante e plano.
- Páginas bloqueadas respondem HTTP 200 (mostram "não encontrado"); ideal 404.
- Limite de tentativas de login em memória (mover para o banco ao escalar horizontalmente).
- `packages/db/src/index.ts` usa `export *` do Prisma (aviso do Turbopack).

## Fase 2 — em andamento

**Onda 1 — concluída e integrada (19/11/2026):**

- Projetos (assistente por tipologia), pessoas (dedupe, LGPD), inscrições (importação XLSX/CSV,
  lote), formulário público com QR, arquivos `/api/files`, webhook do WhatsApp, 404 real.
  Contrato da Onda 2 em `docs/CONTRATO-PROJETOS.md` (`requireProject*`, `PROJECT_NAV` com `ready`).
- Comunicação: canais, modelos, assistente de campanha com acompanhamento ao vivo, réguas (tela).
- Documentos: biblioteca e editor visual; contrato em `docs/CONTRATO-DOCUMENTOS.md`
  (`renderForRegistrations`).
- 132 testes unitários; tipos, lint e build limpos. Usuários demo: `docs/USUARIOS-DEMO.md`.

**Pendências da Onda 1:** job do worker que executa as réguas; paginação real das listas;
importação grande como job; storage dos documentos usar a camada de arquivos da 2A
(`server/files.ts`). (A credencial `/c/<token>` foi resolvida na Onda 2.)

**Onda 2 — par 1 concluído e integrado (19/11/2026):**

- `d-grupos`: voos (fuso por aeroporto, status ao vivo), hospedagem e rooming (impressão e XLSX),
  roteiro com público segmentado, checklist, mural com aviso por e-mail/WhatsApp, suporte,
  documentos do viajante (exigências, validade de passaporte), vouchers (lote > 10 vira job
  `vouchers.issue`) e portal do viajante `/t/<cliente>/v` (link pessoal por e-mail).
- `e-convites`: empresas com cota, convites, mapa de mesas (toque e teclado), convite/credencial
  `/t/<cliente>/c/<token>` com RSVP e agenda, portal da empresa `/t/<cliente>/empresa` (sessão
  COMPANY própria), check-in idempotente com leitor de QR, relatórios com CSV.
- Sem mudança de schema. 183 testes unitários + 27 de integração (22 no db, 5 de check-in no web);
  check, build limpos. Formatação de docs normalizada; `pdf.worker.min.mjs` e `next-env.d.ts`
  fora do Prettier.

**Pendências do par 1:**

- Worker sem handler de `flights.refresh`; fila `vouchers.issue` consumida pela web (mover render
  para pacote e handler para o worker).
- Suporte sem envio de anexo pela conversa; upload limitado a 6 MB na tela (limite das actions).
- Rooming impressa fora dos tokens do design system.
- Falta integração com banco para portal do viajante e vouchers.
- Convites: sem mensagem automática ao confirmar, sem reenvio pelo portal da empresa,
  recuperação de senha da empresa feita pela organização.
- Banco de dev sem projetos de viagem/evento com dados: telas não testadas com dados reais.

**Frente `f2-ordenacao` — ordenação configurável das listas (19/11/2026):**

- Regra pura `@mais/core/sorting` (SortSpec até 3 níveis, agrupamento, quebra de página,
  presets, comparação pt-BR, vazios no fim, ajuste aos recursos do projeto) com testes.
- Cascata plataforma → cliente (`Tenant.settings`, migração `configuracoes_do_cliente`) →
  projeto (`Project.settings.sorting`) → escolha na hora (`?ordem=`). Telas: aba
  "Ordenação" do cliente e seção nas configurações do projeto; `BatchSortBar` na geração.
- Aplicada em relatórios/CSV de convites (sem coluna de mesa sem `TABLES`), lista de
  check-in impressa, documentos em lote (`inscricoes/documentos`), vouchers e rooming.
- Variáveis de mensagem condicionadas a recursos (`availableMessageFields`,
  `unavailableFieldsIn`); o editor esconde as indisponíveis e avisa.

**Onda 2 — par 2 concluído e integrado (19/11/2026):**

- `f2-linha-direta` (Mais 360 Travel, viagens corporativas): regras puras em
  `@mais/core/corporate-travel` (solicitação multitrecho, protocolo `VC-AAAA-NNNNNN`, status,
  política de viagem com violações em português, aprovação por alçada em níveis, cotações
  comparáveis) com testes; console `clientes/<cliente>/viagens-corporativas` (fila com filtros,
  registro pela equipe, detalhe com responsável, cotações lado a lado com linhas por serviço,
  envio por e-mail/WhatsApp via fila, escolha em nome do solicitante, aprovação, reserva manual
  com localizadores e anexos, linha do tempo; aprovações; política e modo de aprovação; acessos
  dos associados); área do associado `/t/<cliente>/viagens` (sessão PERSON revogável, troca da
  senha provisória, minhas solicitações, nova solicitação, escolha com justificativa,
  cancelamento, documentos). Sem mudança de schema. Demo em `docs/USUARIOS-DEMO.md`.
- `f2-migracao`: pacote `@mais/migrate` (`npm run migrate:legacy -- --source <db> --tenant <slug>
[--dry-run] [--only …]`), lê o SQLite do legado só para leitura, idempotente (chave legada),
  preserva tokens/códigos dos convites, não reaproveita PIN = CPF, não dispara mensagens,
  relatório JSON em `tmp/migracao/`. Redirecionamento dos endereços antigos no `proxy.ts`.
  Guia em `docs/MIGRACAO.md`. Protocolo da linha direta usa a regra do core.
- Status de voo ao vivo: handler `flights.refresh` no worker (Apify
  `apt_marble/flight-status-tracker`, mesmo da ABIEC; uma chamada por data de operação) e
  varredura a cada 5 min dos voos de 6 h antes da partida a 2 h depois da chegada. Precisa de
  `APIFY_TOKEN` no `.env`; sem ele o worker apenas avisa e não consulta.
- 273 testes unitários + 30 de integração; check e build limpos.

**Pendências da linha direta:** aviso ao aprovador e à equipe por e-mail (o motor de comunicação
só envia a Person/inscrição; hoje eles veem na fila e na caixa de aprovações); edição da
solicitação pelo associado enquanto nova; link de aprovação por e-mail (`TravelApproval.tokenHash`);
reenvio da senha provisória por e-mail; modelos de mensagem do cliente para as finalidades
`TRAVEL_*` (hoje o texto é fixo no código); fase 6: centros de custo, várias etapas e alçadas por
valor na tela, despesas e relatórios de conformidade.

**Pendências da migração:** redirecionar `/app/…` (área do associado), `/login` e `/c/<código>`
do credenciamento; convites de associado pendentes não migram (reemitir); campos posicionados dos
vouchers refazer no editor; migração real exige exportar os bancos do VPS (`docs/MIGRACAO.md`).

**Frente `f3-assinantes` — assinantes e domínios (23/11/2026):**

- Página do assinante no console da plataforma (`/console/plataforma/assinantes/<ws>`): dados,
  plano, extensão do teste, situação com motivo e confirmação (ativar, pagamento pendente,
  suspender, reativar, cancelar), clientes, uso de 30 dias e histórico (AuditLog). Só
  SUPERADMIN altera; SUPPORT consulta. Regras em `@mais/core/workspaces`.
- Efeito no servidor (ADR 0004): `defineAction` marca toda action como escrita e
  `requireWorkspace`/`requireTenant` recusam escrita com o assinante suspenso (actions de
  consulta com `{ readOnly: true }`; uploads com `asWrite`). Faixa de aviso no console do
  assinante; cancelado sem acesso ao console e com as áreas públicas fora do ar.
- Domínios próprios na ficha do cliente (aba Domínios): cadastro validado, instruções de DNS
  (CNAME + TXT `_mais360`) com copiar, verificar agora, principal, remover. Worker: fila
  `domains.verify` + varredura (pendentes a cada 5 min por 7 dias; verificados 1×/dia; perda de
  apontamento → FAILED e links voltam ao subdomínio). Roteamento, links e e-mails só usam
  domínio VERIFIED. `GET /api/tls/ask` para o on-demand TLS do Caddy. Guia em
  `docs/DOMINIOS.md`. Migrações `situacao_do_assinante` e `dominios_do_cliente`; variáveis
  `CUSTOM_DOMAIN_TARGET` e `DNS_SERVERS`.

**Pendências de assinantes e domínios:** cobrança automática (provedor) e régua de
inadimplência; aviso por e-mail ao assinante quando a situação muda e ao administrador quando
um domínio falha; esconder botões de edição no modo somente leitura (hoje o servidor recusa e a
faixa avisa); limites do plano ainda não bloqueiam criação (só aparecem na página).

**Gestão de acessos (`f3-acessos`, 23/11/2026):**

- Modelo `UserAccessToken` (migração `acessos_de_usuarios`): convite de primeiro acesso (7 dias)
  e redefinição de senha (1 hora), só o hash SHA-256 no banco, uso único; emitir outro do mesmo
  propósito revoga os abertos. Regras puras em `@mais/core/access` (validade, papéis, último
  dono/superadmin, autoridade para desativar, papel efetivo por projeto, e-mails) com testes.
- Fila `auth.email` no worker (SMTP global, nome da marca no remetente; confere se o token ainda
  vale antes de enviar). O link do convite também aparece na tela para copiar.
- Senha provisória exibida na tela foi substituída por convite em: criar assinante (dono), criar
  cliente (admin) e adicionar membro. Quem já tem conta ativa recebe só o vínculo e um aviso.
- Rotas públicas `/entrar/convite/[token]`, `/entrar/esqueci` (resposta neutra, limite por IP e
  por e-mail) e `/entrar/redefinir/[token]` (revoga as outras sessões e entra).
- Equipes: `/console/[ws]/equipe` (assinante), `/console/plataforma/equipe` (só superadmin) e a
  do cliente reformulada (situação ativo/convite pendente/desativado, reenviar convite, link de
  redefinição, desativar/reativar, acesso por projeto com papel por projeto).
- Desativar a conta só quando o admin responde por todos os vínculos da pessoa; senão remove o
  vínculo do contexto atual. Desativar derruba as sessões na hora.
- Acesso por projeto aplicado no servidor (`projectRoleFor`, `requireProjectRole`,
  `visibleProjectsWhere` em `server/projects.ts`): páginas, actions de escrita, balcão e listas.
- Auditoria: `user.invite.send/resend`, `*.member.role/remove`, `user.deactivate/reactivate`,
  `user.password.reset.send`, `auth.password.reset(.request)`, `auth.invite.accept`,
  `tenant.member.projects`.

**Pendências da gestão de acessos:** MFA;
convites de membro de cliente por domínio do cliente (hoje o link usa `APP_URL`).

**Operação do worker (`f4-operacao`, 23/11/2026):**

- Migração `operacao_do_worker` (schema `ops.prisma`): `WorkerHeartbeat`, `ScheduledTask`,
  `RateLimitBucket`. Regras puras em `@mais/core/ops` (saúde, recuperação, máscara de dados
  pessoais, limite de tentativas, retenção, agendamento) com testes.
- Worker: sinal de vida a cada 30 s (renova a trava dos jobs em andamento e toca o arquivo do
  healthcheck), agendador de tarefas periódicas seguro com vários workers (`jobs.recover`,
  `domains.sweep`, `flights.sweep`, `ops.cleanup` — as varreduras de voos e domínios saíram do
  `setInterval`), limpeza diária em lotes, desligamento com prazo (`WORKER_SHUTDOWN_TIMEOUT_MS`)
  e recuperação de jobs de workers mortos (vira `DEAD` se era a última tentativa).
- Healthchecks: `apps/worker/src/health.ts` e `GET /api/health` (banco, 200/503).
- Limite de tentativas no Postgres (atômico, chave em hash), mesma interface agora assíncrona.
- Painel `/console/plataforma/operacao` (superadmin gerencia, suporte consulta): alertas,
  workers, filas, tarefas, jobs com filtros e payload mascarado, tentar de novo/descartar com
  auditoria (`ops.job.retry`, `ops.job.discard`), entregas com falha por canal. Guia em
  `docs/OPERACAO.md`.

**Pendências da operação:** alerta ativo (e-mail/Slack) quando o worker para; índice
`Job(status, updatedAt)` para a limpeza em bases grandes (fica em `messaging.prisma`); métricas
de vazão por fila; consumidor de `vouchers.issue` no worker.

**Motor das réguas (`f4-reguas`, 23/11/2026):**

- Regras puras em `@mais/core/automations` (instante no fuso do projeto com horário de verão,
  janela de 6 h e anti-avalanche via `activatedAt`, filtro, pendências de documentos, bloqueio
  por projeto arquivado/cliente inativo/assinante suspenso ou cancelado, chaves) com testes.
- Motor em `@mais/messaging/automations.ts`: filas `automations.event` (inscrição criada,
  confirmada, check-in — a web só enfileira) e `automations.run` (varredura a cada 5 min no
  worker, uma vez por régua+ocorrência), público em lotes, dedupe por régua+inscrição+canal
  [+ocorrência], puladas gravadas como SKIPPED. Opt-out de WhatsApp também nas transacionais.
- Gatilhos de viagem: `FLIGHT_DEPARTURE_BEFORE` (horas antes de cada voo),
  `PASSPORT_EXPIRING` e `DOCUMENTS_PENDING` (repetem até resolver, com teto). Campos
  `{{voo_*}}`, `{{pendencias}}`, `{{validade_passaporte}}`, `{{link_portal}}`.
- Tela: próximo envio, histórico, "Ver quem vai receber", "Enviar agora" (auditado), modelos
  iniciais de voo/documentos. Guia do operador em `docs/REGUAS.md`.
- Migração `reguas_de_viagem` (enum, `offsetHours`, `repeatEveryDays`, `maxSends`,
  `activatedAt`, `MessageDelivery.automationId`, finalidades `FLIGHT_REMINDER` e
  `TRAVEL_DOCUMENTS`).

**Pendências das réguas:** checklist operacional não gera lembrete ao viajante (itens não são
por inscrição); quem se inscreve depois de um disparo por data já feito não recebe aquele
disparo; regra "sem check-in" no filtro do pós-evento; aviso ao organizador quando uma régua
acumula falhas.

**Próximo:** deploy em produção já feito (ver `docs/DEPLOY.md`); seguem a migração real da
ABIEC/ABRADILAN e a Fase 3 (credenciamento e biometria, abaixo) com teste em hardware real.

Após cada par: integrar, gerar migração se houver mudança de schema, `npm run check` + build.

## Fase 3 — Credenciamento, totem, biometria e etiquetas (`f5-credenciamento`, 01/12/2026)

Trouxe para a plataforma o que já foi testado no sistema de convites (totem, facial, etiqueta
térmica), agora multiprojeto, por módulos e com auditoria. Guia do operador e configuração dos
aparelhos em `docs/CREDENCIAMENTO.md`.

- **Regras puras** em `@mais/core/accreditation` (com testes): comparação facial 1:N por
  distância com limiar (0,50 normal / 0,42 rigoroso) e folga (0,06), média de até 5 leituras,
  coerência das leituras do cadastro, prazo de exclusão; pareamento por código, bilhete assinado
  do totem, limite de tentativas, antifraude de reimpressão; bitmap → ZPL `^GFA` com compressão
  ACS, rotação; escolha do caminho de impressão; busca sem acento; modelos de etiqueta por
  tamanho; estado do link da recepção.
- **Motor de documentos:** `renderSvgPages` (SVG autossuficiente, fontes embutidas, rotação e
  ajuste fino) — o navegador desenha a 8 pontos/mm e envia ZPL pela USB.
- **Balcão** (`/credenciamento`): busca, check-in (o mesmo núcleo de convites — agora também por
  inscrição), "Credenciar e imprimir", segunda via com motivo, `BadgePrint` + `AuditLog`,
  devolução da via quando a impressora falha, crachá digital pela Comunicação (só com o módulo),
  rosto no balcão. Leitor USB: QR/código + Enter credencia direto.
- **Lista da recepção** por link sem login (hash do segredo, prazo, revogação, check-in e Excel
  opcionais) e exportação Excel agrupada por empresa.
- **Etiquetas:** modelo em uso, nova etiqueta por tamanho (100×50, 90×50, 80×40, 70×40, 60×40,
  60×30, 50×30), prévia fiel em 203 dpi, teste na impressora do aparelho, lote por empresa.
- **Impressão por aparelho:** WebUSB/ZPL (Android + Zebra no OTG), navegador no tamanho exato
  (Windows + driver, Chrome `--kiosk-printing`) e PDF; automático com troca manual.
- **Totens** (`/totens`): cadastro, pareamento por código de 8 caracteres (só hash), sessão
  própria do aparelho (`Session KIOSK`, cookie `mais_kiosk`), configuração completa e
  indicadores de 24 h. Tela pública `/t/<cliente>/totem`: rosto / QR / código no teclado →
  "É você?" (só nome e empresa) → check-in → etiqueta automática; volta sozinho ao início.
- **Biometria:** selfie com consentimento destacado na credencial digital (e convite a partir
  da inscrição), também no balcão; assinatura de 128 números calculada no navegador com
  face-api servido em `/vendor/face-api`, guardada cifrada (`ENCRYPTION_KEY`), nenhuma foto;
  `Consent BIOMETRIC` a cada cadastro/retirada; exclusão automática pelo worker (`face.sweep`
  → job `face.purge` com `uniqueKey`), apagar tudo pelo gestor.
- **Módulos sem dependência obrigatória:** `ACCREDITATION` deixou de exigir Comunicação e
  Documentos. Totem e facial só com `SELF_SERVICE_KIOSK` + recurso no projeto (checado no
  servidor); selfie só com `FACE_RECOGNITION`; mensagens só com Comunicação.
- Migrações `credenciamento_drivers_de_impressao` e `credenciamento_totem_facial`.
- Integração: `kiosk.itest.ts` (toques simultâneos, antifraude, via devolvida, biometria
  cifrada e isolada) e `face-purge.itest.ts` (worker).
- Dados de demonstração: `npm run seed:credenciamento -w @mais/db`.

**Pendências do credenciamento:** teste com hardware real (Galaxy Tab A7 Lite + Zebra ZD220 por
WebUSB; notebook Windows + driver + `--kiosk-printing`) e medição da velocidade do facial no
tablet; prova de vida é por piscada no navegador (dificulta foto impressa, não substitui prova
de vida passiva certificada); agente local de impressão (`LOCAL_AGENT`) não implementado; busca do
balcão filtra em memória (rever com `unaccent`/índice acima de ~30 mil inscritos); totem offline
não suportado; o leitor de acesso por área (`/acesso`) e networking seguem para outra frente.

## Equipes de eventos (frente `f5-equipes`, 01/12/2026)

Módulo novo `EVENT_TEAMS` + recurso de projeto `STAFFING`, inspirado no legado `escala`. Guia
completo em `docs/EQUIPES.md`.

- Schema `teams.prisma` (migração `equipes_de_eventos`): banco de equipe do **assinante**,
  gestores designados, código de acesso, afastamentos, empréstimos, escala, turnos, avisos,
  recursos e reservas. `SessionKind.CREW` para a área do colaborador.
- Regras puras em `@mais/core/teams` (sobreposição com fuso, conflitos, disponibilidade,
  transições de escala e empréstimo, lembretes, horas, calendário) + `@mais/core/access/crew`.
- Telas: `/console/<ws>/equipes` (pessoas, calendário, recursos, empréstimos, horas, gestores),
  aba **Escala** no projeto, área do colaborador `/escala/<ws>` (código/link mágico, sem senha).
- Dupla reserva com trava `pg_advisory_xact_lock` por pessoa/recurso; testes de integração em
  `apps/web/src/server/teams.itest.ts`.
- Integrações opcionais checadas no servidor: Comunicação (convites, alterações, avisos,
  lembretes D-1/H-x pelo worker `crew.reminders`), Documentos (exportação Excel/PDF; sem ele, CSV),
  Autoatendimento (vínculo opcional recurso → totem, sem FK). Equipes funciona sozinho.
- Seed: `EVENT_TEAMS` nos planos Profissional e Enterprise; dados demo em `seed-demo-teams.ts`.

**Pendências:** lembrete WhatsApp de madrugada espera a janela do número; leitor do
credenciamento reconhecer `EQ-`; vagas/posições e troca de turno; importação do legado.

## Como retomar

Ler este arquivo e `docs/BLUEPRINT.md` (seção 11, roteiro). Trabalho em frentes paralelas:
criar worktrees fora do projeto (`../plataforma_mais_wt/<frente>`), cada frente com arquivos
próprios, integrar com `git merge --no-ff` e rodar `npm run check` + build.

## Próximas etapas (depois da interface)

- Rotas HTTP pendentes: webhook de status do WhatsApp/Meta, arquivos públicos `/api/files/<id>`.
- Telas dos módulos: comunicação (modelos, campanhas), editor visual de documentos.
- Fase 2 do roteiro: migrar a ABIEC (viagens de grupo, convites, linha direta) sobre a fundação.
- Relacionar `DocumentTemplate`/`DocumentRender` e ids de arquivo/template no Prisma.
- ESLint nos pacotes além do web.
