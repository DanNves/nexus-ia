import { ChangeDetectionStrategy, Component, computed, input, model, signal } from '@angular/core';
import { NxIconComponent } from '../icon.component';

/** Uma opção da multisseleção. `grupo` agrupa (ex.: equipe); a mesma pessoa pode aparecer em mais de um grupo. */
export interface OpcaoMulti { id: string; nome: string; detalhe?: string; grupo?: string }

/** Mostra a busca quando há mais opções do que isto. */
const BUSCA_A_PARTIR = 6;

let sequencia = 0;

// Multisseleção oficial do NEXUS (catálogo em claude/front/padroes.md): fieldset + legenda + caixas de marcar nativas,
// com busca e contagem. Teclado e leitor de tela funcionam sem nada extra (Tab, Espaço). Não criar outra.
// Quem usa garante que os já selecionados estejam em `opcoes` (mesmo os que deixaram de estar disponíveis), senão
// não haveria como desmarcá-los.
@Component({
  selector: 'nx-multisselecao',
  imports: [NxIconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fieldset class="campo multi" [attr.aria-describedby]="ajuda() ? idAjuda : null">
      <legend>{{ rotulo() }}</legend>
      <div class="multi-topo">
        @if (opcoes().length > BUSCA_A_PARTIR) {
          <label class="campo-icone campo-busca">
            <nx-icon name="search" [size]="16" />
            <input type="search" [value]="busca()" (input)="buscar($event)" [attr.aria-label]="'Buscar em ' + rotulo()" placeholder="Buscar pelo nome" />
          </label>
        }
        <span class="mudo campo-ajuda" aria-live="polite">{{ resumo() }}</span>
      </div>
      <div class="multi-lista" [class.invalido]="invalido()">
        @for (g of grupos(); track g.nome) {
          <div class="multi-grupo" role="group" [attr.aria-label]="g.nome || null">
            @if (g.nome) { <p class="multi-grupo-titulo" aria-hidden="true">{{ g.nome }}</p> }
            @for (o of g.itens; track o.id) {
              <label class="multi-item">
                <input type="checkbox" [checked]="marcado(o.id)" (change)="marcar(o.id, $event)" />
                <span>{{ o.nome }}</span>
                @if (o.detalhe) { <span class="mudo">{{ o.detalhe }}</span> }
              </label>
            }
          </div>
        } @empty {
          <p class="multi-vazio">{{ busca() ? 'Ninguém com esse nome.' : vazio() }}</p>
        }
      </div>
      @if (ajuda()) { <p class="mudo campo-ajuda" [id]="idAjuda">{{ ajuda() }}</p> }
    </fieldset>
  `,
})
export class MultisselecaoComponent {
  rotulo = input.required<string>();
  opcoes = input.required<OpcaoMulti[]>();
  selecionados = model<string[]>([]);
  invalido = input(false);
  vazio = input('Ninguém disponível.');
  ajuda = input('');

  readonly BUSCA_A_PARTIR = BUSCA_A_PARTIR;
  readonly idAjuda = `multi-ajuda-${++sequencia}`;
  readonly busca = signal('');

  readonly grupos = computed(() => {
    const t = this.busca().trim().toLowerCase();
    const mapa = new Map<string, OpcaoMulti[]>();
    for (const o of this.opcoes()) {
      if (t && !o.nome.toLowerCase().includes(t)) continue;
      const g = o.grupo ?? '';
      mapa.set(g, [...(mapa.get(g) ?? []), o]);
    }
    return [...mapa].map(([nome, itens]) => ({ nome, itens }));
  });

  readonly resumo = computed(() => {
    const n = new Set(this.selecionados()).size;
    return n === 0 ? 'Ninguém selecionado' : n === 1 ? '1 selecionado' : `${n} selecionados`;
  });

  marcado(id: string) { return this.selecionados().includes(id); }

  buscar(e: Event) { this.busca.set((e.target as HTMLInputElement).value); }

  marcar(id: string, e: Event) { this.alternar(id, (e.target as HTMLInputElement).checked); }

  alternar(id: string, marcar: boolean) {
    const atual = this.selecionados().filter((x) => x !== id);
    this.selecionados.set(marcar ? [...atual, id] : atual);
  }
}
