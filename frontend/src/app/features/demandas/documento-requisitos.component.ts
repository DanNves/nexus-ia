import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { Demanda, ItemEsclarecido, Pessoa, Requisito } from '../../core/api/models';
import { UI } from '../../shared/ui/ui.components';
import { ESTADO_DEMANDA, PRIORIDADE, TEMA_ENTREVISTA, dataCompleta, dataCurta, dataHora } from '../../shared/labels';
import { baseDoCenario, contar, historicoPublico, indefinicaoCenario, origemEntendimento } from '../../shared/relatorio';

/** Junta com vírgulas e "e": ["a", "b", "c"] → "a, b e c". */
function emLista(itens: string[]): string {
  return itens.length < 2 ? (itens[0] ?? '') : `${itens.slice(0, -1).join(', ')} e ${itens.at(-1)}`;
}

/** Texto que a resposta mostra no documento. */
const textoResposta = (r: Demanda['respostas'][number]) => (r.naoSei ? 'Não sei' : [...r.rotulos, ...(r.outro ? [r.outro] : [])].join(', '));

const TIPOS: readonly { tipo: Requisito['tipo']; nome: string; um: string; varios: string }[] = [
  { tipo: 'RF', nome: 'Requisitos funcionais', um: 'funcional', varios: 'funcionais' },
  { tipo: 'RNF', nome: 'Requisitos não funcionais', um: 'não funcional', varios: 'não funcionais' },
  { tipo: 'REGRA', nome: 'Regras de negócio', um: 'regra de negócio', varios: 'regras de negócio' },
];

const DIA_MS = 86_400_000;

/**
 * Relatório que sai do sistema em "Imprimir ou salvar PDF". É "Documento de requisitos" só quando o servidor diz que
 * todas as condições do autor estão cumpridas (`demanda.relatorio.documento`: viabilidade possível, metodologia e
 * datas, requisitos aprovados sem nenhum proposto, tipo de solução e protótipo validados). Fora disso é "Resumo da
 * demanda", com os requisitos aprovados até agora; numa demanda inviável, é o resumo de encerramento.
 *
 * Montado por regra a partir dos registros. O único texto escrito por IA que aparece é o "entendimento" dos pontos
 * lidos do texto, sempre com a origem (modelo, simulador ou regra fixa) e como sugestão não validada pela equipe.
 * Sai sempre a versão pública, mesmo impressa pela equipe (segurança M6): requisitos só aprovados, sem "com edição",
 * sem contagem de requisitos em validação e histórico sem rejeições nem autores de IA. Das fontes, só título, tipo e
 * data: o texto da ata fica na plataforma (decisão do autor, 2026-11-06).
 */
@Component({
  selector: 'nx-documento-requisitos',
  imports: [...UI],
  templateUrl: './documento-requisitos.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DocumentoRequisitosComponent {
  demanda = input.required<Demanda>();
  pessoas = input.required<Pessoa[]>();

  readonly ESTADO_DEMANDA = ESTADO_DEMANDA;
  readonly PRIORIDADE = PRIORIDADE;
  readonly TEMA_ENTREVISTA = TEMA_ENTREVISTA;
  readonly dataCompleta = dataCompleta;
  readonly dataHora = dataHora;
  readonly textoResposta = textoResposta;
  readonly origemEntendimento = origemEntendimento;

  readonly solicitante = computed(() => this.pessoa(this.demanda().solicitanteId));
  readonly responsavel = computed(() => this.pessoa(this.demanda().responsavelId));
  /** Responsáveis pelo desenvolvimento (§5.8): os devs vinculados pelo administrador ou pelo líder. */
  readonly nomesDevs = computed(() => (this.demanda().devs ?? []).map((p) => p.nome).join(', '));
  readonly aprovados = computed(() => this.demanda().requisitos.filter((r) => r.estado === 'APROVADO'));
  readonly esclarecidos = computed(() => this.demanda().entrevista?.esclarecidos ?? []);
  /** Sem todas as condições do autor, o que sai é o resumo (a conta vem do servidor; sem ela, resumo). */
  readonly preliminar = computed(() => !this.demanda().relatorio?.documento);
  /** Demanda inviável: o resumo é de encerramento, sem "pode mudar" nem "a definir" (QA 4). */
  readonly encerrada = computed(() => this.demanda().estado === 'INVIAVEL');
  readonly titulo = computed(() => (this.preliminar() ? 'Resumo da demanda' : 'Documento de requisitos'));
  readonly historico = computed(() => historicoPublico(this.demanda().historico));
  readonly confirmadoEm = computed(() => this.demanda().entrevista?.entendidoConfirmadoEm);

  readonly requisitosPorTipo = computed(() =>
    TIPOS.map((t) => ({ ...t, itens: this.aprovados().filter((r) => r.tipo === t.tipo) })).filter((g) => g.itens.length));

  /** Cenário escolhido com a pontuação dele. */
  readonly escolhido = computed(() => {
    const c = this.demanda().cenario;
    return c?.ranking.find((r) => r.tipo === c.recomendado);
  });
  readonly cenarioValidado = computed(() => this.demanda().cenario?.estado === 'APROVADO');
  readonly indefinicao = computed(() => indefinicaoCenario(this.demanda().cenario));
  readonly baseCenario = computed(() => baseDoCenario(this.demanda()));
  /** "Ainda não validado" ou, numa demanda encerrada, "não validado". */
  readonly naoValidado = computed(() => (this.encerrada() ? 'Não validado' : 'Ainda não validado'));

  /** "60 dias" (QA 9: "1 dia"). */
  readonly periodo = computed(() => {
    const p = this.demanda().solicitacao?.planejamento;
    return p ? contar(Math.max(1, Math.round((Date.parse(p.previsao) - Date.parse(p.inicio)) / DIA_MS)), 'dia', 'dias') : '';
  });

  /** Respostas "Não sei": viram pendência a resolver com o solicitante. */
  readonly emAberto = computed(() => this.demanda().respostas.filter((r) => r.naoSei));

  /** Pendências: o que falta para o documento (do servidor, texto público) e o que o próprio levantamento deixou aberto. */
  readonly pendencias = computed(() => {
    const d = this.demanda();
    if (this.encerrada()) return [];
    const lista: string[] = this.emAberto().map((r) => `Sem resposta do solicitante: ${r.enunciado}`);
    lista.push(...(d.relatorio?.faltam ?? []));
    if (d.solicitacao?.viabilidade?.possivel && !d.solicitacao.reuniao) lista.push('Reunião de validação das regras ainda não agendada.');
    if (!this.preliminar()) {
      lista.push('Critérios de aceite ainda não registrados: o NEXUS guarda título e descrição de cada requisito.');
      lista.push('Histórico de versões do documento ainda não registrado: vale o histórico da demanda, abaixo.');
    }
    return lista;
  });

  /** Indicadores do topo. Só o que existe: nada é estimado. */
  readonly indicadores = computed(() => {
    const d = this.demanda();
    const e = this.escolhido();
    const ind = this.indefinicao();
    const previsao = d.solicitacao?.planejamento?.previsao;
    const semDado = this.encerrada() ? 'Não se aplica' : 'A definir';
    const nota = e && !this.cenarioValidado() ? this.naoValidado().toLowerCase() : '';
    return [
      this.aprovados().length || !this.preliminar()
        ? { rotulo: this.preliminar() ? 'Requisitos aprovados até agora' : 'Requisitos aprovados', valor: String(this.aprovados().length), nota: '' }
        : { rotulo: 'Respostas da entrevista', valor: String(d.respostas.length), nota: '' },
      { rotulo: 'Tipo de solução', valor: !e ? semDado : ind?.tipo === 'SEM_SINAIS' ? 'Sem indicação' : e.nome, nota },
      { rotulo: 'Aderência', valor: !e || ind?.tipo === 'SEM_SINAIS' ? 'Sem cálculo' : `${e.pontuacao}%`, nota: ind?.tipo === 'EMPATE' ? 'empate' : '' },
      { rotulo: 'Previsão de entrega', valor: previsao ? dataCurta(previsao) : semDado, nota: '' },
    ];
  });

  /** Resumo executivo, frase por frase, a partir dos registros. */
  readonly resumo = computed(() => {
    const d = this.demanda();
    const s = d.solicitacao;
    const p = this.solicitante();
    const autor = p ? ` por ${p.nome}${p.organizacao ? `, de ${p.organizacao},` : ''}` : '';
    const frases = [`A demanda ${d.codigo} foi aberta${autor} em ${dataCompleta(d.criadaEm)} e está na situação "${ESTADO_DEMANDA[d.estado].rotulo}".`];

    const fontes = [
      ...(d.respostas.length ? [contar(d.respostas.length, 'resposta da entrevista', 'respostas da entrevista')] : []),
      ...(this.esclarecidos().length ? [`${contar(this.esclarecidos().length, 'ponto entendido do texto', 'pontos entendidos do texto')} (leitura sugerida, não validada pela equipe)`] : []),
      ...(d.fontes.length ? [contar(d.fontes.length, 'fonte de informação', 'fontes de informação')] : []),
    ];
    if (fontes.length) frases.push(`O levantamento reuniu ${emLista(fontes)}.`);

    const e = this.escolhido();
    const ind = this.indefinicao();
    if (e) {
      const situacao = this.cenarioValidado() ? 'validado pela equipe' : `calculado por regra e ${this.naoValidado().toLowerCase()} pela equipe`;
      if (ind?.tipo === 'SEM_SINAIS') {
        frases.push('O levantamento não trouxe sinais para indicar um tipo de solução; a equipe define.');
      } else if (ind?.tipo === 'EMPATE') {
        frases.push(`${emLista(ind.empatados.map((c) => c.nome))} empataram, com ${e.pontuacao}% de aderência cada; a escolha fica para a equipe.`);
      } else if (d.cenario?.escolhaManual) {
        frases.push(`O tipo de solução escolhido é ${e.nome} (${e.pontuacao}% de aderência pelos sinais), ${this.cenarioValidado() ? 'validado pela equipe' : `${this.naoValidado().toLowerCase()} pela equipe`}.`);
      } else {
        const motivos = e.motivos.slice(0, 3).map((m) => m.toLowerCase());
        frases.push(`O tipo de solução indicado é ${e.nome}, com ${e.pontuacao}% de aderência${motivos.length ? `, principalmente por: ${emLista(motivos)}` : ''}; ${situacao}.`);
      }
    }

    if (s?.viabilidade) {
      const decisao = s.viabilidade.possivel ? 'viável' : 'inviável';
      frases.push(`A equipe avaliou a demanda como ${decisao} em ${dataCompleta(s.viabilidade.decididoEm)}.`);
    }
    if (s?.planejamento) {
      const pl = s.planejamento;
      frases.push(`O trabalho segue a metodologia ${pl.metodologia}, de ${dataCompleta(pl.inicio)} a ${dataCompleta(pl.previsao)}.`);
    }

    const grupos = this.requisitosPorTipo().map((g) => contar(g.itens.length, g.um, g.varios));
    if (this.encerrada()) {
      frases.push('A demanda foi encerrada: não haverá documento de requisitos.');
    } else if (!this.preliminar()) {
      frases.push(`Foram aprovados ${contar(this.aprovados().length, 'requisito', 'requisitos')}: ${emLista(grupos)}.`);
    } else if (this.aprovados().length) {
      frases.push(`Até agora a equipe aprovou ${contar(this.aprovados().length, 'requisito', 'requisitos')} (${emLista(grupos)}). O documento de requisitos sai quando as pendências forem resolvidas.`);
    } else {
      frases.push(s ? 'A equipe ainda não aprovou requisitos: as questões técnicas seguem em aberto.' : 'A demanda ainda não foi enviada para a equipe: as questões técnicas seguem em aberto.');
    }
    return frases;
  });

  private pessoa(id?: string) { return this.pessoas().find((p) => p.id === id); }

  /** Quem aprovou e quando. Sem "com edição": a edição é parte da validação interna (segurança M6). */
  decisaoDe(r: Requisito) {
    return `${r.decididoPor ? `${r.decididoPor}, ` : ''}${dataCompleta(r.decididoEm)}`;
  }

  /** "Sugestão de gemini-x" / "simulador de demonstração" / "regra fixa", com maiúscula para a tabela. */
  origemItem(e: ItemEsclarecido) {
    const o = origemEntendimento(e);
    return `${o[0].toUpperCase()}${o.slice(1)}`;
  }
}
