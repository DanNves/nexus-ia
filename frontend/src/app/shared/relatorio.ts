// Regras puras da demanda usadas pela tela, pelo relatório e pelo servidor simulado (mock-backend.interceptor.ts).
// Quando `demandas` for para o Django, a fronteira "resumo × documento" fica no servidor (campo `relatorio`).
import { Cenario, CenarioPontuado, Demanda, ItemEsclarecido, ItemHistorico } from '../core/api/models';

/** "1 resposta", "3 respostas". */
export const contar = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

/** Histórico sem a validação interna (sugestões e autores de IA ou do simulador, rejeições). Vale para o cliente e para o relatório. */
export function historicoPublico(h: ItemHistorico[]): ItemHistorico[] {
  return h.filter((i) => !/^(?:IA\b|Simulador)/.test(i.autor) && !/\bIA\b|^Rejeitou\b/.test(i.texto));
}

/**
 * Cenário sem indicação clara (QA 15): nenhum sinal (tudo 0%) ou empate no topo. Não vale depois que o solicitante
 * escolheu ou que a equipe aprovou: aí a escolha é de uma pessoa.
 */
export function indefinicaoCenario(c?: Cenario): { tipo: 'SEM_SINAIS' } | { tipo: 'EMPATE'; empatados: CenarioPontuado[] } | undefined {
  if (!c || c.estado === 'APROVADO' || c.escolhaManual || !c.ranking.length) return undefined;
  const topo = c.ranking[0].pontuacao;
  if (topo <= 0) return { tipo: 'SEM_SINAIS' };
  const empatados = c.ranking.filter((r) => r.pontuacao === topo);
  return empatados.length > 1 ? { tipo: 'EMPATE', empatados } : undefined;
}

/**
 * O que falta para o relatório virar "Documento de requisitos" (decisão do autor, 2026-11-06): viabilidade possível,
 * metodologia e datas, ao menos 1 requisito aprovado, nenhum em PROPOSTO, cenário e protótipo APROVADO.
 * Lista vazia = documento. Texto público: não conta requisitos em validação nem cita rejeições.
 * Precisa da demanda COMPLETA (o servidor calcula antes de filtrar para o cliente).
 */
export function faltamParaDocumento(d: Demanda): string[] {
  const s = d.solicitacao;
  const faltam: string[] = [];
  if (!s) faltam.push('Demanda ainda não enviada para a equipe responsável.');
  else if (!s.viabilidade) faltam.push('Viabilidade ainda não avaliada pela equipe.');
  else if (!s.viabilidade.possivel) faltam.push('A equipe avaliou a demanda como inviável.');
  if (s?.viabilidade?.possivel !== false) {
    if (!s?.planejamento?.metodologia || !s.planejamento.inicio || !s.planejamento.previsao) faltam.push('Metodologia e datas ainda não definidas.');
    if (!d.cenario) faltam.push('Tipo de solução ainda não definido.');
    else if (d.cenario.estado !== 'APROVADO') faltam.push('Tipo de solução ainda não validado pela equipe.');
    if (!d.prototipo) faltam.push('Protótipo ainda não gerado.');
    else if (d.prototipo.estado !== 'APROVADO') faltam.push('Protótipo ainda não validado pela equipe.');
    const aprovados = d.requisitos.some((r) => r.estado === 'APROVADO');
    const emValidacao = d.requisitos.some((r) => r.estado === 'PROPOSTO');
    if (!aprovados || emValidacao) faltam.push('A equipe ainda não concluiu a validação dos requisitos.');
  }
  return faltam;
}

/** Quem leu o item do texto, para o rótulo impresso (B4/M5): o entendimento é sugestão, não fato. */
export function origemEntendimento(e: ItemEsclarecido): string {
  if (e.origem === 'IA') return `sugestão de ${e.modelo || 'IA'}`;
  if (e.origem === 'SIMULADOR') return 'simulador de demonstração';
  return 'regra fixa';
}

/** De onde vieram os sinais do cenário (PO B2): respostas, texto ou ambos. */
export function baseDoCenario(d: Demanda): string {
  const doTexto = (d.entrevista?.esclarecidos ?? []).some((e) => e.sinais.length > 0);
  const dasRespostas = d.respostas.length > 0;
  if (doTexto && dasRespostas) return 'a partir das respostas e do texto da demanda';
  if (doTexto) return 'a partir do texto da demanda';
  return 'a partir das respostas';
}
