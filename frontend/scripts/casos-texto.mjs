// Casos da leitura por regra do texto da demanda (`identificarNoTexto`, src/app/core/api/mock-ia.ts).
// Uso: npm run test:regras. Sai com código 1 se algum caso divergir ou se o tempo passar do limite.
// Regra: na dúvida, não concluir (errar para menos custa uma pergunta; errar para mais tira a pergunta).
// Origem dos casos: reteste do QA de 2026-11-06 (47 frases e 12 atas) e casos novos do front-pleno.
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

// Opcional: outro arquivo (ex.: uma versão antiga) para comparar.
const entrada = process.argv[2] ?? fileURLToPath(new URL('../src/app/core/api/mock-ia.ts', import.meta.url));
const { outputFiles } = await build({ entryPoints: [entrada], bundle: true, format: 'esm', write: false, platform: 'neutral', logLevel: 'error' });
const { identificarNoTexto } = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`);

// [texto, tema esperado ou null (não pode concluir nada), observação]
const FRASES = [
  // negação
  ['Os vendedores não vão usar no celular.', null, 'não'],
  ['Nunca vamos usar o computador para isso.', null, 'nunca'],
  ['Nem pensar em usar celular.', null, 'nem'],
  ['Sem usar o celular, tudo pelo balcão.', null, 'sem + verbo'],
  ['Vamos parar de usar o celular nesse processo.', null, 'parar de'],
  ['Queremos deixar de usar o computador.', null, 'deixar de'],
  ['Evitar usar computador no balcão.', null, 'evitar'],
  ['Ninguém vai usar no celular.', null, 'ninguém'],
  ['Jamais vão usar o celular na loja.', null, 'jamais'],
  ['Tampouco vão acessar pelo celular.', null, 'tampouco'],
  ['Proibido usar celular na produção.', null, 'proibido'],
  // Frase negada só resolve internet, integracao, perifericos e localizacao, com sinal de negação ou nenhum (2026-11-07).
  ['Sistema não precisa funcionar sem internet.', 'internet:INTERNET_DISPONIVEL', 'negada resolve internet'],
  ['O sistema nunca vai ser usado no celular.', null, 'negada não resolve onde'],
  ['Não vai usar nenhum equipamento ligado ao computador.', 'perifericos:SEM_PERIFERICOS', 'negada resolve perifericos'],
  ['Não precisa saber a localização do motorista.', 'localizacao:', 'negada resolve localizacao, sem sinal'],
  ['Não vamos deixar de integrar com o ERP.', null, 'dupla negação: dúbio'],
  ['Jamais ficamos sem internet na loja.', null, 'jamais + internet'],
  ['Raramente fica sem internet.', null, 'raramente'],
  ['Ninguém trabalha sem internet aqui.', null, 'ninguém + internet'],
  ['Nao vamos integrar com outro sistema.', 'integracao:', 'negada resolve integracao (nao sem acento)'],
  ['Evitar integrar com o sistema antigo.', null, 'evitar integrar'],
  ['Sem precisar integrar com outro sistema.', 'integracao:', 'sem precisar integrar'],
  ['Hoje não integramos com nenhum sistema.', null, 'negada sobre o processo atual'],
  ['Em vez de usar o celular, queremos um totem.', null, 'em vez de'],
  // processo atual
  ['Hoje os vendedores usam o celular.', null, 'hoje'],
  ['Atualmente usam o computador da loja.', null, 'atualmente'],
  ['No momento usam o celular pessoal.', null, 'no momento'],
  ['Agora usam o computador do estoque.', null, 'agora'],
  ['Por enquanto usam o celular.', null, 'por enquanto'],
  ['Antes usavam o computador.', null, 'antes'],
  ['Antigamente usam computador.', null, 'antigamente'],
  ['Ainda usam o computador da recepção.', null, 'ainda'],
  ['Hoje é tudo em papel. Os funcionários usam o computador só para imprimir.', null, 'presente sem intenção'],
  ['Por enquanto vão usar o computador da recepção.', null, 'por enquanto + futuro'],
  ['Agora queremos que os vendedores usem no celular.', 'onde', '"agora queremos" não é processo atual'],
  ['No momento da entrega, o motorista vai usar o celular.', 'onde', '"no momento da" não é processo atual'],
  // vocabulário solto
  ['Os atendentes vão conversar com os clientes pelo sistema.', null, 'conversar com pessoas'],
  ['Queremos integrar as equipes no mesmo sistema.', null, 'integrar equipes'],
  ['Precisamos sincronizar as agendas das pessoas no programa.', null, 'sincronizar agendas'],
  ['O cliente vai usar o cupom e mostrar no celular.', null, 'usar o cupom: dúbio, não conclui'],
  ['Vamos comprar um computador e um celular novos para a loja.', null, 'só compra'],
  ['O computador da loja quebrou e o celular do gerente tocou.', null, 'menção solta'],
  ['Eles não sabem usar; quem usa o computador é a Ana.', null, 'presente, sobre hoje'],
  ['Modo offline do antigo sistema era ruim.', null, 'offline do antigo'],
  ['O servidor fica offline toda noite.', null, 'offline do servidor'],
  ['A loja ficou sem internet ontem.', null, 'episódio'],
  ['Vão usar no celular ou no computador.', null, 'ou: não decidiu'],
  ['Vão usar no celular, não no computador.', null, 'dois aparelhos com negação'],
  // pergunta e hipótese
  ['Vão usar no celular?', null, 'pergunta'],
  ['Será que vão usar no celular.', null, 'será que'],
  ['Talvez usem no celular.', null, 'talvez'],
  ['Se usarem o computador, tudo bem.', null, 'se'],
  ['Caso precisem, vão usar o computador.', null, 'caso'],
  ['Poderia funcionar sem internet no galpão.', null, 'poderia'],
  // positivos
  ['Os repositores vão usar no celular, andando pelos corredores.', 'onde', 'positivo'],
  ['Vão acessar pelo computador do escritório.', 'onde', 'positivo'],
  ['Precisa funcionar sem internet no galpão.', 'internet', 'positivo'],
  ['Mesmo sem internet, precisa funcionar.', 'internet', 'ordem invertida'],
  ['Precisa integrar com o ERP da empresa.', 'integracao', 'positivo'],
  ['Precisa se integrar ao sistema da contabilidade.', 'integracao', 'se reflexivo'],
  ['Vão usar no celular e também no computador.', 'onde', 'multiplataforma'],
  ['USAR NO CELULAR', 'onde', 'caixa alta, item solto'],
  ['Vão usá-lo no celular.', 'onde', 'ênclise'],
  ['Os técnicos usarão celulares.', 'onde', 'futuro sintético'],
  ['Os médicos vão utilizar o celular.', 'onde', 'utilizar'],
  ['O sistema será acessado pelo computador da recepção.', 'onde', 'passiva'],
  ['Vão usar tablets.', null, 'tablet não é regra'],
];

// [texto, temas esperados (em qualquer ordem), observação]
const ATAS = [
  ['O time decidiu que não vai\nusar computador nesse processo.', [], 'negação quebrada na linha'],
  ['O time decidiu que não vai\r\nusar computador nesse processo.', [], 'negação quebrada em CRLF'],
  ['Reunião 03/11\r\nParticipantes: Ana, Bruno\r\nDecisão: vão usar no celular.\r\n', ['onde'], 'CRLF, linhas separadas'],
  ['Hoje os vendedores\nusam o celular para anotar.', [], '"hoje" quebrado na linha'],
  ['Os repositores vão usar\no celular nos corredores.', ['onde'], 'positivo quebrado na linha'],
  ['Ana: não queremos papel.\nBruno: vamos usar no celular.', ['onde'], 'falas com rótulo'],
  ['- usar no celular\n- sem internet\n- integrar com o ERP', ['onde', 'integracao'], 'lista ("- sem internet" sozinho é dúbio)'],
  ['Vão usar no celular?\nAinda não decidimos.', [], 'pergunta na ata'],
  ['Discutimos se vão usar no celular ou no computador. Ficou em aberto.', [], 'decisão adiada'],
  ['O Sr. Silva não concorda que vão usar no celular.', [], 'abreviação + negação'],
  ['Talvez usem no celular.', [], 'hipótese'],
  ['Se usarem o computador, tudo bem.', [], 'condicional'],
  ['Contato: ana@empresa.com. Vão usar no celular, fale com ana@empresa.com.', [], 'e-mail na frase do fato'],
  ['Vão usar no celular, ligue (71) 99999-1234 para dúvidas.', [], 'telefone na frase do fato'],
  ['O responsável (CPF 123.456.789-10) disse: vão usar no celular.', [], 'CPF na frase do fato'],
  ['Contato: ana@empresa.com.\nOs técnicos vão usar no celular.', ['onde'], 'dado pessoal em outra frase'],
];

let divergentes = 0;
const linha = (ok, txt) => { if (!ok) divergentes++; console.log(`${ok ? 'ok ' : 'DIF'} ${txt}`); };
const mostrar = (r) => r.map((x) => `${x.tema}:${x.sinais.join('+')}`).join(', ') || '(nada)';

console.log('--- frases ---');
for (const [t, esperado, obs] of FRASES) {
  const r = identificarNoTexto([t]);
  // "tema" confere só o tema; "tema:SINAL" (ou "tema:" sem sinal) confere também os sinais.
  const ok = !esperado ? r.length === 0
    : r.length === 1 && (esperado.includes(':') ? `${r[0].tema}:${r[0].sinais.join('+')}` === esperado : r[0].tema === esperado);
  linha(ok, `[${obs}] ${JSON.stringify(t)} => ${mostrar(r)}`);
}
console.log('--- atas ---');
for (const [t, esperados, obs] of ATAS) {
  const r = identificarNoTexto([t]);
  const temas = r.map((x) => x.tema).sort();
  const ok = JSON.stringify(temas) === JSON.stringify([...esperados].sort());
  linha(ok, `[${obs}] => ${r.map((x) => `${x.tema} «${x.trecho}»`).join(', ') || '(nada)'}`);
}

console.log('--- trecho ---');
const longa = `${'Na reunião de terça a equipe comentou vários pontos sobre o atendimento e as filas da loja, '.repeat(2)}e decidiu que os repositores vão usar no celular durante a reposição.`;
const [t1] = identificarNoTexto([longa]);
linha(!!t1 && t1.trecho.length <= 160 && t1.trecho.includes('vão usar no celular') && t1.trecho.startsWith('…'), `frase longa: «${t1?.trecho}» (${t1?.trecho.length})`);
const [t2] = identificarNoTexto(['Os técnicos vão usar no celular.']);
linha(t2?.trecho === 'Os técnicos vão usar no celular.', 'frase curta fica inteira');

console.log('--- tempo ---');
const medir = (rotulo, texto, limiteMs) => {
  const ini = performance.now();
  identificarNoTexto([texto]);
  const ms = performance.now() - ini;
  linha(ms < limiteMs, `${rotulo}: ${ms.toFixed(1)} ms (limite ${limiteMs} ms)`);
};
medir('20 mil caracteres sem pontuação', 'usar o '.repeat(3000), 300);
medir('200 mil caracteres sem pontuação', 'celular '.repeat(25000), 300);
medir('200 mil caracteres em frases', 'Vão ao celular. '.repeat(12500), 1500);

const total = FRASES.length + ATAS.length + 2 + 3;
console.log(`\n${divergentes ? `${divergentes} DIVERGENTE(S)` : 'todos conferem'}: ${total - divergentes} de ${total} casos (${FRASES.length} frases, ${ATAS.length} atas, 2 de trecho, 3 de tempo).`);
process.exit(divergentes ? 1 : 0);
