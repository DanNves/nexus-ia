import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { finalize } from 'rxjs';
import { NexusApi, lerErro } from '../../core/api/nexus-api.service';
import { Metodologia } from '../../core/api/models';
import { UI } from '../../shared/ui/ui.components';
import { ToastService } from '../../shared/ui/toast.service';

type Filtro = 'ativas' | 'desativadas' | 'todas';

const FILTROS: { id: Filtro; rotulo: string }[] = [
  { id: 'ativas', rotulo: 'Ativas' },
  { id: 'desativadas', rotulo: 'Desativadas' },
  { id: 'todas', rotulo: 'Todas' },
];

// Metodologias: aba da Administração. Rotas reais no Django (/api/v1/metodologias; `?todas=1` traz as desativadas,
// só administrador). As ativas aparecem no planejamento da demanda. Nunca são apagadas: desativadas, saem da escolha
// e continuam no planejamento das demandas antigas. Nome repetido (sem diferenciar maiúsculas) volta como erro do campo.
@Component({
  selector: 'nx-metodologias',
  imports: [FormsModule, ...UI],
  templateUrl: './metodologias.page.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'aba-conteudo' },
})
export class MetodologiasPage {
  private api = inject(NexusApi);
  private toast = inject(ToastService);

  readonly FILTROS = FILTROS;
  readonly metodologias = signal<Metodologia[] | null>(null);
  readonly erroCarga = signal('');
  readonly filtro = signal<Filtro>('todas');

  readonly filtradas = computed(() => (this.metodologias() ?? []).filter((m) => this.passaFiltro(m, this.filtro())));

  readonly aberto = signal(false);
  readonly editando = signal<Metodologia | null>(null);
  form = { nome: '', descricao: '' };
  readonly erros = signal<Record<string, string[]>>({});
  readonly salvando = signal(false);

  constructor() {
    this.carregar();
  }

  carregar() {
    this.erroCarga.set('');
    this.metodologias.set(null);
    this.api.metodologias(true).subscribe({
      next: (l) => this.metodologias.set(l),
      error: (e) => this.erroCarga.set(lerErro(e).mensagem),
    });
  }

  contagem(f: Filtro) { return (this.metodologias() ?? []).filter((m) => this.passaFiltro(m, f)).length; }

  private passaFiltro(m: Metodologia, f: Filtro) {
    return f === 'todas' || (f === 'ativas' ? m.ativa : !m.ativa);
  }

  abrirNova() {
    this.editando.set(null);
    this.form = { nome: '', descricao: '' };
    this.erros.set({});
    this.aberto.set(true);
  }

  abrirEdicao(m: Metodologia) {
    this.editando.set(m);
    this.form = { nome: m.nome, descricao: m.descricao };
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
    if (nome.length < 2) { this.erros.set({ nome: ['Informe o nome da metodologia.'] }); return; }
    const corpo = { nome, descricao: this.form.descricao.trim() };
    const m = this.editando();
    this.salvando.set(true);
    (m ? this.api.alterarMetodologia(m.id, corpo) : this.api.criarMetodologia(corpo)).pipe(finalize(() => this.salvando.set(false))).subscribe({
      next: (salva) => {
        this.substituir(salva);
        this.fechar();
        this.toast.ok(m ? `Metodologia ${salva.nome} atualizada.` : `Metodologia ${salva.nome} cadastrada. Ela já aparece no planejamento das demandas.`);
      },
      error: (e) => { const x = lerErro(e); this.erros.set(x.campos ?? {}); this.toast.erro(x.mensagem); },
    });
  }

  alternarAtiva(m: Metodologia) {
    this.salvando.set(true);
    this.api.alterarMetodologia(m.id, { ativa: !m.ativa }).pipe(finalize(() => this.salvando.set(false))).subscribe({
      next: (salva) => {
        this.substituir(salva);
        if (this.editando()?.id === salva.id) this.fechar();
        this.toast.ok(salva.ativa ? `Metodologia ${salva.nome} reativada.` : `Metodologia ${salva.nome} desativada. Ela sai do planejamento, mas continua nas demandas que já a usam.`);
      },
      error: (e) => this.toast.erro(lerErro(e).mensagem),
    });
  }

  private substituir(salva: Metodologia) {
    this.metodologias.update((l) => {
      const lista = l ?? [];
      const nova = lista.some((x) => x.id === salva.id) ? lista.map((x) => (x.id === salva.id ? salva : x)) : [...lista, salva];
      // Mesma ordem do Django: ativas primeiro, depois por nome.
      return [...nova].sort((a, b) => Number(b.ativa) - Number(a.ativa) || a.nome.localeCompare(b.nome, 'pt-BR'));
    });
  }
}
