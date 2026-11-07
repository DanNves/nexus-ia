# Perfis do NEXUS — quem é quem e o que cada um faz

> Fonte única dos papéis. Complementa `CLAUDE.md` §3 (IA propõe, humano valida), §5 (fluxo), §9–10 (rotas e navegação) e §19 (permissão por objeto).
> Vigente desde 2026-11-03. Itens marcados *(proposta)* dependem de `CLAUDE.md` §30 #16.

## 1. Os três papéis

| Papel (na tela) | Perfil no código | Quem é | Em uma frase |
|---|---|---|---|
| **Solicitante** | `CLIENTE` | a pessoa ou área que precisa de um software (ex.: Marina, da Clínica Bem Viver) | **pede** e **acompanha** |
| **Equipe responsável** | `EQUIPE` | quem avalia, especifica, desenvolve e dá suporte (ex.: Rafael) | **avalia**, **valida** e **atende** |
| **Administrador** | `EQUIPE` + `admin` (`is_staff`) | alguém da equipe que também cuida da organização | tudo da equipe + **cadastra usuários, equipes (líderes e devs) e metodologias** |

- O código continua usando `CLIENTE` (enum do Django e do front); na interface o papel se chama **Solicitante**. "Cliente" na tela só aparece no sentido da organização atendida.
- **A IA não é um papel.** Ela só sugere (perguntas, cenário, protótipo, requisitos, sugestão de suporte); quem decide é sempre uma pessoa do papel indicado abaixo.
- Cadastro público cria sempre Solicitante. Equipe, função e administrador são definidos pelo administrador (Administração › Usuários).

### Função na equipe (2026-11-06)

Dentro do papel **Equipe responsável**, a pessoa pode ter uma **função** (`Usuario.funcao`), definida pelo administrador:

| Função (na tela) | No código | O que faz a mais |
|---|---|---|
| **Líder** | `LIDER` | lidera uma ou mais equipes e **vincula devs às demandas** |
| **Dev** | `DEV` | é vinculado às demandas que vai desenvolver (recebe aviso) e as encontra no filtro **Vinculadas a mim** |
| (nenhuma) | `''` | avalia, valida e atende, como antes |

- **Equipe** (`Equipe`): nome, descrição, pelo menos 1 líder e os devs. Uma pessoa pode estar em várias equipes. Equipes e metodologias nunca são apagadas: são **desativadas** (as demandas antigas guardam o nome).
- Quem está numa equipe ativa não muda de função, não é desativado e não vira solicitante: primeiro o administrador tira a pessoa da equipe.
- Solicitante nunca tem função. Administrador pode também ser líder (na demonstração, `EquipeAdmin`).

## 2. Visão ativa

Quem é da equipe alterna na navbar entre **Solicitante** e **Equipe**:
- **Visão Solicitante:** vê o NEXUS exatamente como um solicitante vê e pode abrir as próprias demandas (útil para demandas internas e para demonstrar).
- **Visão Equipe:** fila de trabalho, validações e atendimento.

Trocar de visão só **reduz** o que aparece; as permissões reais continuam no backend, pelo perfil da conta. Solicitante não tem seletor.

## 3. O que cada papel faz, etapa por etapa

| Etapa (CLAUDE.md §5) | Solicitante | Equipe responsável | IA |
|---|---|---|---|
| Iniciar demanda | **cria** (nome, descrição) | — (na visão Equipe não abre demanda) | — |
| Necessidade | **escreve** e anexa ata/transcrição (.txt) | lê | recebe só a versão anonimizada |
| Entrevista guiada | **responde** (pode alterar respostas antes de concluir) | lê as respostas | **sugere** as perguntas (em rodadas, com cota); sem IA, vale o roteiro padrão |
| Cenário técnico | vê o ranking e a justificativa (sugestão não validada) | confirma o cenário *(proposta, §30 #12)* | extrai sinais; a pontuação é regra fixa |
| Protótipo | vê as telas (sugestão não validada) | valida | sugere |
| Encerramento | **escolhe** stand-by ou abrir solicitação; retoma o stand-by | — | — |
| Viabilidade | acompanha | **decide** se é possível, com justificativa obrigatória ("com ressalvas": *proposta*, §30 #7) | não decide |
| Reunião | participa | **agenda** | — |
| Metodologia e datas | acompanha | **define** (entre as metodologias ativas cadastradas pelo administrador) | não decide |
| Desenvolvedores da demanda | vê quem vai desenvolver | administrador ou **líder** **vincula** 1 ou mais devs, depois da solicitação (fora de inviável); os demais só leem | — |
| Requisitos | vê só os **aprovados** | pede a sugestão e **aprova / edita / rejeita com motivo** | sugere; nunca aprova |
| Documento de requisitos | **recebe** | o documento é montado do que a equipe aprovou | — (sem IA) |
| Atividades (quadro interno) | não vê | **cria e move** | — |
| Soluções e versões | vê as que solicitou e as que observa; adiciona observadores nas suas | vê todas; registra versões *(ainda não implementado, §30 #15)* | — |
| Chamados | **abre** e acompanha a posição na fila | **atende** (próximo da fila), pede a sugestão, **aprova/rejeita**, resolve | sugere possível causa e procedimento; nunca fecha chamado |
| Conhecimento | vê o ligado aos seus chamados | **registra** a partir da sugestão validada | não publica |
| Administração (usuários, equipes, metodologias) | — | — (só administrador) | — |

## 4. Navegação por papel

Navbar horizontal do NEXUS (`CLAUDE.md` §10), definida em `frontend/src/app/app.component.ts` (`nav`):

| Destino | Solicitante | Equipe responsável |
|---|---|---|
| `/visao-geral` | Visão geral | Visão geral |
| `/demandas` | Demandas (só as dele) · botão **Nova demanda** à direita | Demandas (todas; aba Atividades) |
| `/calendario` | Agenda | Calendário |
| `/solucoes` | Soluções (as que solicitou ou observa) | Soluções |
| `/fila` | Chamados (os dele e a posição na fila) | Fila (atendimento) |
| `/administracao` | — | Administração (só administrador): abas Usuários, Equipes e Metodologias (`/administracao/usuarios\|equipes\|metodologias`). `/usuarios` redireciona |

As rotas são as mesmas para os dois papéis; o rótulo, os textos e as ações mudam conforme a visão. O papel aparece no menu do usuário: **Solicitante · organização**, **Equipe responsável** ou **Administrador**, seguido da função quando houver (**· líder**, **· desenvolvedor**) (`core/session.service.ts`). A Administração só abre para administrador na visão da equipe, também digitando a URL (`adminGuard`).

## 5. Visibilidade dos dados (permissão por objeto)

Regra implementada no mock (`core/api/mock-backend.interceptor.ts`, `REGRAS`) e a repetir nos querysets do Django:

| Registro | Solicitante vê | Equipe vê |
|---|---|---|
| Demanda | as que ele abriu | todas |
| Chamado | os que ele abriu | todos |
| Solução | as que solicitou e as em que é observador (pelo e-mail) | todas |
| Evento do calendário | os em que participa e as entregas das suas demandas | todos |
| Conhecimento | o ligado às suas soluções/chamados | todo |
| Atividade | nenhuma (quadro interno) | todas |
| Devs vinculados à demanda | nomes, só leitura | todos; editar só administrador ou líder |
| Equipes, devs, metodologias | — | ler: toda a equipe; criar, alterar, desativar: só administrador |
| Pessoa | ele mesmo e a equipe envolvida nos seus registros | todas |
| Notificação / job de IA | só as suas | só as suas |

Registro de outra pessoa responde **404** (não revela que existe).

## 6. Pendências

- `CLAUDE.md` §30 #16: perfis acumuláveis e separar "suporte" da equipe de projeto. Decidido em 2026-11-06 (a confirmar com o autor): várias equipes, uma pessoa pode estar em mais de uma; Administrador continua `EQUIPE` + `admin`.
- Líder vincula qualquer dev ativo, não só os das equipes que lidera (o contrato não restringe).
- §30 #12: quem confirma o cenário final.
