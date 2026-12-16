// Simulação determinística do que ainda não tem API no Django (equivalente ao fake_adapter do backend):
// roteiro padrão da entrevista (BANCO), pontuação do cenário por sinais, protótipo, requisitos e sugestão de suporte.
// As perguntas da entrevista vêm da IA real em rodadas (tarefa `entrevista`, ver mock-entrevista.ts);
// o BANCO abaixo é o ROTEIRO PADRÃO, usado quando a IA falha ou a cota acaba (claude/front/contratos.md, 2026-11-03).
import {
  CenarioPontuado, Chamado, Conhecimento, Demanda, FonteContexto, ItemEsclarecido, Pergunta, RespostaEntrevista,
  Requisito, Solucao, Sugestao, TelaPrototipo, TipoCenario,
} from './models';
import {
  ItemMenu, badge, botao, cabecalhoPagina, campo, cartao, casca, celular, documento, esc, janela, kpis, tabela,
} from './prototipo-template';

type Pesos = Partial<Record<TipoCenario, number>>;

// ---------- Catálogo de sinais e pesos ----------
// ESPELHO TEMPORÁRIO de backend/apps/cenario/domain/sinais.py (CATALOGO), até o módulo cenário ter API no Django.
// Mudou lá? Atualize aqui e em claude/front/contratos.md. A IA marca em cada opção só códigos deste catálogo;
// a pontuação é regra determinística (CLAUDE.md §5.4: a IA extrai sinais, a regra pontua).
export const SINAIS: Readonly<Record<string, { motivo: string; pesos: Pesos }>> = {
  USO_INDIVIDUAL: { motivo: 'Uso individual', pesos: { DESKTOP: 2, WEB: 1 } },
  EQUIPE_INTERNA: { motivo: 'Usado por uma equipe interna', pesos: { WEB: 2, DESKTOP: 2 } },
  PUBLICO_EXTERNO: { motivo: 'Usado por pessoas de fora da organização', pesos: { WEB: 3, MOBILE: 2 } },
  SEM_OPERADOR: { motivo: 'Funciona sem ninguém operando', pesos: { JOB: 4, API: 2 } },
  USO_COMPUTADOR: { motivo: 'Uso no computador', pesos: { DESKTOP: 3, WEB: 2 } },
  USO_CELULAR: { motivo: 'Uso principal no celular', pesos: { MOBILE: 4, WEB: 1 } },
  USO_MULTIPLATAFORMA: { motivo: 'Precisa funcionar no computador e no celular', pesos: { WEB: 4, MOBILE: 1 } },
  USO_EM_CAMPO: { motivo: 'Uso em campo, fora do escritório', pesos: { MOBILE: 5 } },
  PRECISA_OFFLINE: { motivo: 'Precisa funcionar sem internet', pesos: { DESKTOP: 4, MOBILE: 2 } },
  INTERNET_INSTAVEL: { motivo: 'Internet instável', pesos: { DESKTOP: 2, MOBILE: 1 } },
  INTERNET_DISPONIVEL: { motivo: 'Internet sempre disponível', pesos: { WEB: 2 } },
  PERIFERICOS_LOCAIS: { motivo: 'Usa equipamento ligado ao computador (leitor, impressora)', pesos: { DESKTOP: 2 } },
  SEM_PERIFERICOS: { motivo: 'Sem equipamentos especiais', pesos: { WEB: 1 } },
  LOCALIZACAO: { motivo: 'Usa a localização do aparelho', pesos: { MOBILE: 3 } },
  USO_CAMERA: { motivo: 'Usa a câmera do aparelho (fotos, leitura de códigos)', pesos: { MOBILE: 2 } },
  AVISO_NO_CELULAR: { motivo: 'Precisa de avisos no celular', pesos: { MOBILE: 2 } },
  USO_CONTINUO: { motivo: 'Uso contínuo', pesos: { WEB: 1, DESKTOP: 1, MOBILE: 1 } },
  EXECUCAO_AGENDADA: { motivo: 'Acontece todo dia em horário fixo', pesos: { JOB: 4 } },
  EXECUCAO_PERIODICA: { motivo: 'Acontece em datas fixas', pesos: { JOB: 3 } },
  SOB_DEMANDA: { motivo: 'Acontece sob demanda', pesos: { WEB: 1, API: 1 } },
  RESULTADO_EMAIL: { motivo: 'Entrega o resultado por e-mail', pesos: { JOB: 2 } },
  RESULTADO_ARQUIVO: { motivo: 'Gera arquivos automaticamente', pesos: { JOB: 2 } },
  RESULTADO_OUTRO_SISTEMA: { motivo: 'Troca dados com outro sistema', pesos: { API: 4, JOB: 1 } },
  INTEGRA_SISTEMA: { motivo: 'Integra com um sistema existente', pesos: { API: 2, WEB: 1 } },
  POUCOS_USUARIOS: { motivo: 'Poucos usuários simultâneos', pesos: { DESKTOP: 1 } },
  DEZENAS_USUARIOS: { motivo: 'Dezenas de usuários simultâneos', pesos: { WEB: 2 } },
  MUITOS_USUARIOS: { motivo: 'Muitos usuários simultâneos', pesos: { WEB: 3 } },
};

/** Igual a `PESO_MINIMO_MOTIVO` do backend: o motivo só aparece no cenário em que o sinal pesa pelo menos isto. */
const PESO_MINIMO_MOTIVO = 2;

export const ehSinal = (s: unknown): s is string => typeof s === 'string' && Object.prototype.hasOwnProperty.call(SINAIS, s);

/** Só códigos do catálogo, sem repetição, na ordem em que vieram (igual a `filtrar` do backend). */
export function filtrarSinais(sinais: unknown): string[] {
  return Array.isArray(sinais) ? [...new Set(sinais.filter(ehSinal))] : [];
}

// ---------- Roteiro padrão (BANCO) ----------

interface PerguntaBanco extends Pergunta {
  quando?: (r: Map<string, string[]>) => boolean;
  /** Equivalência opção → sinais (contrato de 2026-11-03). Opção sem entrada não gera sinal. */
  sinais: Record<string, string[]>;
}

const tem = (r: Map<string, string[]>, id: string, ...valores: string[]) =>
  (r.get(id) ?? []).some((v) => valores.includes(v));

const BANCO: PerguntaBanco[] = [
  {
    id: 'usuarios', enunciado: 'Quem vai usar o sistema no dia a dia?', ajuda: 'Pode escolher mais de uma opção.', multipla: true,
    opcoes: [
      { valor: 'so_eu', rotulo: 'Só eu' },
      { valor: 'equipe', rotulo: 'Uma equipe interna' },
      { valor: 'externos', rotulo: 'Clientes ou pacientes' },
      { valor: 'ninguem', rotulo: 'Ninguém, ele roda sozinho' },
    ],
    sinais: { so_eu: ['USO_INDIVIDUAL'], equipe: ['EQUIPE_INTERNA'], externos: ['PUBLICO_EXTERNO'], ninguem: ['SEM_OPERADOR'] },
  },
  {
    id: 'onde', enunciado: 'Onde as pessoas vão usar?', multipla: false,
    quando: (r) => !tem(r, 'usuarios', 'ninguem'),
    opcoes: [
      { valor: 'computador', rotulo: 'No computador do escritório' },
      { valor: 'celular', rotulo: 'No celular' },
      { valor: 'ambos', rotulo: 'No computador e no celular' },
      { valor: 'campo', rotulo: 'Na rua, em campo' },
    ],
    sinais: { computador: ['USO_COMPUTADOR'], celular: ['USO_CELULAR'], ambos: ['USO_MULTIPLATAFORMA'], campo: ['USO_EM_CAMPO'] },
  },
  {
    id: 'internet', enunciado: 'Precisa funcionar sem internet?', multipla: false,
    quando: (r) => !tem(r, 'usuarios', 'ninguem'),
    opcoes: [
      { valor: 'sempre', rotulo: 'Sim, precisa funcionar sempre' },
      { valor: 'as_vezes', rotulo: 'Às vezes a internet cai' },
      { valor: 'nao', rotulo: 'Não, sempre haverá internet' },
    ],
    sinais: { sempre: ['PRECISA_OFFLINE'], as_vezes: ['INTERNET_INSTAVEL'], nao: ['INTERNET_DISPONIVEL'] },
  },
  {
    id: 'perifericos', enunciado: 'Vai usar algum equipamento ligado ao computador?', multipla: true,
    quando: (r) => tem(r, 'onde', 'computador'),
    opcoes: [
      { valor: 'leitor', rotulo: 'Leitor de código de barras' },
      { valor: 'impressora', rotulo: 'Impressora de etiquetas' },
      { valor: 'nenhum', rotulo: 'Nenhum equipamento' },
    ],
    sinais: { leitor: ['PERIFERICOS_LOCAIS'], impressora: ['PERIFERICOS_LOCAIS'], nenhum: ['SEM_PERIFERICOS'] },
  },
  {
    id: 'localizacao', enunciado: 'Precisa saber onde a pessoa está quando usa?', multipla: false,
    quando: (r) => tem(r, 'onde', 'celular', 'campo'),
    opcoes: [
      { valor: 'sim', rotulo: 'Sim, a localização é importante' },
      { valor: 'nao', rotulo: 'Não precisa' },
    ],
    sinais: { sim: ['LOCALIZACAO'] },
  },
  {
    id: 'frequencia', enunciado: 'Com que frequência a tarefa acontece?', multipla: false,
    opcoes: [
      { valor: 'continuo', rotulo: 'O tempo todo, ao longo do dia' },
      { valor: 'diario', rotulo: 'Uma vez por dia, em horário fixo' },
      { valor: 'periodico', rotulo: 'De vez em quando, em datas fixas' },
      { valor: 'sob_demanda', rotulo: 'Quando alguém pede' },
    ],
    sinais: { continuo: ['USO_CONTINUO'], diario: ['EXECUCAO_AGENDADA'], periodico: ['EXECUCAO_PERIODICA'], sob_demanda: ['SOB_DEMANDA'] },
  },
  {
    id: 'resultado', enunciado: 'O que deve acontecer no final?', multipla: false,
    quando: (r) => tem(r, 'usuarios', 'ninguem'),
    opcoes: [
      { valor: 'email', rotulo: 'Enviar um relatório por e-mail' },
      { valor: 'arquivo', rotulo: 'Gerar um arquivo em uma pasta' },
      { valor: 'outro_sistema', rotulo: 'Atualizar outro sistema' },
    ],
    sinais: { email: ['RESULTADO_EMAIL'], arquivo: ['RESULTADO_ARQUIVO'], outro_sistema: ['RESULTADO_OUTRO_SISTEMA'] },
  },
  {
    id: 'integracao', enunciado: 'Precisa conversar com algum sistema que vocês já usam?', multipla: false,
    opcoes: [
      { valor: 'sim', rotulo: 'Sim, com um sistema que já usamos' },
      { valor: 'nao', rotulo: 'Não, funciona sozinho' },
    ],
    sinais: { sim: ['INTEGRA_SISTEMA'] },
  },
  {
    id: 'volume', enunciado: 'Quantas pessoas usariam ao mesmo tempo, mais ou menos?', multipla: false,
    quando: (r) => tem(r, 'usuarios', 'equipe', 'externos'),
    opcoes: [
      { valor: 'poucos', rotulo: 'Até 10' },
      { valor: 'medio', rotulo: 'Entre 10 e 100' },
      { valor: 'muitos', rotulo: 'Mais de 100' },
    ],
    sinais: { poucos: ['POUCOS_USUARIOS'], medio: ['DEZENAS_USUARIOS'], muitos: ['MUITOS_USUARIOS'] },
  },
];

/** Sinal → [pergunta do roteiro, opção]: o tema que uma resposta da IA já cobriu (para o roteiro não repetir). */
const TEMA_DO_SINAL = new Map<string, [string, string]>();
for (const p of BANCO) {
  for (const [valor, sinais] of Object.entries(p.sinais)) {
    sinais.forEach((s) => { if (!TEMA_DO_SINAL.has(s)) TEMA_DO_SINAL.set(s, [p.id, valor]); });
  }
}

/// ---------- O que o texto da demanda já responde ----------
// Com a IA, quem lê o texto é ela (`jaEsclarecido`). Estas regras cobrem só a queda para o roteiro padrão, para ele não
// perguntar o que o solicitante acabou de escrever. São de propósito estreitas: errar para menos custa uma pergunta;
// errar para mais supõe algo e tira a pergunta. Na dúvida, não concluir.
// Casos de teste: frontend/scripts/casos-texto.mjs (`npm run test:regras`).
//
// Uma frase só conclui algo quando diz o que o sistema NOVO vai fazer: precisa de intenção ("vão usar", "precisa
// funcionar", "usarão", item de lista "- usar no celular") e não pode ter negação, referência ao processo atual,
// pergunta nem hipótese. Todas as janelas são limitadas ({0,n}), sem `.*`, para o custo ficar linear.

const INTENCAO = String.raw`(?:vai|vao|vamos|vou|ira|irao|iremos|deve|devem|devera|deverao|precisa|precisam|precisamos|preciso|precisara|precisarao|quer|quero|queremos|querem|gostaria|gostariamos|podem|poderao|possam|tem que|tem de|temos que|tera que|terao que|para|pra)`;
const USO_VERBO = String.raw`(?:usar|usa-lo|usa-la|usa-los|usa-las|utilizar|utiliza-lo|utiliza-la|acessar|acessa-lo|acessa-la|funcionar|rodar|abrir|ser (?:usad|utilizad|acessad)[oa]s?)`;
const USO_FUTURO = String.raw`(?:usarao|usaremos|usara|utilizarao|utilizaremos|utilizara|acessarao|acessaremos|acessara|funcionara|funcionarao|rodara|rodarao|ser(?:a|ao) (?:usad|utilizad|acessad)[oa]s?)`;
const USO_SUBJ = String.raw`que\b.{0,30}?\b(?:usem|utilizem|acessem|funcione|funcionem|rode|rodem)`;
/** Começo de frase ou de item de lista ("- usar no celular", "Decisão: usar no celular"). */
const INICIO = String.raw`(?:^[-*•·–—\s\d.)]*|:\s*)`;
const USO = String.raw`(?:\b${INTENCAO}\b.{0,25}?\b${USO_VERBO}|\b${USO_FUTURO}|\b${USO_SUBJ}|${INICIO}${USO_VERBO})\b`;
/** Até 4 palavras entre o verbo e o aparelho ("usar o sistema no", "acessar pelo próprio"). */
const OBJETO = String.raw`(?:\s+(?:o|a|os|as|sistema|app|aplicativo|programa|site|plataforma|portal|ferramenta|solucao|isso|isto|ele|ela|tudo|direto|sempre|tambem|so|apenas|somente|principalmente)){0,4}`;
const PREP = String.raw`\s+(?:(?:no|nos|na|nas|num|numa|pelo|pelos|pela|pelas|em|via|do|dos)\s+)?(?:(?:o|os|a|as|seu|seus|sua|suas|proprio|proprios|um|uns|uma|meu|meus|nosso|nossos)\s+){0,2}`;
const CELULAR = String.raw`(?:celular|celulares|smartphone|smartphones)\b`;
const COMPUTADOR = String.raw`(?:computador|computadores|notebook|notebooks|pc|pcs)\b`;
const LIGA = String.raw`(?:\s+e|\s+quanto|,)(?:\s+tambem)?${PREP}`;
const SISTEMA = String.raw`(?:(?:o|os|a|as|um|uma|nosso|nossa|nossos|nossas|outro|outra|outros|outras|seu|sua)\s+){0,2}(?:sistema|sistemas|programa|programas|erp|crm|api|apis|software|softwares)\b`;
const VERBO_INTEGRA = String.raw`(?:integrar|integrar-se|integra-lo|integrado|integrada|integracao|sincronizar|sincronizado|conectar|conectado|conversar|comunicar|trocar (?:dados|informacoes))`;
const SEM_REDE = String.raw`(?:sem (?:internet|conexao|rede|sinal)|offline)\b`;
const FUNCIONA = String.raw`(?:funcionar|funcionando|rodar|operar|trabalhar|registrar|ter modo|ter um modo)`;

/**
 * `negada`: a regra lê justamente uma frase negada ("não precisa integrar com nenhum sistema"). Igual ao backend
 * (contrato de 2026-11-07), frase negada só resolve `internet`, `integracao`, `perifericos` e `localizacao`, e só
 * com sinal de negação (`INTERNET_DISPONIVEL`, `SEM_PERIFERICOS`) ou sem sinal. Nunca resolve `onde`.
 */
interface RegraTexto { tema: string; padrao: RegExp; fora?: RegExp; entendimento: string; sinais: string[]; negada?: true }

const NEGA = String.raw`(?:nao|nem)\s+(?:(?:vai|vao|vamos|precisa|precisam|precisamos|deve|devem|tem que|tem de)\s+)?(?:(?:precisar|ter que|ter de)\s+)?(?:de\s+)?`;

const rx = (fonte: string) => new RegExp(fonte, 'u');

const REGRAS_TEXTO: readonly RegraTexto[] = [
  {
    tema: 'onde', entendimento: 'Uso no computador e no celular', sinais: ['USO_MULTIPLATAFORMA'],
    padrao: rx(String.raw`${USO}${OBJETO}${PREP}(?:${CELULAR}${LIGA}${COMPUTADOR}|${COMPUTADOR}${LIGA}${CELULAR})`),
  },
  // Frase que cita os dois aparelhos sem "e" ("no celular, não no computador", "celular ou computador") não decide.
  { tema: 'onde', entendimento: 'Uso no celular', sinais: ['USO_CELULAR'], padrao: rx(`${USO}${OBJETO}${PREP}${CELULAR}`), fora: rx(String.raw`\b${COMPUTADOR}`) },
  { tema: 'onde', entendimento: 'Uso no computador', sinais: ['USO_COMPUTADOR'], padrao: rx(`${USO}${OBJETO}${PREP}${COMPUTADOR}`), fora: rx(String.raw`\b${CELULAR}`) },
  {
    tema: 'internet', entendimento: 'Precisa funcionar sem internet', sinais: ['PRECISA_OFFLINE'],
    padrao: rx(String.raw`(?:\b${INTENCAO}\b.{0,25}?\b${FUNCIONA}|\bfuncionara|\bfuncionarao|\bque (?:funcione|funcionem|rode|rodem))\b.{0,40}?\b${SEM_REDE}|\b${SEM_REDE}.{0,40}?\b${INTENCAO}\b.{0,25}?\b${FUNCIONA}\b`),
  },
  {
    tema: 'integracao', entendimento: 'Troca informações com outro sistema', sinais: ['INTEGRA_SISTEMA'],
    padrao: rx(String.raw`(?:\b${INTENCAO}\b.{0,30}?|${INICIO})\b${VERBO_INTEGRA}\s+(?:com|ao|a|aos|as|em)\s+${SISTEMA}`),
  },
  // Frases negadas que respondem a pergunta do tema (sinais de negação ou nenhum).
  {
    tema: 'internet', entendimento: 'Não precisa funcionar sem internet', sinais: ['INTERNET_DISPONIVEL'], negada: true,
    padrao: rx(String.raw`\b${NEGA}${FUNCIONA}\s+${SEM_REDE}`),
  },
  {
    tema: 'integracao', entendimento: 'Não troca informações com outro sistema', sinais: [], negada: true,
    padrao: rx(String.raw`(?:\b${NEGA}(?:se\s+)?|\bsem\s+(?:precisar\s+)?(?:de\s+)?)${VERBO_INTEGRA}\s+(?:com|ao|a|aos|as|em)\s+(?:nenhum\s+|qualquer\s+)?${SISTEMA}`),
  },
  {
    tema: 'perifericos', entendimento: 'Sem equipamentos especiais', sinais: ['SEM_PERIFERICOS'], negada: true,
    padrao: rx(String.raw`\b${NEGA}(?:usar|ter|ligar)\s+nenhum\s+(?:equipamento|periferico|aparelho)s?\b|\bsem\s+(?:nenhum\s+)?(?:equipamento|periferico)s?\s+(?:ligado|conectado|especia)`),
  },
  {
    tema: 'localizacao', entendimento: 'Não precisa da localização', sinais: [], negada: true,
    padrao: rx(String.raw`\b${NEGA}(?:saber|registrar|guardar|usar|pegar|marcar)\s+(?:a\s+)?(?:localizacao|posicao|onde (?:a pessoa|o usuario|ele|ela) esta)\b`),
  },
];

/** Negação. "sem internet" é o próprio fato da regra de internet; outro "sem" ("sem usar", "sem precisar") nega. */
const NEGACAO: readonly RegExp[] = [
  /\b(?:nao|nunca|nem|jamais|ninguem|nenhum|nenhuma|nada|tampouco|sequer|raramente|dificilmente|proibid[oa]s?|proibir|impedir|evitar|evitando|parar de|parou de|pararam de|deixar de|deixou de|deixaram de|em vez de|ao inves de|no lugar de|abandonar|substituir)\b/,
  /\bsem\b(?!\s+(?:internet|conexao|rede|sinal|wi-?fi)\b)/,
];

/** Frase que não decide nada, nem negada (sobre o texto já normalizado). */
const SEM_DECISAO: readonly RegExp[] = [
  // Processo atual ou passado: descreve o hoje, não o sistema novo. Como no backend, "agora queremos" e "no momento da
  // entrega" não são processo atual.
  /\b(?:hoje|atualmente|por enquanto|por ora|neste momento|nesse momento|ainda|antes|antigamente|ontem|costuma|costumam|costumava|usava|usavam|era|eram)\b/,
  /\bagora\b(?!\s+(?:queremos|quero|querem|vamos|precisamos|precisa|precisam|vai|vao|deve|devem)\b)/,
  /\bno momento\b(?!\s+(?:da|do|das|dos|de|em que|que)\b)/,
  // Pergunta e hipótese.
  /\?|\bsera que\b|\btalvez\b|\bquem sabe\b|\beventualmente\b|\bpossivelmente\b|\bprovavelmente\b|\bpode ser\b|\bpoderiam?\b|\bseriam?\b|\bcaso\b|\bem aberto\b|\ba definir\b|\bindefinid[oa]\b|\b(?:pensando|pensamos|cogitando|cogitamos|avaliando) em\b/,
  /(?:^|[,;:(]\s*)se\b|\b(?:ver|saber|avaliar|analisar|decidir|definir|discutimos|discutir|discutiram|entender|confirmar|verificar)\s+se\b|\bse\s+(?:usar\w*|acessar\w*|for|forem|fosse|fossem|precisar\w*|tiver\w*|houver|quiser\w*|der|puder\w*)\b/,
];

/** E-mail, telefone, CPF/CNPJ (8 dígitos ou mais com separadores): a frase não vira `trecho` (segurança M3). */
const DADO_PESSOAL = /\S@\S|\d(?:[\s().\/-]{0,2}\d){7,}/;

/** Frase longa demais sem pontuação não é lida (na dúvida, não concluir). */
const MAX_FRASE = 600;
const MAX_TRECHO = 160;

const normalizar = (t: string) => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/**
 * Frases do texto. Quebra de linha no meio da frase (linha anterior sem pontuação e a seguinte começando em minúscula,
 * inclusive CRLF) junta as duas: "não vai\nusar computador" é uma frase só. Item de lista e linha que começa em
 * maiúscula começam outra.
 */
export function frasesDoTexto(texto: string): string[] {
  const blocos: string[] = [];
  for (const linha of texto.normalize('NFC').split(/\r\n|\r|\n/)) {
    const l = linha.trim();
    const anterior = blocos.at(-1);
    if (l && anterior && !/[.!?;:]$/.test(anterior) && /^\p{Ll}/u.test(l)) blocos[blocos.length - 1] = `${anterior} ${l}`;
    else blocos.push(l);
  }
  return blocos.flatMap((b) => b.split(/(?<=[.!?;])\s+/)).map((f) => f.trim()).filter(Boolean);
}

/** Trecho de até 160 caracteres em volta do que decidiu, com "…" onde a frase foi cortada (QA 12). */
function trechoEmVolta(frase: string, inicio: number, fim: number): string {
  if (frase.length <= MAX_TRECHO) return frase;
  const folga = Math.max(0, MAX_TRECHO - 2 - (fim - inicio));
  let a = Math.max(0, inicio - Math.floor(folga / 2));
  const b = Math.min(frase.length, a + MAX_TRECHO - 2);
  a = Math.max(0, b - (MAX_TRECHO - 2));
  // Não corta palavra ao meio.
  const ia = a > 0 ? (frase.lastIndexOf(' ', inicio) >= a ? frase.indexOf(' ', a) + 1 : a) : 0;
  const ib = b < frase.length ? Math.max(frase.lastIndexOf(' ', b), fim) : b;
  return `${ia > 0 ? '…' : ''}${frase.slice(ia, ib).trim()}${ib < frase.length ? '…' : ''}`;
}

/** Temas que o próprio texto responde, por regra fixa. Um item por tema, com a frase que sustenta. */
export function identificarNoTexto(textos: string[]): ItemEsclarecido[] {
  const frases = textos.flatMap(frasesDoTexto)
    .filter((f) => f.length <= MAX_FRASE && !DADO_PESSOAL.test(f))
    .map((f) => ({ f, n: normalizar(f) }))
    .filter(({ n }) => !SEM_DECISAO.some((r) => r.test(n)))
    .map((x) => ({ ...x, negada: NEGACAO.some((r) => r.test(x.n)) }));
  const itens = new Map<string, ItemEsclarecido>();
  for (const { tema, padrao, fora, entendimento, sinais, negada: leNegada } of REGRAS_TEXTO) {
    if (itens.has(tema)) continue;
    for (const { f, n, negada } of frases) {
      // Regra comum só em frase afirmativa; regra de negação só em frase negada.
      if (negada !== !!leNegada || fora?.test(n)) continue;
      const m = padrao.exec(n);
      if (!m) continue;
      // O texto normalizado tem o mesmo tamanho do original em NFC (só os acentos saem), então os índices valem.
      const trecho = n.length === f.length ? trechoEmVolta(f, m.index, m.index + m[0].length) : f.slice(0, MAX_TRECHO);
      itens.set(tema, { tema, entendimento, trecho, sinais, origem: 'REGRA' });
      break;
    }
  }
  return [...itens.values()];
}

const NOMES: Record<TipoCenario, string> = {
  WEB: 'Aplicação web', DESKTOP: 'Software desktop', MOBILE: 'Aplicativo mobile', JOB: 'Rotina automática (job)', API: 'API / integração',
};

export const nomeCenario = (t: TipoCenario) => NOMES[t];

const doBanco = (id: string) => BANCO.find((p) => p.id === id);

/** Pergunta do roteiro pronta para a API: opções com os sinais equivalentes e origem ROTEIRO. */
function publica(p: PerguntaBanco): Pergunta {
  const { id, enunciado, ajuda, multipla, opcoes } = p;
  return { id, enunciado, ajuda, multipla, opcoes: opcoes.map((o) => ({ ...o, sinais: p.sinais[o.valor] ?? [] })), origem: 'ROTEIRO' };
}

function mapa(respostas: RespostaEntrevista[]) {
  return new Map(respostas.map((r) => [r.perguntaId, r.valores]));
}

/**
 * Respostas vistas pelo roteiro: as do próprio roteiro (por id) + os temas que respostas da IA já cobriram
 * (pelo sinal escolhido) + os que o texto da demanda já respondeu. Assim o roteiro pula "Quem vai usar?" se isso já
 * foi dito, em resposta ou no texto. Tema do texto sem sinal (ex.: "não conversa com nenhum sistema") entra vazio.
 */
function mapaRoteiro(respostas: RespostaEntrevista[], esclarecidos: readonly ItemEsclarecido[] = []): Map<string, string[]> {
  const direto = new Map(respostas.filter((r) => doBanco(r.perguntaId)).map((r) => [r.perguntaId, r.valores]));
  const coberto = new Map<string, string[]>();
  for (const r of respostas) {
    if (doBanco(r.perguntaId)) continue;
    for (const s of r.sinais ?? []) {
      const tema = TEMA_DO_SINAL.get(s);
      if (tema && !direto.has(tema[0])) coberto.set(tema[0], [...(coberto.get(tema[0]) ?? []), tema[1]]);
    }
  }
  for (const e of esclarecidos) {
    if (direto.has(e.tema)) continue;
    const valores = e.sinais.map((s) => TEMA_DO_SINAL.get(s)).filter((t) => t?.[0] === e.tema).map((t) => t![1]);
    coberto.set(e.tema, [...(coberto.get(e.tema) ?? []), ...valores]);
  }
  return new Map([...coberto, ...direto]);
}

/** Temas do roteiro que alguma resposta já cobriu. */
export function temasRespondidos(respostas: RespostaEntrevista[]): Set<string> {
  return new Set(mapaRoteiro(respostas).keys());
}

/** Temas do roteiro que uma resposta cobre: a própria pergunta do roteiro ou os temas dos sinais escolhidos. */
function temasDaResposta(r: RespostaEntrevista): string[] {
  if (doBanco(r.perguntaId)) return [r.perguntaId];
  return [...new Set((r.sinais ?? []).map((s) => TEMA_DO_SINAL.get(s)?.[0]).filter((t): t is string => !!t))];
}

/**
 * Corrigir um item entendido do texto (QA 3): índice da primeira resposta que só fazia sentido com ele. É a resposta
 * de um tema cuja condição do roteiro valia com o item e deixa de valer sem ele (ex.: "localização" depois de
 * "uso no celular"). -1 se nenhuma depende. Quem chama descarta dali em diante, como em "Alterar".
 */
export function primeiraRespostaDependente(respostas: RespostaEntrevista[], antes: readonly ItemEsclarecido[], depois: readonly ItemEsclarecido[]): number {
  const comItem = mapaRoteiro(respostas, antes);
  const semItem = mapaRoteiro(respostas, depois);
  return respostas.findIndex((r) => temasDaResposta(r).some((t) => {
    const quando = doBanco(t)?.quando;
    return !!quando && quando(comItem) && !quando(semItem);
  }));
}

/**
 * Pergunta do roteiro que passou a valer por causa da resposta a um tema corrigido e ainda não foi feita (ex.: corrigiu
 * "onde" para computador: falta "equipamentos"). Vem antes de qualquer outra, mesmo com a entrevista já suficiente.
 */
export function seguimentoDoTema(reabertos: readonly string[], respostas: RespostaEntrevista[], esclarecidos: readonly ItemEsclarecido[] = []): string | undefined {
  if (!reabertos.length) return undefined;
  const r = mapaRoteiro(respostas, esclarecidos);
  const semReabertos = new Map([...r].filter(([t]) => !reabertos.includes(t)));
  return BANCO.find((p) => !r.has(p.id) && !!p.quando && p.quando(r) && !p.quando(semReabertos))?.id;
}

export const ehTemaDoRoteiro = (tema: unknown): tema is string => typeof tema === 'string' && !!doBanco(tema);

/** Próxima pergunta do roteiro padrão (sem rótulo de IA) e quantas ainda se aplicam. */
export function proximaPergunta(respostas: RespostaEntrevista[], esclarecidos: readonly ItemEsclarecido[] = []): { pergunta?: Pergunta; restantes: number } {
  const r = mapaRoteiro(respostas, esclarecidos);
  const pendentes = BANCO.filter((p) => (!p.quando || p.quando(r)) && !r.has(p.id));
  return { pergunta: pendentes[0] ? publica(pendentes[0]) : undefined, restantes: pendentes.length };
}

export function perguntaPorId(id: string): Pergunta | undefined {
  const p = doBanco(id);
  return p ? publica(p) : undefined;
}

/** Sinais de uma resposta: os gravados nela ou, em dados antigos, a equivalência do roteiro padrão. */
export function sinaisDaResposta(r: RespostaEntrevista): string[] {
  if (r.sinais) return filtrarSinais(r.sinais);
  const p = doBanco(r.perguntaId);
  return p ? filtrarSinais(r.valores.flatMap((v) => p.sinais[v] ?? [])) : [];
}

/** Igual a `pontuar(sinais)` do backend: cada sinal conta uma vez; empate mantém a ordem WEB, DESKTOP, MOBILE, JOB, API. */
export function pontuar(sinais: string[]): CenarioPontuado[] {
  const pontos: Record<TipoCenario, number> = { WEB: 0, DESKTOP: 0, MOBILE: 0, JOB: 0, API: 0 };
  const motivos: Record<TipoCenario, string[]> = { WEB: [], DESKTOP: [], MOBILE: [], JOB: [], API: [] };
  for (const codigo of filtrarSinais(sinais)) {
    const { motivo, pesos } = SINAIS[codigo];
    for (const [tipo, peso] of Object.entries(pesos) as [TipoCenario, number][]) {
      pontos[tipo] += peso;
      if (peso >= PESO_MINIMO_MOTIVO) motivos[tipo].push(motivo);
    }
  }
  const total = Object.values(pontos).reduce((a, b) => a + b, 0) || 1;
  return (Object.keys(pontos) as TipoCenario[])
    .map((tipo) => ({ tipo, nome: NOMES[tipo], pontuacao: Math.round((pontos[tipo] / total) * 100), motivos: motivos[tipo] }))
    .sort((a, b) => b.pontuacao - a.pontuacao);
}

/** Ranking do cenário pelos sinais das respostas (perguntas da IA ou do roteiro) e do que o texto já respondeu. */
export function gerarRanking(respostas: RespostaEntrevista[], esclarecidos: readonly ItemEsclarecido[] = []): CenarioPontuado[] {
  return pontuar([...respostas.flatMap(sinaisDaResposta), ...esclarecidos.flatMap((e) => e.sinais)]);
}

// ---------- Protótipo ----------
// Telas no padrão do template oficial do protótipo (shadcn-dashboard, ver prototipo-template.ts). Só o que é gerado
// usa esse visual; a interface do NEXUS segue o próprio padrão.

const T = {
  ok: (t: string) => badge(t, 'sucesso'),
  aviso: (t: string) => badge(t, 'aviso'),
  falha: (t: string) => badge(t, 'destrutivo'),
  neutro: (t: string) => badge(t, 'secondary'),
};

export function gerarPrototipo(nomeDemanda: string, tipo: TipoCenario): TelaPrototipo[] {
  const n = esc(nomeDemanda);

  if (tipo === 'JOB') {
    const menu: ItemMenu[] = [
      { rotulo: 'Rotina', icone: 'relogio' }, { rotulo: 'Resumo enviado', icone: 'arquivo' }, { rotulo: 'Execuções', icone: 'atividade' },
    ];
    const tela = (ativo: string, conteudo: string) => documento(casca({ marca: n, secao: 'Rotina agendada', menu, ativo, conteudo }));
    return [
      { id: 't1', nome: 'Configuração da rotina', html: tela('Rotina',
        cabecalhoPagina(n, 'Roda sozinha, sem ninguém precisar abrir o sistema.', botao('Executar agora', 'outline'))
        + cartao({ titulo: 'Quando executar', descricao: 'Horário e destino do resumo.', corpo: `<div class="campos"><div class="grade2">${campo('Frequência', 'Todos os dias')}${campo('Horário', '06:00')}</div>${campo('Enviar para', 'operacoes@empresa.com')}${campo('Origem dos dados', 'Exportação diária do sistema atual (CSV)')}</div>`, rodape: botao('Cancelar', 'outline') + botao('Salvar rotina') })) },
      { id: 't2', nome: 'Exemplo do resumo enviado', html: tela('Resumo enviado',
        cabecalhoPagina('Resumo de ontem', 'Enviado por e-mail pela rotina automática.')
        + kpis([{ rotulo: 'Concluídas', valor: '128', detalhe: '+6% que anteontem' }, { rotulo: 'Com atraso', valor: '9' }, { rotulo: 'Pendentes', valor: '4' }])
        + cartao({ titulo: 'Itens que pedem atenção', corpo: tabela(['Item', 'Situação', 'Responsável'], [['Pedido 4471', T.aviso('Atraso de 2h'), 'Equipe B'], ['Pedido 4480', T.ok('Concluído'), 'Equipe A'], ['Pedido 4492', T.neutro('Pendente'), '—']]) })) },
      { id: 't3', nome: 'Histórico de execuções', html: tela('Execuções',
        cabecalhoPagina('Execuções', 'Cada vez que a rotina rodou.')
        + cartao({ corpo: tabela(['Data', 'Duração', 'Resultado'], [['Hoje, 06:00', '42 s', T.ok('Sucesso')], ['Ontem, 06:00', '39 s', T.ok('Sucesso')], ['Anteontem, 06:00', '—', T.falha('Falhou, reenviado')]]) })) },
    ];
  }

  if (tipo === 'MOBILE') {
    const abas: ItemMenu[] = [{ rotulo: 'Início', icone: 'home' }, { rotulo: 'Registrar', icone: 'mais' }, { rotulo: 'Histórico', icone: 'lista' }];
    const tela = (ativa: string, conteudo: string) => documento(celular({ marca: n, abas, ativa, conteudo }));
    return [
      { id: 't1', nome: 'Início', html: tela('Início',
        cabecalhoPagina('Olá!', 'O que você quer fazer?')
        + cartao({ titulo: 'Registrar agora', descricao: 'Toque para começar um novo registro.', corpo: botao('Começar', 'default', { icone: 'mais' }) })
        + cartao({ titulo: 'Meus registros', descricao: '3 hoje · 1 aguardando envio', corpo: T.aviso('Sem internet: envia depois') })) },
      { id: 't2', nome: 'Registro', html: tela('Registrar',
        cabecalhoPagina('Novo registro')
        + `<div class="campos">${campo('Local', 'Usando sua localização')}${campo('Observação', 'Opcional', true)}</div>`
        + botao('Confirmar', 'default', { icone: 'check' })) },
      { id: 't3', nome: 'Confirmação', html: tela('Histórico',
        cartao({ titulo: 'Registrado', descricao: 'Hoje às 14:32', corpo: T.ok('Enviado') })
        + botao('Voltar ao início', 'outline')) },
    ];
  }

  if (tipo === 'API') {
    const menu: ItemMenu[] = [{ rotulo: 'Endpoints', icone: 'lista' }, { rotulo: 'Chaves', icone: 'chave' }, { rotulo: 'Logs', icone: 'atividade' }];
    const tela = (ativo: string, conteudo: string) => documento(casca({ marca: n, secao: 'Integração', menu, ativo, conteudo }));
    return [
      { id: 't1', nome: 'Documentação', html: tela('Endpoints',
        cabecalhoPagina('Endpoints', 'Rotas que os outros sistemas podem chamar.', botao('Gerar chave', 'outline', { icone: 'chave' }))
        + cartao({ corpo: tabela(['Método', 'Rota', 'Descrição'], [[badge('GET', 'outline'), '/registros', 'Lista registros'], [badge('POST', 'default'), '/registros', 'Cria um registro'], [badge('GET', 'outline'), '/registros/{id}', 'Detalhe de um registro']]) })) },
      { id: 't2', nome: 'Logs de integração', html: tela('Logs',
        cabecalhoPagina('Últimas chamadas')
        + kpis([{ rotulo: 'Chamadas hoje', valor: '1.284' }, { rotulo: 'Com erro', valor: '12', detalhe: '0,9%' }])
        + cartao({ corpo: tabela(['Hora', 'Rota', 'Status'], [['10:41', '/registros', T.ok('200')], ['10:39', '/registros', T.aviso('422')], ['10:12', '/registros/88', T.ok('200')]]) })) },
    ];
  }

  // WEB e DESKTOP: mesma casca; no desktop, dentro de uma janela de computador.
  const desktop = tipo === 'DESKTOP';
  const menu: ItemMenu[] = desktop
    ? [{ rotulo: 'Início', icone: 'home' }, { rotulo: 'Cadastro', icone: 'lista' }, { rotulo: 'Novo item', icone: 'mais' }, { rotulo: 'Relatórios', icone: 'grafico' }]
    : [{ rotulo: 'Início', icone: 'home' }, { rotulo: 'Registros', icone: 'lista' }, { rotulo: 'Novo registro', icone: 'mais' }, { rotulo: 'Configurações', icone: 'config' }];
  const tela = (ativo: string, conteudo: string) => {
    const c = casca({ marca: n, secao: desktop ? 'Aplicação' : 'Plataforma', menu, ativo, conteudo });
    return documento(desktop ? janela(n, c) : c);
  };
  return [
    { id: 't1', nome: 'Início', html: tela('Início',
      cabecalhoPagina('Bom dia', 'Resumo do que acontece hoje.', botao(menu[2].rotulo, 'default', { icone: 'mais' }))
      + kpis([{ rotulo: 'Hoje', valor: '24', detalhe: '+3 que ontem' }, { rotulo: 'Pendentes', valor: '5' }, { rotulo: 'Concluídos', valor: '19' }])
      + cartao({ titulo: 'Próximos', descricao: 'O que vem a seguir.', corpo: tabela(['Hora', 'Registro', 'Situação'], [['09:00', 'Registro 1', T.ok('Confirmado')], ['09:30', 'Registro 2', T.aviso('Aguardando')], ['10:15', 'Registro 3', T.neutro('Agendado')]]) })) },
    { id: 't2', nome: 'Lista', html: tela(menu[1].rotulo,
      cabecalhoPagina(menu[1].rotulo, 'Todos os registros cadastrados.', botao('Novo', 'default', { icone: 'mais' }))
      + cartao({ corpo: `<div class="linha filtro"><span class="in">Buscar…</span>${botao('Filtrar', 'outline', { pequeno: true })}</div>`
        + tabela(['Nome', 'Data', 'Situação'], [['Registro 1', '12/10', T.ok('Concluído')], ['Registro 2', '12/10', T.neutro('Em andamento')], ['Registro 3', '13/10', T.aviso('Pendente')]]) })) },
    { id: 't3', nome: 'Formulário', html: tela(menu[2].rotulo,
      cabecalhoPagina(menu[2].rotulo, 'Preencha os dados e salve.')
      + cartao({ titulo: 'Dados principais', corpo: `<div class="campos"><div class="grade2">${campo('Nome', 'Digite o nome')}${campo('Data', 'dd/mm/aaaa')}</div>${campo('Observações', 'Opcional', true)}</div>`, rodape: botao('Cancelar', 'outline') + botao('Salvar') })) },
  ];
}

// ---------- Requisitos ----------

export function gerarRequisitos(d: Demanda, proximoCodigo: () => string): Requisito[] {
  const r = mapa(d.respostas);
  const lista: Omit<Requisito, 'id' | 'codigo' | 'estado'>[] = [
    { tipo: 'RF', titulo: `Funcionalidade principal: ${d.nome}`, descricao: d.descricao },
  ];
  if (tem(r, 'usuarios', 'equipe', 'externos')) lista.push({ tipo: 'RF', titulo: 'Acesso por perfil', descricao: 'Cada pessoa entra com o próprio usuário e vê somente o que o perfil permite.' });
  if (tem(r, 'onde', 'celular', 'ambos', 'campo')) lista.push({ tipo: 'RNF', titulo: 'Uso no celular', descricao: 'As telas funcionam bem em celulares.' });
  if (tem(r, 'internet', 'sempre', 'as_vezes')) lista.push({ tipo: 'RNF', titulo: 'Funcionamento sem internet', descricao: 'O sistema continua funcionando sem conexão e sincroniza quando ela voltar.' });
  if (tem(r, 'perifericos', 'leitor')) lista.push({ tipo: 'RF', titulo: 'Leitura de código de barras', descricao: 'Itens podem ser identificados pelo leitor de código de barras.' });
  if (tem(r, 'perifericos', 'impressora')) lista.push({ tipo: 'RF', titulo: 'Impressão de etiquetas', descricao: 'O sistema imprime etiquetas na impressora conectada.' });
  if (tem(r, 'localizacao', 'sim')) lista.push({ tipo: 'RF', titulo: 'Registro de localização', descricao: 'Cada registro guarda a localização do aparelho.' });
  if (tem(r, 'frequencia', 'diario', 'periodico')) lista.push({ tipo: 'RF', titulo: 'Execução agendada', descricao: 'A rotina executa sozinha no horário configurado.' });
  if (tem(r, 'resultado', 'email')) lista.push({ tipo: 'RF', titulo: 'Envio por e-mail', descricao: 'O resultado é enviado por e-mail aos destinatários cadastrados.' });
  if (tem(r, 'integracao', 'sim')) lista.push({ tipo: 'RF', titulo: 'Integração com o sistema atual', descricao: 'Os dados são trocados com o sistema que a organização já usa.' });
  if (tem(r, 'volume', 'medio', 'muitos')) lista.push({ tipo: 'RNF', titulo: 'Usuários simultâneos', descricao: tem(r, 'volume', 'muitos') ? 'Suporta mais de 100 pessoas usando ao mesmo tempo.' : 'Suporta até 100 pessoas usando ao mesmo tempo.' });
  lista.push({ tipo: 'REGRA', titulo: 'Registro de alterações', descricao: 'Toda alteração guarda quem fez e quando.' });
  return lista.map((x, i) => ({ ...x, id: `r${Date.now()}${i}`, codigo: proximoCodigo(), estado: 'PROPOSTO' as const }));
}

// ---------- Suporte ----------

function palavras(s: string) {
  return new Set(s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').split(/\W+/).filter((w) => w.length > 3));
}

export function gerarSugestao(c: Chamado, solucao: Solucao | undefined, demandas: Demanda[], conhecimentos: Conhecimento[], chamados: Chamado[]): Sugestao {
  const alvo = palavras(`${c.titulo} ${c.descricao}`);
  const candidatos = conhecimentos
    .filter((k) => k.solucaoId === c.solucaoId)
    .map((k) => ({ k, score: [...palavras(k.titulo + ' ' + k.procedimento.join(' '))].filter((w) => alvo.has(w)).length }))
    .sort((a, b) => b.score - a.score);
  const kb = candidatos[0]?.score ? candidatos[0].k : undefined;

  const versao = solucao?.versoes.find((v) => v.id === c.versaoId);
  const origem = demandas.find((d) => d.id === solucao?.demandaOrigemId);
  const fontes: FonteContexto[] = [];
  if (kb) fontes.push({ tipo: 'Conhecimento', codigo: kb.codigo, titulo: kb.titulo });
  if (solucao && versao) fontes.push({ tipo: 'Versão', codigo: `v${versao.numero}`, titulo: `${solucao.nome} ${versao.numero}`, link: `/solucoes/${solucao.id}` });
  if (origem) {
    fontes.push({ tipo: 'Demanda', codigo: origem.codigo, titulo: origem.nome, link: `/demandas/${origem.id}` });
    origem.requisitos.filter((rq) => rq.estado === 'APROVADO').slice(0, 2)
      .forEach((rq) => fontes.push({ tipo: 'Requisito', codigo: rq.codigo, titulo: rq.titulo, link: `/demandas/${origem.id}` }));
  }
  chamados.filter((x) => x.id !== c.id && x.solucaoId === c.solucaoId && x.estado === 'RESOLVIDO').slice(0, 1)
    .forEach((x) => fontes.push({ tipo: 'Chamado', codigo: x.codigo, titulo: x.titulo, link: `/fila/${x.id}` }));

  if (kb) {
    return {
      estado: 'PROPOSTO', categoria: 'Ocorrência conhecida', confianca: 0.78, semHistorico: false, fontes,
      causa: `O relato é parecido com "${kb.titulo}". Pode ser a mesma causa, mas isso precisa ser confirmado no atendimento.`,
      procedimento: kb.procedimento,
    };
  }
  return {
    estado: 'PROPOSTO', categoria: 'Nova ocorrência', confianca: 0.46, semHistorico: true, fontes,
    causa: `Pela descrição, pode estar ligado a uma regra ou configuração introduzida na versão ${versao?.numero ?? 'atual'}.`,
    procedimento: [
      'Reproduzir o problema com o mesmo usuário e a mesma versão.',
      'Comparar com as regras dos requisitos aprovados da versão.',
      'Verificar configurações e permissões do usuário afetado.',
      'Registrar a causa confirmada antes de resolver.',
    ],
  };
}
