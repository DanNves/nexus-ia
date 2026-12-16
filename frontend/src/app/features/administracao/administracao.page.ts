import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';

const ABAS = [
  { link: 'usuarios', rotulo: 'Usuários', tour: 'admin-usuarios' },
  { link: 'equipes', rotulo: 'Equipes', tour: 'admin-equipes' },
  { link: 'metodologias', rotulo: 'Metodologias', tour: 'admin-metodologias' },
] as const;

// Administração (só administrador, na visão da equipe; adminGuard nas rotas). Cada aba é uma rota filha:
// /administracao/usuarios | equipes | metodologias. Dados reais do Django.
@Component({
  selector: 'nx-administracao',
  imports: [RouterLink, RouterLinkActive, RouterOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="pagina">
      <header class="pagina-topo">
        <div>
          <h1>Administração</h1>
          <p class="mudo">Quem acessa o NEXUS, como a equipe se organiza e quais metodologias ela usa para planejar as demandas.</p>
        </div>
      </header>
      <nav class="abas" aria-label="Administração">
        @for (a of ABAS; track a.link) {
          <a class="aba" [routerLink]="a.link" routerLinkActive="ativa" ariaCurrentWhenActive="page" [attr.data-tour]="a.tour">{{ a.rotulo }}</a>
        }
      </nav>
      <router-outlet />
    </div>
  `,
})
export class AdministracaoPage {
  readonly ABAS = ABAS;
}
