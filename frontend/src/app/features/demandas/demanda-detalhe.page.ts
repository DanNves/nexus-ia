import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router, RouterLink } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { Observable, Subscription, finalize, forkJoin, map, of, switchMap } from 'rxjs';
import { NexusApi, lerErro } from '../../core/api/nexus-api.service';
import { Atividade, Demanda, Dev, Job, Metodologia, Pergunta, Pessoa, ProximaPergunta, Requisito, Resumo, StatusIa, TipoCenario } from '../../core/api/models';
import { OpcaoMulti } from '../../shared/ui/multisselecao.component';
import { SessionService } from '../../core/session.service';
import { UI } from '../../shared/ui/ui.components';
import { ToastService } from '../../shared/ui/toast.service';
import { RASCUNHO, RascunhoService } from '../../shared/rascunho/rascunho';
import { DocumentoRequisitosComponent } from './documento-requisitos.component';
import {
  CENARIO, ESTADO_ATIVIDADE, ESTADO_DEMANDA, PRIORIDADE, TEMA_ENTREVISTA, dataCurta, dataHora, paraInputData, paraInputDataHora, relativo,
} from '../../shared/labels';
import { baseDoCenario, contar, indefinicaoCenario } from '../../shared/relatorio';

type Aba = 'resumo' | 'levantamento' | 'prototipo' | 'solicitacao' | 'requisitos' | 'documento';

const ABAS: Aba[] = ['resumo', 'levantamento', 'prototipo', 'solicitacao', 'requisitos', 'documento'];

/** Situação de cada etapa na barra: feito (✓), atual (número azul), espera (cinza), pausado (stand-by), erro (inviável). */
type SituacaoEtapa = 'feito' | 'atual' | 'espera' | 'pausado' | 'erro';

interface Etapa { id: Aba; rotulo: string; numero?: number; situacao: SituacaoEtapa; status: string }

/** O que a pessoa deve fazer agora (faixa no topo do Resumo). */
interface ProximoPasso {
  titulo: string;
  texto: string;
  icone: string;
  tom: 'acao' | 'neutra' | 'ok' | 'erro';
  acao?: { rotulo: string; aba?: Aba; retomar?: boolean };
}

const LEVANTANDO = ['RASCUNHO', 'EM_LEVANTAMENTO'];

/** Pedidos de rodada seguidos sem nenhuma pergunta nova antes de desistir da IA nesta rodada (evita laço). */
const MAX_PEDIDOS_SEGUIDOS = 2;
/** Mostra a linha da cota quando restarem até tantas gerações com IA hoje. */
const AVISO_COTA_A_PARTIR = 5;

interface EscolhaSalva { perguntaId: string; valores: string[]; outro: string; usarOutro: boolean; naoSei?: boolean }

@Component({
  selector: 'nx-demanda-detalhe',
  imports: [RouterLink, FormsModule, ...UI, ...RASCUNHO, DocumentoRequisitosComponent],
  templateUrl: './demanda-detalhe.page.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DemandaDetalhePage {
  readonly sessao = inject(SessionService);
  private api = inject(NexusApi);
  private router = inject(Router);
  private toast = inject(ToastService);
  private rascunhos = inject(RascunhoService);
  private destroyRef = inject(DestroyRef);

  id = input.required<string>();
  aba = input<string>();

  readonly abaAtual = computed<Aba>(() => (ABAS.includes(this.aba() as Aba) ? (this.aba() as Aba) : 'resumo'));
  readonly d = signal<Demanda | null>(null);
  readonly erroCarga = signal('');
  readonly pessoas = signal<Pessoa[]>([]);
  readonly atividades = signal<Atividade[]>([]);

  readonly ESTADO_DEMANDA = ESTADO_DEMANDA;
  readonly ESTADO_ATIVIDADE = ESTADO_ATIVIDADE;
  readonly PRIORIDADE = PRIORIDADE;
  readonly CENARIO = CENARIO;
  readonly TEMA_ENTREVISTA = TEMA_ENTREVISTA;
  readonly dataCurta = dataCurta;
  readonly dataHora = dataHora;
  readonly relativo = relativo;
  readonly contar = contar;

  // Entrevista
  readonly pergunta = signal<Pergunta | null>(null);
  readonly progresso = signal({ respondidas: 0, estimadas: 1 });
  readonly entrevistaFim = signal(false);
  readonly escolhidas = signal<string[]>([]);
  outro = '';
  readonly usarOutro = signal(false);
  readonly respondendo = signal(false);
  readonly erroPergunta = signal('');
  readonly carregandoPergunta = signal(false);
  readonly erroCargaPergunta = signal('');
  readonly naoSei = signal(false);
  /** Motivo de as perguntas atuais virem do roteiro padrão (linha discreta na tela). */
  readonly motivoRoteiro = signal('');
  /** A IA indicou que o texto não descreve uma necessidade de software: a entrevista espera a descrição. */
  readonly foraDoEscopo = signal(false);
  novaNecessidade = '';
  readonly erroNecessidade = signal('');
  readonly enviandoNecessidade = signal(false);
  /** Um pedido de "Corrigir" ou "Está correto" por vez (QA 13: duplo clique). */
  readonly corrigindo = signal(false);
  readonly confirmando = signal(false);
  /** "O que já entendemos" da última rodada gerada (IA ou simulador); o roteiro padrão não tem resumo. */
  readonly resumoEntrevista = computed(() =>
    [...(this.d()?.entrevista?.rodadas ?? [])].reverse().find((r) => r.fonte !== 'ROTEIRO' && !!r.resumo));
  /** O que já ficou claro pelo texto da demanda: estas perguntas não foram feitas. */
  readonly esclarecidos = computed(() => this.d()?.entrevista?.esclarecidos ?? []);
  /** Item lido pela IA dá o rótulo da lista; sem nenhum, a leitura foi do simulador ou da regra fixa. */
  readonly origemEsclarecidos = computed(() => {
    const itens = this.esclarecidos();
    return itens.find((e) => e.origem === 'IA') ?? itens[0];
  });
  /** Rodada da IA em preparo: etapa do job para o estado de espera. */
  readonly preparando = signal<{ etapa: string; percentual: number } | null>(null);
  readonly statusIa = signal<StatusIa | null>(null);
  private pedidosSeguidos = 0;
  private rodada$?: Subscription;

  /** Linha discreta da cota: só quando falta pouco ou acabou (nada de alarme). */
  readonly avisoCota = computed(() => {
    const c = this.statusIa()?.cota;
    if (!c) return '';
    const restam = Math.max(0, c.limiteDiario - c.usadasHoje);
    if (restam === 0) return 'Os usos da IA de hoje acabaram. As próximas perguntas seguem pelo roteiro padrão.';
    if (restam <= AVISO_COTA_A_PARTIR) return `Restam ${restam} ${restam === 1 ? 'uso' : 'usos'} da IA hoje. Depois, as perguntas seguem pelo roteiro padrão.`;
    return '';
  });

  // Jobs
  readonly job = signal<Job | null>(null);

  // Formulários da equipe
  readonly erros = signal<Record<string, string[]>>({});
  readonly salvando = signal(false);
  viab = { possivel: null as boolean | null, justificativa: '' };
  reuniao = { data: '', local: 'Videochamada', pauta: 'Validar as regras de negócio com o solicitante.' };
  plano = { metodologia: '', inicio: '', previsao: '' };
  /** Metodologias ativas (GET /metodologias, cadastradas na Administração). `null` = não carregou. */
  readonly metodologias = signal<Metodologia[] | null>(null);
  readonly erroMetodologias = signal('');

  // Desenvolvedores vinculados: administrador ou líder edita; o resto da equipe e o solicitante só leem.
  /** Devs ativos com as equipes (GET /devs, só equipe). `null` = não carregou (solicitante ou erro). */
  readonly devsDisponiveis = signal<Dev[] | null>(null);
  readonly erroDevs = signal('');
  readonly editandoDevs = signal(false);
  readonly devsSel = signal<string[]>([]);
  readonly salvandoDevs = signal(false);
  readonly errosDevs = signal<string[]>([]);
  readonly podeVincular = computed(() => {
    const d = this.d();
    return !!d?.solicitacao && d.estado !== 'INVIAVEL' && this.sessao.podeVincularDevs();
  });
  /** Devs da demanda por equipe (a pessoa aparece em cada equipe ativa em que está). Sem /devs, uma lista só. */
  readonly gruposDevs = computed(() => agruparPorEquipe(this.d()?.devs ?? [], this.devsDisponiveis()));
  /** Opções do editor: devs ativos por equipe, mais os já vinculados que deixaram de ser devs ativos (para tirar). */
  readonly opcoesDevs = computed<OpcaoMulti[]>(() => {
    const todos = this.devsDisponiveis() ?? [];
    const opcoes: OpcaoMulti[] = [];
    for (const g of agruparPorEquipe(todos, todos)) g.devs.forEach((p) => opcoes.push({ id: p.id, nome: p.nome, grupo: g.nome }));
    for (const p of this.d()?.devs ?? []) {
      if (!todos.some((x) => x.id === p.id)) opcoes.push({ id: p.id, nome: p.nome, detalhe: 'não é mais dev ativo', grupo: 'Indisponíveis' });
    }
    return opcoes;
  });

  // Validação de tipo de solução e protótipo pela equipe
  readonly rejeitandoArtefato = signal<'cenario' | 'prototipo' | null>(null);
  motivoArtefato = '';
  readonly erroArtefato = signal('');
  readonly decidindoArtefato = signal(false);

  // Requisitos
  readonly editando = signal<string | null>(null);
  readonly rejeitando = signal<string | null>(null);
  edicao = { titulo: '', descricao: '' };
  motivo = '';

  readonly telaAtual = signal(0);

  readonly progressoPct = computed(() => {
    const p = this.progresso();
    return Math.min(100, Math.round((p.respondidas / Math.max(1, p.estimadas)) * 100));
  });

  /** Quem abriu a demanda responde a entrevista e decide como seguir, seja solicitante ou alguém da equipe. */
  readonly souSolicitante = computed(() => !!this.d() && this.d()!.solicitanteId === this.sessao.pessoaId());

  readonly podeEditarLevantamento = computed(() => {
    const d = this.d();
    return !!d && this.souSolicitante() && LEVANTANDO.includes(d.estado);
  });

  readonly requisitosPorTipo = computed(() => {
    const lista = this.d()?.requisitos ?? [];
    const visiveis = this.sessao.ehEquipe() ? lista : lista.filter((r) => r.estado === 'APROVADO');
    return (['RF', 'RNF', 'REGRA'] as const)
      .map((t) => ({ tipo: t, nome: t === 'RF' ? 'Funcionais' : t === 'RNF' ? 'Não funcionais' : 'Regras de negócio', itens: visiveis.filter((r) => r.tipo === t) }))
      .filter((g) => g.itens.length);
  });

  readonly aprovados = computed(() => (this.d()?.requisitos ?? []).filter((r) => r.estado === 'APROVADO'));
  readonly propostos = computed(() => (this.d()?.requisitos ?? []).filter((r) => r.estado === 'PROPOSTO').length);
  /**
   * "Documento de requisitos" só com todas as condições do autor (viabilidade possível, metodologia e datas, requisitos
   * aprovados sem nenhum proposto, tipo de solução e protótipo validados). A conta é do servidor (`relatorio`).
   */
  readonly documentoPronto = computed(() => !!this.d()?.relatorio?.documento);
  /** Já há o que extrair (QA 1: requisito aprovado também conta, mesmo sem fontes nem respostas). */
  readonly temRelatorio = computed(() => {
    const d = this.d();
    return !!d && (d.fontes.length > 0 || d.respostas.length > 0 || this.esclarecidos().length > 0 || this.aprovados().length > 0 || !!d.cenario);
  });
  /** Frase da barra do Documento: o que é o relatório agora e o que falta. */
  readonly textoRelatorio = computed(() => {
    const d = this.d();
    if (!d) return '';
    if (this.documentoPronto()) return 'Resumo, levantamento, solução, planejamento e requisitos aprovados, tudo validado pela equipe, em um só documento.';
    if (d.estado === 'INVIAVEL') return 'Resumo final: a equipe marcou esta demanda como inviável, então não haverá documento de requisitos.';
    const faltam = (d.relatorio?.faltam ?? []).map((f) => f.replace(/\.$/, '').toLowerCase());
    return `Resumo do que já existe. Vira documento de requisitos quando tudo estiver validado${faltam.length ? `. Falta: ${faltam.join('; ')}` : ''}.`;
  });
  /** De onde vieram os sinais do cenário, para o selo (PO B2). */
  readonly baseCenario = computed(() => { const d = this.d(); return d ? baseDoCenario(d) : ''; });
  /** Sem sinais ou empate: a recomendação não é clara (QA 15). */
  readonly indefinicao = computed(() => indefinicaoCenario(this.d()?.cenario));
  /** Sem nenhuma resposta, o cenário sai do texto: o solicitante confirma a lista antes (decisão do autor, 2026-11-06). */
  readonly precisaConfirmar = computed(() => {
    const d = this.d();
    return !!d && this.podeEditarLevantamento() && !d.cenario && !d.respostas.length && this.esclarecidos().length > 0 && !d.entrevista?.entendidoConfirmadoEm;
  });
  /** "Com base no seu texto e nas 3 respostas" (QA 8). */
  readonly baseRecomendacao = computed(() => {
    const d = this.d();
    if (!d) return '';
    const n = d.respostas.length;
    const resp = n === 0 ? '' : n === 1 ? 'na sua resposta' : `nas ${n} respostas`;
    if (this.esclarecidos().length) return resp ? `Com base no seu texto e ${resp}` : 'Com base no seu texto';
    return `Com base ${resp || 'no que você respondeu'}`;
  });
  /** Equipe valida tipo de solução e protótipo depois da solicitação, fora de uma demanda inviável. */
  readonly podeValidar = computed(() => {
    const d = this.d();
    return !!d && this.sessao.ehEquipe() && !!d.solicitacao && d.estado !== 'INVIAVEL';
  });

  /** Barra única de etapas: substitui a antiga linha do tempo + abas (CLAUDE.md §11). */
  readonly etapas = computed<Etapa[]>(() => {
    const d = this.d();
    if (!d) return [];
    const e = d.estado;
    const equipe = this.sessao.ehEquipe();
    const aprovados = this.aprovados().length;
    const propostos = this.propostos();

    let lev: Pick<Etapa, 'situacao' | 'status'>;
    if (e === 'STAND_BY') lev = { situacao: 'pausado', status: 'Em stand-by' };
    else if (!LEVANTANDO.includes(e)) lev = { situacao: 'feito', status: 'Concluído' };
    else if (!this.souSolicitante()) lev = { situacao: 'atual', status: 'Solicitante respondendo' };
    else if (d.cenario) lev = { situacao: 'atual', status: 'Escolha como seguir' };
    else if (d.respostas.length) lev = { situacao: 'atual', status: contar(d.respostas.length, 'respondida', 'respondidas') };
    else lev = { situacao: 'atual', status: 'Comece por aqui' };

    const proto: Pick<Etapa, 'situacao' | 'status'> = !d.prototipo
      ? { situacao: 'espera', status: 'Após as perguntas' }
      : d.prototipo.estado === 'APROVADO' ? { situacao: 'feito', status: 'Validado' }
      : d.prototipo.estado === 'REJEITADO' ? { situacao: 'atual', status: 'Rejeitado' }
      : this.podeValidar() ? { situacao: 'atual', status: 'Para validar' }
      : { situacao: 'feito', status: 'Sugestão pronta' };

    let sol: Pick<Etapa, 'situacao' | 'status'>;
    if (!d.solicitacao) sol = { situacao: 'espera', status: 'Não enviada' };
    else if (e === 'INVIAVEL') sol = { situacao: 'erro', status: 'Inviável' };
    else if (e === 'EM_DESENVOLVIMENTO' || e === 'ENTREGUE') sol = { situacao: 'feito', status: ESTADO_DEMANDA[e].rotulo };
    else if (e === 'SOLICITADO' || e === 'EM_ANALISE') sol = { situacao: 'atual', status: equipe && !d.solicitacao.viabilidade ? 'Avaliar' : 'Em análise' };
    else sol = { situacao: 'atual', status: ESTADO_DEMANDA[e].rotulo };

    let req: Pick<Etapa, 'situacao' | 'status'>;
    if (equipe && propostos) req = { situacao: 'atual', status: `${propostos} para validar` };
    else if (aprovados) req = { situacao: 'feito', status: contar(aprovados, 'aprovado', 'aprovados') };
    else if (e === 'INVIAVEL') req = { situacao: 'espera', status: 'Não se aplica' };
    else req = { situacao: 'espera', status: d.solicitacao?.viabilidade?.possivel ? 'Em elaboração' : 'Após a análise' };

    const doc: Pick<Etapa, 'situacao' | 'status'> = this.documentoPronto()
      ? { situacao: 'feito', status: 'Disponível' }
      : e === 'INVIAVEL' ? { situacao: 'espera', status: 'Resumo final' }
      : { situacao: 'espera', status: this.temRelatorio() ? 'Resumo disponível' : 'Após os requisitos' };

    return [
      { id: 'resumo', rotulo: 'Resumo', situacao: 'espera', status: 'Visão da demanda' },
      { id: 'levantamento', rotulo: 'Levantamento', numero: 1, ...lev },
      { id: 'prototipo', rotulo: 'Protótipo', numero: 2, ...proto },
      { id: 'solicitacao', rotulo: 'Solicitação', numero: 3, ...sol },
      { id: 'requisitos', rotulo: 'Requisitos', numero: 4, ...req },
      { id: 'documento', rotulo: 'Documento', numero: 5, ...doc },
    ];
  });

  readonly proximoPasso = computed<ProximoPasso | null>(() => {
    const d = this.d();
    if (!d) return null;
    const e = d.estado;
    const meu = this.souSolicitante();
    const equipe = this.sessao.ehEquipe();
    const s = d.solicitacao;

    if (e === 'STAND_BY') {
      return meu
        ? { titulo: 'Esta demanda está em stand-by', texto: 'Retome quando quiser continuar o levantamento ou enviar para a equipe.', icone: 'pause', tom: 'neutra', acao: { rotulo: 'Retomar', retomar: true } }
        : { titulo: 'Em stand-by', texto: 'O solicitante guardou a demanda para decidir depois.', icone: 'pause', tom: 'neutra' };
    }
    if (LEVANTANDO.includes(e)) {
      if (!meu) return { titulo: 'O solicitante ainda está no levantamento', texto: `${contar(d.respostas.length, 'pergunta respondida', 'perguntas respondidas')} até agora. A demanda chega para a equipe quando ele enviar a solicitação.`, icone: 'clock', tom: 'neutra' };
      if (d.cenario) return { titulo: 'Falta escolher como seguir', texto: 'Veja o tipo de solução recomendado e o protótipo, e decida entre stand-by ou enviar para a equipe.', icone: 'send', tom: 'acao', acao: { rotulo: 'Decidir', aba: 'levantamento' } };
      return d.respostas.length
        ? { titulo: 'Continue o levantamento', texto: `${contar(d.respostas.length, 'pergunta respondida', 'perguntas respondidas')}. Suas respostas ficam salvas: continue de onde parou.`, icone: 'spark', tom: 'acao', acao: { rotulo: 'Continuar', aba: 'levantamento' } }
        : { titulo: 'Responda algumas perguntas rápidas', texto: 'São perguntas simples, com opções, para entender o que se encaixa na sua necessidade.', icone: 'spark', tom: 'acao', acao: { rotulo: 'Começar', aba: 'levantamento' } };
    }
    if (e === 'INVIAVEL') {
      return { titulo: 'A equipe marcou como inviável', texto: s?.viabilidade?.justificativa ?? '', icone: 'x-circle', tom: 'erro', acao: { rotulo: 'Ver detalhes', aba: 'solicitacao' } };
    }
    if (equipe && this.propostos()) {
      return { titulo: `${contar(this.propostos(), 'requisito aguardando', 'requisitos aguardando')} sua validação`, texto: 'Aprove, edite ou rejeite cada sugestão. Nada é aprovado sozinho.', icone: 'check-circle', tom: 'acao', acao: { rotulo: 'Validar', aba: 'requisitos' } };
    }
    if (e === 'SOLICITADO' || e === 'EM_ANALISE') {
      if (equipe && !s?.viabilidade) return { titulo: 'Avalie se é possível fazer', texto: 'Marque a viabilidade com uma justificativa. Depois, agende a reunião com o solicitante.', icone: 'send', tom: 'acao', acao: { rotulo: 'Avaliar', aba: 'solicitacao' } };
      if (equipe) return { titulo: 'Agende a reunião com o solicitante', texto: 'A reunião serve para validar as regras de negócio antes do planejamento.', icone: 'calendar', tom: 'acao', acao: { rotulo: 'Agendar', aba: 'solicitacao' } };
      return { titulo: 'A equipe está analisando sua solicitação', texto: 'Você recebe uma notificação quando ela responder.', icone: 'clock', tom: 'neutra', acao: { rotulo: 'Acompanhar', aba: 'solicitacao' } };
    }
    if (e === 'REUNIAO_AGENDADA') {
      return equipe
        ? { titulo: 'Defina a metodologia e as datas', texto: s?.reuniao ? `Reunião em ${dataHora(s.reuniao.data)}.` : '', icone: 'calendar', tom: 'acao', acao: { rotulo: 'Planejar', aba: 'solicitacao' } }
        : { titulo: 'Reunião marcada', texto: s?.reuniao ? `${dataHora(s.reuniao.data)}. ${s.reuniao.pauta}` : '', icone: 'calendar', tom: 'neutra', acao: { rotulo: 'Ver detalhes', aba: 'solicitacao' } };
    }
    // Tipo de solução e protótipo também passam pela equipe (§5.7 item 4) depois de a demanda ser possível.
    if (equipe && s?.viabilidade?.possivel && (d.cenario?.estado !== 'APROVADO' || d.prototipo?.estado !== 'APROVADO') && ['PLANEJADO', 'EM_DESENVOLVIMENTO'].includes(e)) {
      const aba: Aba = d.cenario?.estado !== 'APROVADO' ? 'levantamento' : 'prototipo';
      return { titulo: 'Valide o tipo de solução e o protótipo', texto: 'O documento de requisitos só sai com os dois validados pela equipe. Aprove ou rejeite com motivo.', icone: 'check-circle', tom: 'acao', acao: { rotulo: 'Validar', aba } };
    }
    if (e === 'PLANEJADO') {
      if (equipe) {
        return this.aprovados().length
          ? { titulo: 'Tudo pronto para começar', texto: 'Planejamento definido e requisitos aprovados.', icone: 'play', tom: 'acao', acao: { rotulo: 'Iniciar', aba: 'solicitacao' } }
          : { titulo: 'Escreva e aprove os requisitos', texto: 'O desenvolvimento só começa com requisitos aprovados.', icone: 'check-circle', tom: 'acao', acao: { rotulo: 'Ir para requisitos', aba: 'requisitos' } };
      }
      const pl = s?.planejamento;
      return { titulo: 'Trabalho planejado', texto: pl ? `${pl.metodologia}, de ${dataCurta(pl.inicio)} a ${dataCurta(pl.previsao)}.` : '', icone: 'calendar', tom: 'neutra' };
    }
    const verRelatorio = this.documentoPronto() ? 'Ver documento' : 'Ver resumo';
    if (e === 'EM_DESENVOLVIMENTO') {
      return {
        titulo: 'Em desenvolvimento',
        texto: this.documentoPronto() ? 'O documento de requisitos reúne tudo o que foi validado pela equipe.' : 'O resumo da demanda mostra o que já foi aprovado; o documento de requisitos sai quando tudo estiver validado.',
        icone: 'play', tom: 'ok', acao: { rotulo: verRelatorio, aba: 'documento' },
      };
    }
    if (e === 'ENTREGUE') {
      return { titulo: 'Entregue', texto: 'A solução foi publicada. Se algo não funcionar, abra um chamado pela solução.', icone: 'check-circle', tom: 'ok', acao: { rotulo: verRelatorio, aba: 'documento' } };
    }
    return null;
  });

  /** Recarrega a pergunta só quando muda a demanda ou a permissão, não a cada atualização da demanda. */
  private readonly gatilhoPergunta = computed(() => {
    const d = this.d();
    return this.abaAtual() === 'levantamento' && d && this.podeEditarLevantamento() ? d.id : '';
  });

  constructor() {
    effect(() => {
      const id = this.id();
      this.sessao.perfil();
      untracked(() => this.carregar(id));
    });
    effect(() => {
      if (this.gatilhoPergunta()) untracked(() => this.carregarPergunta());
    });
  }

  carregar(id: string) {
    this.d.set(null);
    this.erroCarga.set('');
    // Atividades são internas da equipe; o cliente não as consulta.
    const atividades$ = this.sessao.ehEquipe() ? this.api.atividades(id) : of<Atividade[]>([]);
    forkJoin({ d: this.api.demanda(id), p: this.api.pessoas(), a: atividades$ }).subscribe({
      next: ({ d, p, a }) => { this.d.set(d); this.pessoas.set(p); this.atividades.set(a); this.prepararFormularios(d); },
      error: (e) => this.erroCarga.set(lerErro(e).mensagem),
    });
    this.carregarApoioEquipe();
  }

  /** Metodologias e devs (rotas reais, só equipe). Falha aqui não impede de ver a demanda: a tela avisa onde precisa. */
  private carregarApoioEquipe() {
    this.metodologias.set(null);
    this.devsDisponiveis.set(null);
    this.erroDevs.set('');
    if (!this.sessao.ehEquipe()) return;
    this.erroMetodologias.set('');
    this.api.metodologias().subscribe({ next: (m) => this.metodologias.set(m), error: (e) => { this.metodologias.set([]); this.erroMetodologias.set(lerErro(e).mensagem); } });
    this.api.devs().subscribe({ next: (l) => this.devsDisponiveis.set(l), error: (e) => this.erroDevs.set(lerErro(e).mensagem) });
  }

  abrirDevs() {
    this.devsSel.set((this.d()?.devs ?? []).map((p) => p.id));
    this.errosDevs.set([]);
    this.editandoDevs.set(true);
    if (!this.devsDisponiveis()) this.api.devs().subscribe({ next: (l) => { this.devsDisponiveis.set(l); this.erroDevs.set(''); }, error: (e) => this.erroDevs.set(lerErro(e).mensagem) });
  }

  nomesDevs(d: Demanda) { return (d.devs ?? []).map((p) => p.nome).join(', '); }

  salvarDevs() {
    const d = this.d();
    if (!d) return;
    this.salvandoDevs.set(true);
    this.api.vincularDevs(d.id, [...new Set(this.devsSel())]).pipe(finalize(() => this.salvandoDevs.set(false))).subscribe({
      next: (nd) => {
        const n = nd.devs?.length ?? 0;
        this.d.set(nd);
        this.editandoDevs.set(false);
        this.toast.ok(n ? `${contar(n, 'dev vinculado', 'devs vinculados')} a esta demanda.` : 'Nenhum dev vinculado a esta demanda agora.');
      },
      error: (e) => { const er = lerErro(e); this.errosDevs.set(er.campos?.['devIds'] ?? []); this.toast.erro(er.mensagem); },
    });
  }

  private prepararFormularios(d: Demanda) {
    const amanha = new Date(); amanha.setDate(amanha.getDate() + 2); amanha.setHours(10, 0, 0, 0);
    this.reuniao.data = paraInputDataHora(amanha);
    const ini = new Date(); ini.setDate(ini.getDate() + 7);
    const fim = new Date(); fim.setDate(fim.getDate() + 60);
    this.plano = { metodologia: '', inicio: paraInputData(ini), previsao: paraInputData(fim) };
    this.viab = { possivel: null, justificativa: '' };
    if (d.cenario && this.telaAtual() >= (d.prototipo?.telas.length ?? 0)) this.telaAtual.set(0);
  }

  irAba(a: Aba) { void this.router.navigate(['/demandas', this.id(), a === 'resumo' ? [] : a].flat()); }

  seguirProximo(p: ProximoPasso) {
    if (p.acao?.retomar) this.retomar();
    else if (p.acao?.aba) this.irAba(p.acao.aba);
  }

  pessoa(id?: string) { return this.pessoas().find((p) => p.id === id); }

  /** Chave de rascunho por demanda (autosave). */
  rascunho(parte: string) { return `demanda.${this.id()}.${parte}`; }

  // ---------- Entrevista ----------

  carregarPergunta() {
    const d = this.d();
    if (!d || !this.podeEditarLevantamento()) return;
    this.carregandoPergunta.set(true);
    this.erroCargaPergunta.set('');
    this.atualizarStatusIa();
    this.api.proximaPergunta(d.id).pipe(finalize(() => this.carregandoPergunta.set(false))).subscribe({
      next: (r) => this.aplicarPergunta(r),
      error: (e) => this.erroCargaPergunta.set(lerErro(e).mensagem),
    });
  }

  /** Cota e provedor (rota real). Falha aqui não atrapalha a entrevista: só some a linha da cota. */
  private atualizarStatusIa() {
    this.api.iaStatus().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({ next: (s) => this.statusIa.set(s), error: () => this.statusIa.set(null) });
  }

  private aplicarPergunta(r: ProximaPergunta) {
    this.motivoRoteiro.set(r.roteiro ?? '');
    this.foraDoEscopo.set(!!r.foraDoEscopo);
    if (r.precisaRodada) { this.pedirRodada(); return; }
    this.pedidosSeguidos = 0;
    this.pergunta.set(r.pergunta ?? null);
    this.progresso.set(r.progresso);
    this.entrevistaFim.set(r.concluida);
    this.escolhidas.set([]);
    this.outro = '';
    this.usarOutro.set(false);
    this.naoSei.set(false);
    this.erroPergunta.set('');
    // Autosave: a escolha feita antes de sair (sem clicar em Continuar) volta marcada.
    const salvo = this.rascunhos.ler<EscolhaSalva>(this.rascunho('entrevista'));
    if (salvo && r.pergunta && salvo.valor.perguntaId === r.pergunta.id) {
      const validos = salvo.valor.valores.filter((v) => r.pergunta!.opcoes.some((o) => o.valor === v));
      this.escolhidas.set(validos);
      this.outro = salvo.valor.outro;
      this.usarOutro.set(salvo.valor.usarOutro);
      this.naoSei.set(!!salvo.valor.naoSei && !validos.length && !salvo.valor.usarOutro);
    }
  }

  /** Depois de `foraDoEscopo`: manda a descrição da necessidade de software e segue com a entrevista. */
  enviarNecessidade() {
    const d = this.d();
    const texto = this.novaNecessidade.trim();
    if (!d || this.enviandoNecessidade()) return;
    // Mesmas regras do servidor: 20 a 4.000 caracteres.
    if (texto.length < 20) { this.erroNecessidade.set('Descreva em pelo menos 20 caracteres o que o sistema deve fazer.'); return; }
    if (texto.length > 4000) { this.erroNecessidade.set('Use no máximo 4.000 caracteres.'); return; }
    this.erroNecessidade.set('');
    this.enviandoNecessidade.set(true);
    this.api.descreverNecessidade(d.id, texto).pipe(finalize(() => this.enviandoNecessidade.set(false))).subscribe({
      next: (r) => {
        this.novaNecessidade = '';
        this.api.demanda(d.id).subscribe((nd) => this.d.set(nd));
        this.pedidosSeguidos = 0;
        this.aplicarPergunta(r);
      },
      error: (e) => { const er = lerErro(e); this.erroNecessidade.set(er.campos?.['texto']?.[0] ?? er.mensagem); },
    });
  }

  /**
   * Pede a próxima rodada de perguntas. Se a IA vai gerar, acompanha o job (mesmo polling de requisitos e suporte)
   * e depois busca a pergunta. Qualquer falha cai no roteiro padrão (decidido no mock/servidor); se o próprio
   * acompanhamento cair (rede), pede a rodada de novo com `semIa` para seguir pelo roteiro.
   */
  private pedirRodada(semIa = false) {
    const d = this.d();
    if (!d) return;
    if (!semIa && ++this.pedidosSeguidos > MAX_PEDIDOS_SEGUIDOS) semIa = true;
    this.rodada$?.unsubscribe();
    this.pergunta.set(null);
    this.preparando.set({ etapa: 'Começando', percentual: 0 });
    this.rodada$ = this.api.pedirRodada(d.id, semIa ? { semIa: true } : {}).pipe(
      switchMap((r) => {
        if (!r.job) return of(r.proxima ?? null);
        return this.api.acompanharJob(r.job.id).pipe(switchMap((j: Job) => {
          this.preparando.set({ etapa: j.etapa || 'Preparando', percentual: j.percentual });
          // Terminou (CONCLUIDO ou FALHOU): o mock já guardou a rodada ou passou para o roteiro.
          return j.estado === 'CONCLUIDO' || j.estado === 'FALHOU' ? this.api.proximaPergunta(d.id) : of(undefined);
        }));
      }),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe({
      next: (r) => {
        if (r === undefined) return;
        this.preparando.set(null);
        // A rodada trouxe resumo e o que foi entendido do texto: a tela lê isso da demanda.
        this.api.demanda(d.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe((nd) => this.d.set(nd));
        if (r) { this.atualizarStatusIa(); this.aplicarPergunta(r); } else this.carregarPergunta();
      },
      error: (e) => {
        this.preparando.set(null);
        // Polling perdido (rede) com a IA: segue pelo roteiro. Erro no próprio pedido do roteiro: mostra.
        if (!semIa) this.pedirRodada(true);
        else this.erroCargaPergunta.set(lerErro(e).mensagem);
      },
    });
  }

  /** Guarda a escolha em andamento da pergunta atual (autosave). */
  guardarEscolha() {
    const p = this.pergunta();
    if (!p) return;
    const valor: EscolhaSalva = { perguntaId: p.id, valores: this.escolhidas(), outro: this.outro, usarOutro: this.usarOutro(), naoSei: this.naoSei() };
    this.rascunhos.salvar(this.rascunho('entrevista'), valor);
  }

  alternar(valor: string) {
    const p = this.pergunta();
    if (!p) return;
    this.naoSei.set(false);
    if (p.multipla) this.escolhidas.update((l) => (l.includes(valor) ? l.filter((v) => v !== valor) : [...l, valor]));
    else { this.escolhidas.set([valor]); this.usarOutro.set(false); }
    this.guardarEscolha();
  }

  marcarOutro() {
    const p = this.pergunta();
    this.naoSei.set(false);
    if (p && !p.multipla) this.escolhidas.set([]);
    this.usarOutro.set(!this.usarOutro() || !p?.multipla);
    this.guardarEscolha();
  }

  /** "Não sei" é exclusivo: desmarca as opções e o "Outro". */
  marcarNaoSei() {
    const marcar = !this.naoSei();
    this.naoSei.set(marcar);
    if (marcar) { this.escolhidas.set([]); this.usarOutro.set(false); }
    this.guardarEscolha();
  }

  responder() {
    const d = this.d();
    const p = this.pergunta();
    if (!d || !p) return;
    const outro = this.usarOutro() ? this.outro.trim() : '';
    const naoSei = this.naoSei();
    // Mesmas regras do servidor (contrato): pelo menos uma escolha; "Não sei" sozinho; opções da pergunta; tamanhos.
    if (!this.escolhidas().length && !outro && !naoSei) { this.erroPergunta.set('Escolha uma opção, escreva em "Outro" ou marque "Não sei".'); return; }
    if (this.usarOutro() && !outro && !this.escolhidas().length) { this.erroPergunta.set('Escreva sua resposta em "Outro".'); return; }
    if (outro.length > 200) { this.erroPergunta.set('Use no máximo 200 caracteres em "Outro".'); return; }
    const valores = this.escolhidas().filter((v) => p.opcoes.some((o) => o.valor === v));
    if (!p.multipla && valores.length > 1) { this.erroPergunta.set('Esta pergunta aceita só uma opção.'); return; }
    this.respondendo.set(true);
    this.api.responder(d.id, { perguntaId: p.id, valores: naoSei ? [] : valores, outro: naoSei ? undefined : outro || undefined, naoSei: naoSei || undefined })
      .pipe(finalize(() => this.respondendo.set(false)))
      .subscribe({
        next: (r) => {
          this.rascunhos.descartar(this.rascunho('entrevista'));
          this.api.demanda(d.id).subscribe((nd) => this.d.set(nd));
          this.aplicarPergunta(r);
        },
        error: (e) => {
          const er = lerErro(e);
          // Erros do servidor por campo (formato DRF): valores, outro, perguntaId.
          this.erroPergunta.set(er.campos?.['valores']?.[0] ?? er.campos?.['outro']?.[0] ?? er.campos?.['perguntaId']?.[0] ?? er.mensagem);
        },
      });
  }

  refazer(perguntaId: string) {
    const d = this.d();
    const r = d?.respostas.find((x) => x.perguntaId === perguntaId);
    if (!d || !r) return;
    this.rodada$?.unsubscribe();
    this.preparando.set(null);
    this.api.pergunta(d.id, perguntaId).subscribe({
      next: (p) => {
        this.pergunta.set(p);
        this.entrevistaFim.set(false);
        this.foraDoEscopo.set(false);
        this.motivoRoteiro.set('');
        this.escolhidas.set(r.valores);
        this.outro = r.outro ?? '';
        this.usarOutro.set(!!r.outro);
        this.naoSei.set(!!r.naoSei);
        this.erroPergunta.set('');
        this.progresso.set({ respondidas: d.respostas.indexOf(r), estimadas: this.progresso().estimadas });
      },
      error: (e) => this.toast.erro(lerErro(e).mensagem),
    });
  }

  /** O entendimento está errado: tira do cenário, faz a pergunta do tema e descarta as respostas que dependiam dele. */
  corrigirEsclarecido(tema: string) {
    const d = this.d();
    if (!d || this.corrigindo()) return;
    this.rodada$?.unsubscribe();
    this.preparando.set(null);
    this.corrigindo.set(true);
    const antes = d.respostas.length;
    this.api.reabrirTema(d.id, tema).pipe(
      switchMap((r) => this.api.demanda(d.id).pipe(map((nd) => ({ r, nd })))),
      finalize(() => this.corrigindo.set(false)),
    ).subscribe({
      next: ({ r, nd }) => {
        this.d.set(nd);
        const descartadas = antes - nd.respostas.length;
        if (descartadas > 0) this.toast.ok(`${contar(descartadas, 'resposta dependia', 'respostas dependiam')} desse ponto e ${descartadas === 1 ? 'foi descartada' : 'foram descartadas'}.`);
        this.aplicarPergunta(r);
      },
      error: (e) => this.toast.erro(lerErro(e).mensagem),
    });
  }

  /** "Está correto": o solicitante confirma o que foi entendido do texto (exigido sem nenhuma resposta). */
  confirmarEntendido() {
    const d = this.d();
    if (!d || this.confirmando()) return;
    this.confirmando.set(true);
    this.api.confirmarEntendido(d.id).pipe(finalize(() => this.confirmando.set(false))).subscribe({
      next: (nd) => { this.d.set(nd); this.toast.ok('Pontos confirmados. Agora você pode ver a recomendação.'); },
      error: (e) => this.toast.erro(lerErro(e).mensagem),
    });
  }

  gerarCenario() {
    const d = this.d();
    if (!d) return;
    this.rodarJob(this.api.gerarCenario(d.id), 'Recomendação pronta. Veja o cenário e o protótipo.');
  }

  escolherCenario(tipo: TipoCenario) {
    const d = this.d();
    if (!d) return;
    this.api.escolherCenario(d.id, tipo).subscribe({
      next: (nd) => { this.d.set(nd); this.telaAtual.set(0); this.toast.ok(`Cenário "${CENARIO[tipo].nome}" escolhido. O protótipo foi refeito.`); },
      error: (e) => this.toast.erro(lerErro(e).mensagem),
    });
  }

  encerrar(opcao: 'STAND_BY' | 'SOLICITAR') {
    const d = this.d();
    if (!d) return;
    this.salvando.set(true);
    this.api.encerrar(d.id, opcao).pipe(finalize(() => this.salvando.set(false))).subscribe({
      next: (nd) => {
        this.d.set(nd);
        this.toast.ok(opcao === 'SOLICITAR' ? 'Solicitação enviada. A equipe responsável vai avaliar.' : 'Demanda guardada em stand-by.');
        this.irAba(opcao === 'SOLICITAR' ? 'solicitacao' : 'resumo');
      },
      error: (e) => this.toast.erro(lerErro(e).mensagem),
    });
  }

  retomar() {
    const d = this.d();
    if (!d) return;
    this.api.retomar(d.id).subscribe({
      next: (nd) => { this.d.set(nd); this.toast.ok('Demanda retomada.'); this.irAba('levantamento'); },
      error: (e) => this.toast.erro(lerErro(e).mensagem),
    });
  }

  // ---------- Equipe ----------

  abrirRejeicaoArtefato(a: 'cenario' | 'prototipo') {
    this.motivoArtefato = '';
    this.erroArtefato.set('');
    this.rejeitandoArtefato.set(a);
  }

  /** Aprovar ou rejeitar (motivo obrigatório, §6) o tipo de solução ou o protótipo. */
  decidirArtefato(a: 'cenario' | 'prototipo', decisao: 'APROVAR' | 'REJEITAR') {
    const d = this.d();
    if (!d || this.decidindoArtefato()) return;
    const motivo = this.motivoArtefato.trim();
    if (decisao === 'REJEITAR' && motivo.length < 5) { this.erroArtefato.set('Informe o motivo da rejeição (pelo menos 5 caracteres).'); return; }
    if (decisao === 'REJEITAR' && motivo.length > 500) { this.erroArtefato.set('Use no máximo 500 caracteres.'); return; }
    this.decidindoArtefato.set(true);
    const nome = a === 'cenario' ? 'Tipo de solução' : 'Protótipo';
    this.api.decidirArtefato(d.id, a, decisao === 'REJEITAR' ? { decisao, motivo } : { decisao }).pipe(finalize(() => this.decidindoArtefato.set(false))).subscribe({
      next: (nd) => {
        this.d.set(nd);
        this.rejeitandoArtefato.set(null);
        this.toast.ok(decisao === 'APROVAR' ? `${nome} validado.` : `${nome} rejeitado. O motivo ficou registrado.`);
      },
      error: (e) => { const er = lerErro(e); this.erroArtefato.set(er.campos?.['motivo']?.[0] ?? er.mensagem); },
    });
  }

  proporCenario(tipo: TipoCenario) {
    const d = this.d();
    if (!d) return;
    this.api.proporCenario(d.id, tipo).subscribe({
      next: (nd) => { this.d.set(nd); this.telaAtual.set(0); this.toast.ok(`"${CENARIO[tipo].nome}" proposto para nova validação.`); },
      error: (e) => this.toast.erro(lerErro(e).mensagem),
    });
  }

  refazerPrototipo() {
    const d = this.d();
    if (!d) return;
    this.api.refazerPrototipo(d.id).subscribe({
      next: (nd) => { this.d.set(nd); this.telaAtual.set(0); this.toast.ok('Nova versão do protótipo pronta para validar.'); },
      error: (e) => this.toast.erro(lerErro(e).mensagem),
    });
  }

  private salvar(req: Observable<Demanda>, msg: string, rascunho?: string) {
    this.salvando.set(true);
    this.erros.set({});
    req.pipe(finalize(() => this.salvando.set(false))).subscribe({
      next: (nd) => {
        if (rascunho) this.rascunhos.descartar(this.rascunho(rascunho));
        this.d.set(nd);
        this.toast.ok(msg);
      },
      error: (e) => { const er = lerErro(e); this.erros.set(er.campos ?? {}); this.toast.erro(er.mensagem); },
    });
  }

  decidirViabilidade() {
    const d = this.d();
    if (!d) return;
    const erros: Record<string, string[]> = {};
    if (this.viab.possivel === null) erros['possivel'] = ['Marque se é possível.'];
    if (this.viab.justificativa.trim().length < 10) erros['justificativa'] = ['Explique a decisão em pelo menos 10 caracteres.'];
    if (Object.keys(erros).length) { this.erros.set(erros); return; }
    this.salvar(this.api.viabilidade(d.id, { possivel: this.viab.possivel!, justificativa: this.viab.justificativa.trim() }),
      this.viab.possivel ? 'Demanda marcada como possível. Agora agende a reunião.' : 'Demanda marcada como inviável.', 'viabilidade');
  }

  agendar() {
    const d = this.d();
    if (!d) return;
    const erros: Record<string, string[]> = {};
    if (!this.reuniao.data) erros['data'] = ['Informe data e horário.'];
    else if (new Date(this.reuniao.data) < new Date()) erros['data'] = ['Escolha uma data futura.'];
    if (this.reuniao.pauta.trim().length < 5) erros['pauta'] = ['Descreva a pauta.'];
    if (Object.keys(erros).length) { this.erros.set(erros); return; }
    this.salvar(this.api.agendarReuniao(d.id, { data: this.reuniao.data, pauta: this.reuniao.pauta.trim(), local: this.reuniao.local.trim() }),
      'Reunião agendada. Ela já aparece no calendário.', 'reuniao');
  }

  planejar() {
    const d = this.d();
    if (!d) return;
    const erros: Record<string, string[]> = {};
    if (!this.plano.metodologia) erros['metodologia'] = ['Escolha a metodologia.'];
    if (!this.plano.inicio) erros['inicio'] = ['Informe o início.'];
    if (!this.plano.previsao) erros['previsao'] = ['Informe a previsão.'];
    else if (this.plano.inicio && this.plano.previsao <= this.plano.inicio) erros['previsao'] = ['A entrega deve ser depois do início.'];
    if (Object.keys(erros).length) { this.erros.set(erros); return; }
    this.salvar(this.api.planejar(d.id, { metodologia: this.plano.metodologia, inicio: `${this.plano.inicio}T09:00`, previsao: `${this.plano.previsao}T18:00` }),
      'Planejamento definido. Início e entrega já estão no calendário.', 'planejamento');
  }

  iniciar() {
    const d = this.d();
    if (d) this.salvar(this.api.iniciarDesenvolvimento(d.id), 'Desenvolvimento iniciado.');
  }

  gerarRequisitos() {
    const d = this.d();
    if (!d) return;
    this.rodarJob(this.api.gerarRequisitos(d.id), (nd) => {
      const novos = nd.requisitos.filter((r) => r.estado === 'PROPOSTO').length;
      return novos ? `${contar(novos, 'requisito sugerido', 'requisitos sugeridos')}. Revise cada um antes de aprovar.` : 'A IA não sugeriu requisitos novos.';
    });
  }

  aprovar(r: Requisito, editado = false) {
    const d = this.d();
    if (!d) return;
    const body = editado
      ? { decisao: 'APROVAR' as const, titulo: this.edicao.titulo.trim(), descricao: this.edicao.descricao.trim() }
      : { decisao: 'APROVAR' as const };
    if (editado && (body.titulo!.length < 3 || body.descricao!.length < 5)) { this.toast.erro('Preencha título e descrição.'); return; }
    this.api.decidirRequisito(d.id, r.id, body).subscribe({
      next: (nd) => { this.d.set(nd); this.editando.set(null); this.toast.ok(`${r.codigo} aprovado${editado ? ' com edição' : ''}.`); },
      error: (e) => this.toast.erro(lerErro(e).mensagem),
    });
  }

  abrirEdicao(r: Requisito) {
    this.rejeitando.set(null);
    this.edicao = { titulo: r.titulo, descricao: r.descricao };
    this.editando.set(r.id);
  }

  abrirRejeicao(r: Requisito) {
    this.editando.set(null);
    this.motivo = '';
    this.rejeitando.set(r.id);
  }

  rejeitar(r: Requisito) {
    const d = this.d();
    if (!d) return;
    if (this.motivo.trim().length < 5) { this.toast.erro('Informe o motivo da rejeição.'); return; }
    this.api.decidirRequisito(d.id, r.id, { decisao: 'REJEITAR', motivo: this.motivo.trim() }).subscribe({
      next: (nd) => { this.d.set(nd); this.rejeitando.set(null); this.toast.ok(`${r.codigo} rejeitado. O motivo ficou registrado.`); },
      error: (e) => this.toast.erro(lerErro(e).mensagem),
    });
  }

  /** O título da aba vira o nome sugerido do PDF. */
  imprimir() {
    const titulo = document.title;
    document.title = `${this.d()?.codigo} - ${this.documentoPronto() ? 'Documento de requisitos' : 'Resumo da demanda'}`;
    window.print();
    document.title = titulo;
  }

  private rodarJob(inicio: Observable<Job>, msg: string | ((d: Demanda) => string)) {
    const d = this.d();
    if (!d) return;
    inicio.pipe(switchMap((j) => { this.job.set(j); return this.api.acompanharJob(j.id); })).subscribe({
      next: (j) => {
        this.job.set(j);
        if (j.estado === 'CONCLUIDO') {
          this.api.demanda(d.id).subscribe((nd) => { this.d.set(nd); this.job.set(null); this.entrevistaFim.set(false); this.toast.ok(typeof msg === 'string' ? msg : msg(nd)); });
        }
        if (j.estado === 'FALHOU') { this.job.set(null); this.toast.erro(j.erro ?? 'A geração falhou. Tente de novo.'); }
      },
      error: (e) => { this.job.set(null); this.toast.erro(lerErro(e).mensagem); },
    });
  }
}

/** Agrupa pessoas pelas equipes ativas de cada uma (de /devs). Quem não está em nenhuma vai para "Sem equipe". */
function agruparPorEquipe(pessoas: Resumo[], devs: Dev[] | null): { nome: string; devs: Resumo[] }[] {
  if (!pessoas.length) return [];
  if (!devs) return [{ nome: '', devs: [...pessoas].sort(porNome) }];
  const grupos = new Map<string, Resumo[]>();
  const por = (g: string, p: Resumo) => grupos.set(g, [...(grupos.get(g) ?? []), p]);
  for (const p of pessoas) {
    const equipes = devs.find((x) => x.id === p.id)?.equipes ?? [];
    if (!devs.some((x) => x.id === p.id)) por('Fora das equipes ativas', p);
    else if (!equipes.length) por('Sem equipe', p);
    else equipes.forEach((e) => por(e.nome, p));
  }
  const fim = ['Sem equipe', 'Fora das equipes ativas'];
  return [...grupos].map(([nome, l]) => ({ nome, devs: l.sort(porNome) }))
    .sort((a, b) => Number(fim.includes(a.nome)) - Number(fim.includes(b.nome)) || a.nome.localeCompare(b.nome, 'pt-BR'));
}

const porNome = (a: Resumo, b: Resumo) => a.nome.localeCompare(b.nome, 'pt-BR');
