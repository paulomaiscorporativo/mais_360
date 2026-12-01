# Equipes de eventos — guia do gestor e do colaborador

Módulo `EVENT_TEAMS` ("Equipes de eventos"), com o recurso de projeto `STAFFING` ("Escala da
equipe"). Substitui o sistema legado `escala` (gestores, colaboradores, eventos, recursos,
empréstimos, afastamentos e chat), integrado aos projetos da plataforma.

## Onde fica cada coisa

| O quê                                                  | Onde                                                       | Quem                                                         |
| ------------------------------------------------------ | ---------------------------------------------------------- | ------------------------------------------------------------ |
| Banco de equipe, afastamentos, calendário, recursos    | `/console/<assinante>/equipes` (menu "Equipes de eventos") | Gestores de equipe do assinante                              |
| Empréstimos entre gestores                             | `/console/<assinante>/equipes/emprestimos`                 | Gestores                                                     |
| Horas por colaborador (CSV)                            | `/console/<assinante>/equipes/horas`                       | Gestores                                                     |
| Designar gestores                                      | `/console/<assinante>/equipes/gestores`                    | Dono e administrador do assinante                            |
| Escala do projeto (turnos, avisos, recursos, check-in) | aba **Escala** do projeto                                  | Editar: gestor com acesso ao projeto. Ver: quem vê o projeto |
| Área do colaborador (celular)                          | `/escala/<assinante>`                                      | O próprio colaborador, sem senha                             |

## Hierarquia e isolamento

A equipe pertence ao **assinante** (a mesma equipe da Mais Corporativo trabalha nos eventos de
vários clientes). `CrewMember`, `CrewResource`, `CrewAbsence`, `CrewLoan` e `CrewManager` têm
`workspaceId` e são acessados por `crewDb(ctx)` (`apps/web/src/server/teams.ts`), que injeta o
filtro como o `tenantDb` faz para os clientes. Um assinante nunca vê a equipe de outro.

O que é ligado a projeto — `StaffAssignment` (escala), `StaffShift` (turno), `ResourceBooking`
(reserva) e `StaffNotice` (aviso) — carrega `tenantId` **e** `workspaceId`: nas telas do projeto
passa pelo `tenantDb`; nos conflitos entre projetos de clientes diferentes, pelo assinante.

## Ligando o módulo

1. O plano do assinante precisa incluir `EVENT_TEAMS` (seed: planos Profissional e Enterprise;
   o Essencial não). Isso libera as telas do assinante e a área do colaborador.
2. Em cada cliente que terá escala, libere "Equipes de eventos" em **Módulos**.
3. No projeto, ligue **Escala da equipe** nas configurações. A aba "Escala" aparece.

Sem o módulo no plano, `/console/<ws>/equipes` e `/escala/<ws>` respondem 404. Sem o recurso no
projeto, a aba some e as actions recusam (checagem no servidor, `requireStaffingWriter`).

## Gestores e responsáveis

- **Dono e administrador** do assinante gerenciam tudo (autoridade `admin`).
- **Gestor de equipe** é um membro do assinante designado em "Gestores" (`CrewManager`;
  regra em `@mais/core/access` → `crewAuthority`). Quem ele cadastra fica sob a
  responsabilidade dele.
- Cada pessoa pode ter um **gestor responsável** (`ownerUserId`). Pessoa sem responsável pode
  ser escalada por qualquer gestor.

### Empréstimo entre gestores

Para escalar alguém de outro gestor, peça um empréstimo para o período (datas inclusivas, até
120 dias). O responsável (ou um admin) aprova ou recusa; quem pediu, o responsável ou um admin
podem cancelar/encerrar. Tudo vai para o `AuditLog` (`crew.loan.*`). A resposta é condicional no
banco: aprovar e recusar ao mesmo tempo → só uma vale. A escala só aceita o turno se houver
empréstimo **aprovado** para quem escala cobrindo todos os dias do turno.

## Escala, turnos e confirmação

1. **Adicionar à escala**: escolha a pessoa (a lista mostra a disponibilidade no período do
   projeto) e a função no projeto.
2. **Adicionar turno**: data, início e fim **no fuso do projeto** (`Project.timezone` ou o do
   cliente). Fim menor que o início = vira a noite. Máximo de 24h por turno.
3. **Enviar convites**: avisa quem está pendente e já tem turnos.
4. O colaborador **confirma** ou **recusa** (com motivo) pela área dele. O gestor também pode
   registrar a resposta recebida por telefone, pedir reconfirmação, reconvidar ou retirar.

Situações: `PENDING` (aguardando) → `ACCEPTED` | `DECLINED`; `CANCELED` = retirado pelo gestor.
Mudar o horário ou incluir turno numa escala confirmada **volta para pendente** e avisa a
pessoa (regras em `@mais/core/teams/status.ts`).

## Regras de conflito (`@mais/core/teams/conflicts.ts`)

| Situação                                                       | Efeito   |
| -------------------------------------------------------------- | -------- |
| Mesma pessoa com turnos sobrepostos (qualquer projeto/cliente) | Bloqueia |
| Férias ou atestado em algum dia (local) do turno               | Bloqueia |
| Folga ou outro afastamento                                     | Avisa    |
| Cadastro inativo ou removido                                   | Bloqueia |
| Descanso menor que 11h entre jornadas (colaborador fixo)       | Avisa    |
| Turno com mais de 12h                                          | Avisa    |
| Recurso já reservado no período                                | Bloqueia |
| Recurso em manutenção ou fora de uso                           | Bloqueia |
| Pessoa de outro gestor sem empréstimo aprovado                 | Bloqueia |

Avisos pedem "Salvar mesmo assim" (registrado no `AuditLog` com os tipos de aviso aceitos).
Sobreposição compara instantes UTC (projetos em fusos diferentes conflitam certo); afastamentos
comparam os **dias locais** que o turno toca. Turnos de escalas recusadas ou retiradas não ocupam
a pessoa.

**Dupla reserva:** gravar turno ou reserva pega uma trava transacional do PostgreSQL por pessoa
ou recurso (`pg_advisory_xact_lock`) antes de ler os conflitos (`server/teams-core.ts`). Testado
em `apps/web/src/server/teams.itest.ts` com gravações simultâneas.

## Afastamentos e calendário

Afastamentos são dias inteiros (férias, atestado, folga, outro), registrados na página da pessoa.
Ao registrar, o sistema avisa se já há turnos marcados nesses dias. O **calendário** mostra o mês
(grade no desktop, agenda por dia no celular), para toda a equipe ou uma pessoa.

## Recursos

Veículos, tablets, impressoras, rádios, totens, notebooks. Cadastro no assinante; reserva na aba
Escala do projeto, com retirada e devolução (pode durar vários dias, até 45).

**Vínculo com totem:** se algum cliente tem Autoatendimento ativo, o recurso pode apontar para um
`KioskDevice` (campo `kioskDeviceId`, **sem chave estrangeira** de propósito). Nenhum módulo
depende do outro; se o totem for removido, o vínculo só deixa de mostrar o nome.

## Área do colaborador (`/escala/<assinante>`)

- Entrada **sem senha**: a pessoa informa e-mail ou celular e recebe um código de 6 dígitos e um
  link mágico. A resposta é sempre igual (não revela quem está cadastrado). Código e link valem
  15 min, uso único, 5 tentativas erradas invalidam; só os hashes ficam no banco
  (`CrewAccessCode`). Nunca CPF como senha.
- O link mágico abre uma página com o botão "Entrar" (a pré-visualização do WhatsApp não gasta o
  link). Sessão revogável `Session` do tipo `CREW`, em cookie próprio (`mais_crew`), 30 dias.
- O gestor copia o link da área na página da pessoa e pode **encerrar as sessões** dela.
- Mostra: escalas a responder, próximos turnos (data, horário, local, ponto de encontro),
  avisos do projeto, QR de check-in, afastamentos e escalas encerradas.
- O código é entregue pela fila `crew.access` do worker, pelo SMTP e WhatsApp **globais** — é
  mensagem de sistema e funciona sem o módulo Comunicação.

## Avisos e notificações (integração com Comunicação)

O chat interno do legado virou **avisos** por projeto (para toda a equipe ou para uma pessoa).

| Acontecimento                       | Com Comunicação ativa no cliente      | Sem Comunicação                 |
| ----------------------------------- | ------------------------------------- | ------------------------------- |
| Convite (botão "Enviar convites")   | E-mail + WhatsApp                     | Fica na área do colaborador     |
| Alteração de turno / retirada       | E-mail + WhatsApp                     | Fica na área                    |
| Aviso publicado                     | E-mail + WhatsApp                     | Fica na área                    |
| Lembrete D-1 e H-x (só confirmados) | Worker `crew.reminders`, a cada 5 min | Não sai (a área mostra o turno) |

As mensagens usam o canal (SMTP/WhatsApp) do cliente/projeto, a mesma fila
(`messaging.delivery.send`), a janela de horário e o `dedupeKey` único
(`crew.<motivo>:<id>[:versão]:<canal>`): reenviar a mesma versão da escala não duplica. O
colaborador não é uma `Person` do cliente; a entrega leva o destinatário no payload
(`recipient`, `packages/messaging/src/crew.ts`). Lembretes configuram-se na aba Escala (véspera
liga/desliga; 0–12h antes), guardados em `Project.settings.staffing`.

## Check-in da equipe

Na aba Escala: botões **Chegada/Saída** por turno (só perto do horário: 3h antes até 3h depois)
ou o campo **Check-in da equipe**, que aceita o QR `EQ-XXXXXXXX` mostrado na área do
colaborador (leitor USB digita e tecla Enter). Gravação condicional: leituras simultâneas
registram uma vez. Não depende do Credenciamento; um leitor do credenciamento pode reconhecer o
prefixo `EQ-` e chamar `checkInCrew` (`server/teams-core.ts`) — preparado, não ligado.

## Relatórios

- **Escala do projeto:** CSV sempre; Excel (.xlsx) e página para imprimir/salvar em PDF quando o
  módulo **Vouchers e documentos** está ativo no cliente. Contatos só saem para gestores. Auditado.
- **Horas por colaborador** no mês (escaladas e com check-in), em tela e CSV.

## Para testar localmente

```bash
npm run db:seed && npm run db:seed:demo   # cria a equipe demo (seed-demo-teams.ts)
cd apps/web && npx next dev -p 3402
```

- Admin: `admin.assinante@demo.test` / `Demo@2026!` → menu **Equipes de eventos**.
- Gestor designado: `operador.assinante@demo.test` (só vê ABIEC; tem um pedido de empréstimo).
- Escalas: ABIEC → Jantar Anual ABIEC 2026 → **Escala**; ABRADILAN → Convenção ABRADILAN 2026.
- Área do colaborador: `/escala/mais-corporativo`, contato `eduardo@equipe.demo.test` (o código
  chega pelo SMTP local — Mailpit em `http://localhost:8025` — com o worker rodando:
  `npm run dev:worker`).

## Pendências conhecidas

- Lembrete por WhatsApp respeita a janela de horário do número (anti-bloqueio): um lembrete H-x
  de madrugada espera a janela abrir e pode sair depois do início do turno. A véspera cobre.
- Integração do leitor do Credenciamento com o prefixo `EQ-` (aguarda a frente de credenciamento).
- Escala por **posições** (vagas abertas a preencher) e troca de turno entre colaboradores.
- O assinante não tem fuso próprio: calendário geral e "afastado hoje" usam `DEFAULT_TIMEZONE`.
- Importação da base do legado `escala` (MySQL) — sem senhas, só pessoas, recursos e afastamentos.
