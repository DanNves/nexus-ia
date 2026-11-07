import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { finalize, forkJoin } from 'rxjs';
import { NexusApi, lerErro } from '../../core/api/nexus-api.service';
import { Equipe, Resumo, UsuarioGestao } from '../../core/api/models';
import { UI } from '../../shared/ui/ui.components';
import { OpcaoMulti } from '../../shared/ui/multisselecao.component';
import { ToastService } from '../../shared/ui/toast.service';
import { relativo } from '../../shared/labels';

type Filtro = 'ativas' | 'desativadas' | 'todas';

const FILTROS: { id: Filtro; rotulo: string }[] = [
  { id: 'ativas', rotulo: 'Ativas' },
  { id: 'desativadas', rotulo: 'Desativadas' },
  { id: 'todas', rotulo: 'Todas' },
];

const VAZIA = { nome: '', descricao: '', lideres: [] as string[], devs: [] as string[] };

// Equipes: aba da Administração. Rotas reais no Django (/api/v1/equipes). Equipe nunca é apagada: é desativada
// (demandas antigas guardam o nome). Líderes vêm dos usuários ativos com função Líder; devs, dos com função Dev.
// O Django confere tudo de novo e devolve os erros juntos em `campos` (nome, lideres, devs).
@Component({
  selector: 'nx-equipes',
  imports: [FormsModule, ...UI],
  templateUrl: './equipes.page.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'aba-conteudo' },
})
export class EquipesPage {
  private api = inject(NexusApi);
  private toast = inject(ToastService);

  readonly FILTROS = FILTROS;
  readonly relativo = relativo;

  readonly equipes = signal<Equipe[] | null>(null);
  readonly usuarios = signal<UsuarioGestao[]>([]);
  readonly erroCarga = signal('');
  readonly filtro = signal<Filtro>('ativas');
  readonly busca = signal('');

  readonly filtradas = computed(() => {
    const t = this.busca().trim().toLowerCase();
    return (this.equipes() ?? [])
      .filter((e) => this.passaFiltro(e, this.filtro()))
      .filter((e) => !t || `${e.nome} ${e.descricao} ${this.nomes(e.lideres)} ${this.nomes(e.devs)}`.toLowerCase().includes(t));
  });

  // Formulário (criar e editar)
  readonly aberto = signal(false);
  readonly editando = signal<Equipe | null>(null);
  form = { ...VAZIA };
  readonly lideresSel = signal<string[]>([]);
  readonly devsSel = signal<string[]>([]);
  readonly erros = signal<Record<string, string[]>>({});
  readonly salvando = signal(false);

  /** Líderes possíveis: ativos com função Líder, mais quem já está na equipe (para poder tirar). */
  readonly opcoesLideres = computed(() => this.opcoes('LIDER', this.editando()?.lideres ?? []));
  readonly opcoesDevs = computed(() => this.opcoes('DEV', this.editando()?.devs ?? []));

  constructor() {
    this.carregar();
  }

  carregar() {
    this.erroCarga.set('');
    this.equipes.set(null);
    forkJoin({ e: this.api.equipes(), u: this.api.usuarios() }).subscribe({
      next: ({ e, u }) => { this.equipes.set(e); this.usuarios.set(u); },
      error: (er) => this.erroCarga.set(lerErro(er).mensagem),
    });
  }

  contagem(f: Filtro) { return (this.equipes() ?? []).filter((e) => this.passaFiltro(e, f)).length; }

  private passaFiltro(e: Equipe, f: Filtro) {
    return f === 'todas' || (f === 'ativas' ? e.ativa : !e.ativa);
  }

  nomes(l: Resumo[]) { return l.map((p) => p.nome).join(', '); }

  private opcoes(funcao: 'LIDER' | 'DEV', atuais: Resumo[]): OpcaoMulti[] {
    const validos = this.usuarios().filter((u) => u.ativo && u.perfil === 'EQUIPE' && u.funcao === funcao);
    const lista: OpcaoMulti[] = validos.map((u) => ({ id: u.id, nome: u.nome, detalhe: u.usuario }));
    // Quem já está na equipe e deixou de ser válido aparece marcado, com o motivo, para o administrador tirar.
    for (const p of atuais) {
      if (lista.some((o) => o.id === p.id)) continue;
      const u = this.usuarios().find((x) => x.id === p.id);
      const motivo = !u ? 'não encontrado' : !u.ativo ? 'conta inativa' : funcao === 'LIDER' ? 'não é mais líder' : 'não é mais dev';
      lista.push({ id: p.id, nome: p.nome, detalhe: motivo });
    }
    return lista.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  }

  abrirNova() {
    this.editando.set(null);
    this.form = { ...VAZIA };
    this.lideresSel.set([]);
    this.devsSel.set([]);
    this.erros.set({});
    this.aberto.set(true);
  }

  abrirEdicao(e: Equipe) {
    this.editando.set(e);
    this.form = { nome: e.nome, descricao: e.descricao, lideres: [], devs: [] };
    this.lideresSel.set(e.lideres.map((p) => p.id));
    this.devsSel.set(e.devs.map((p) => p.id));
    this.erros.set({});
    this.aberto.set(true);
  }

  fechar() { this.aberto.set(false); this.editando.set(null); }

  /** O erro do campo some quando a pessoa volta a editá-lo. */
  limparErro(campo: string) {
    if (!this.erros()[campo]) return;
    const { [campo]: _, ...resto } = this.erros();
    this.erros.set(resto);
  }

  salvar() {
    const nome = this.form.nome.trim();
    const erros: Record<string, string[]> = {};
    if (nome.length < 2) erros['nome'] = ['Informe o nome da equipe.'];
    if (!this.lideresSel().length) erros['lideres'] = ['Escolha pelo menos 1 líder.'];
    this.erros.set(erros);
    if (Object.keys(erros).length) return;
    const corpo = { nome, descricao: this.form.descricao.trim(), lideres: this.lideresSel(), devs: this.devsSel() };
    const e = this.editando();
    this.salvando.set(true);
    (e ? this.api.alterarEquipe(e.id, corpo) : this.api.criarEquipe(corpo)).pipe(finalize(() => this.salvando.set(false))).subscribe({
      next: (salva) => {
        this.substituir(salva);
        this.fechar();
        this.toast.ok(e ? `Equipe ${salva.nome} atualizada.` : `Equipe ${salva.nome} cadastrada.`);
      },
      error: (er) => { const x = lerErro(er); this.erros.set(x.campos ?? {}); this.toast.erro(x.mensagem); },
    });
  }

  /**
   * Desativar não apaga: a equipe some das escolhas, e quem está nela pode mudar de função. Reativar confere nome e
   * listas de novo; se alguém ficou inválido no meio-tempo, o Django aponta o campo e o formulário abre para corrigir.
   */
  alternarAtiva(e: Equipe) {
    this.salvando.set(true);
    this.api.alterarEquipe(e.id, { ativa: !e.ativa }).pipe(finalize(() => this.salvando.set(false))).subscribe({
      next: (salva) => {
        this.substituir(salva);
        if (this.editando()?.id === salva.id) this.fechar();
        this.toast.ok(salva.ativa ? `Equipe ${salva.nome} reativada.` : `Equipe ${salva.nome} desativada. Ela continua no histórico das demandas.`);
      },
      error: (er) => {
        const x = lerErro(er);
        this.toast.erro(x.mensagem);
        if (!e.ativa && x.campos) {
          // Reativar com alguém inválido: abre o formulário com os erros, para ajustar as listas e reativar.
          this.abrirEdicao(e);
          this.erros.set(x.campos);
        }
      },
    });
  }

  /** Reativar pelo formulário, já com as listas corrigidas (um PATCH só, como o Django pede). */
  reativarComAjustes() {
    const e = this.editando();
    if (!e) return;
    if (!this.lideresSel().length) { this.erros.set({ lideres: ['Escolha pelo menos 1 líder.'] }); return; }
    this.salvando.set(true);
    this.api.alterarEquipe(e.id, { nome: this.form.nome.trim(), descricao: this.form.descricao.trim(), lideres: this.lideresSel(), devs: this.devsSel(), ativa: true })
      .pipe(finalize(() => this.salvando.set(false)))
      .subscribe({
        next: (salva) => { this.substituir(salva); this.fechar(); this.toast.ok(`Equipe ${salva.nome} reativada.`); },
        error: (er) => { const x = lerErro(er); this.erros.set(x.campos ?? {}); this.toast.erro(x.mensagem); },
      });
  }

  private substituir(salva: Equipe) {
    this.equipes.update((l) => {
      const lista = l ?? [];
      const nova = lista.some((x) => x.id === salva.id) ? lista.map((x) => (x.id === salva.id ? salva : x)) : [salva, ...lista];
      // Mesma ordem do Django: ativas primeiro.
      return [...nova].sort((a, b) => Number(b.ativa) - Number(a.ativa));
    });
  }
}
