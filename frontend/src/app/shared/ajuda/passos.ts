// Conteúdo do tour de ajuda (<nx-ajuda>). Só texto e seletores: nada aqui acessa o DOM.
// Os seletores do topo vêm de app.component.html; os das páginas usam atributos data-tour.

export interface PassoTour {
  id: string;
  /** Elemento a destacar. Se não existir ou estiver invisível, tenta `alternativa`; senão, balão centralizado. */
  seletor: string;
  titulo: string;
  texto: string;
  /** Usado quando o elemento principal está escondido (ex.: navbar recolhida em telas estreitas). */
  alternativa?: { seletor: string; dica: string };
}

const MENU_MOBILE = {
  seletor: 'button[aria-label="Abrir menu"]',
  dica: 'Nesta largura de tela, as abas ficam no botão de menu.',
};

export interface OpcoesTour { equipe: boolean; podeAlternarVisao: boolean; admin: boolean; funcao: '' | 'LIDER' | 'DEV' }

function passosGlobais({ equipe, podeAlternarVisao, admin }: OpcoesTour): PassoTour[] {
  const passos: PassoTour[] = [
    {
      id: 'visao-geral',
      seletor: '.nav a[href="/visao-geral"]',
      titulo: 'Visão geral',
      texto: equipe
        ? 'O resumo do dia da equipe: solicitações novas, validações pendentes, reuniões marcadas e demandas em andamento.'
        : 'Seu ponto de partida. Mostra suas demandas, em que etapa cada uma está e o que está esperando uma ação sua.',
      alternativa: MENU_MOBILE,
    },
    {
      id: 'demandas',
      seletor: '.nav a[href="/demandas"]',
      titulo: 'Demandas',
      texto: equipe
        ? 'Todas as demandas dos solicitantes e as atividades da equipe. Abra uma demanda para avaliar se é possível fazer, validar o que a IA sugeriu e acompanhar os requisitos.'
        : 'Tudo o que você já pediu. Cada demanda guarda a sua necessidade, as respostas da entrevista, o protótipo, a solicitação e o documento de requisitos.',
      alternativa: MENU_MOBILE,
    },
    {
      id: 'calendario',
      seletor: '.nav a[href="/calendario"]',
      titulo: 'Calendário',
      texto: equipe
        ? 'Reuniões para validar as regras com o solicitante, prazos, sprints e entregas. Marque aqui os compromissos de cada demanda.'
        : 'As datas combinadas com a equipe, como a reunião para validar as regras do seu sistema, prazos e entregas.',
      alternativa: MENU_MOBILE,
    },
    {
      id: 'solucoes',
      seletor: '.nav a[href="/solucoes"]',
      titulo: 'Soluções',
      texto: equipe
        ? 'Os sistemas já entregues e suas versões. Cada versão lembra de qual demanda veio e quais chamados recebeu: é a ponte entre o desenvolvimento e o suporte.'
        : 'Os sistemas que a equipe já entregou para você e as versões de cada um. Daqui você abre um chamado se algo não funcionar.',
      alternativa: MENU_MOBILE,
    },
    {
      id: 'fila',
      seletor: '.nav a[href="/fila"]',
      titulo: 'Fila',
      texto: equipe
        ? 'Os chamados de suporte por ordem de impacto. Ao atender, o NEXUS reúne o histórico da solução e a IA sugere um caminho; uma pessoa sempre valida antes de concluir.'
        : 'Acompanhe a posição do seu chamado na fila de atendimento e quanto falta para ele ser atendido.',
      alternativa: MENU_MOBILE,
    },
    {
      id: 'notificacoes',
      seletor: 'button[aria-label="Notificações"]',
      titulo: 'Notificações',
      texto: equipe
        ? 'Avisos do que mudou: solicitação nova, conteúdo aguardando validação, chamado aberto. O ponto vermelho indica que há algo não lido.'
        : 'Avisos sobre o que é seu: resposta da equipe à sua solicitação, reunião marcada, requisito aprovado, chamado em atendimento ou resolvido. O ponto vermelho indica que há algo não lido.',
    },
    {
      id: 'usuario',
      seletor: '.usuario',
      titulo: 'Seu menu',
      texto: 'Veja com qual conta você entrou e o seu perfil, busque qualquer registro (atalho Ctrl K), ligue o modo escuro ou saia do NEXUS.',
    },
  ];
  // Abrir demanda é coisa de cliente: o botão só existe na visão do cliente.
  if (!equipe) {
    passos.splice(passos.length - 1, 0, {
      id: 'nova-demanda',
      seletor: '.btn-nova',
      titulo: 'Nova demanda',
      texto: 'Comece aqui quando precisar de algo novo. Você descreve o que precisa (ou anexa a ata da reunião em .txt) e o NEXUS faz perguntas simples, com opções, para entender o que se encaixa.',
      alternativa: MENU_MOBILE,
    });
  }
  if (admin && equipe) {
    passos.splice(5, 0, {
      id: 'administracao',
      seletor: '.nav a[href="/administracao"]',
      titulo: 'Administração',
      texto: 'Só para administradores: cadastre pessoas e a função de cada uma na equipe (líder ou dev), monte as equipes com seus líderes e devs e mantenha as metodologias usadas no planejamento.',
      alternativa: MENU_MOBILE,
    });
  }
  // Primeiro passo para quem é da equipe: deixar claro de que lado está.
  if (podeAlternarVisao) {
    passos.unshift({
      id: 'visao',
      seletor: '[data-tour="visao"]',
      titulo: 'Solicitante ou equipe?',
      texto: equipe
        ? 'Você está na visão da EQUIPE (linha roxa no topo): solicitações, validações e atendimento. Clique em "Solicitante" para ver o NEXUS exatamente como um solicitante vê.'
        : 'Você está na visão do SOLICITANTE: vê só o que um solicitante veria e pode abrir demandas. Clique em "Equipe" para voltar ao trabalho da equipe.',
    });
  }
  return passos;
}

function passosListaDemandas(equipe: boolean, funcao: OpcoesTour['funcao']): PassoTour[] {
  const passos: PassoTour[] = [
    {
      id: 'aba-demandas',
      seletor: '[data-tour="aba-demandas"]',
      titulo: 'Aba Demandas',
      texto: equipe
        ? 'A lista do que foi pedido, com a etapa de cada demanda. Clique em uma para ver tudo o que ela guarda.'
        : 'A lista do que você pediu, com a etapa de cada demanda. Clique em uma para ver tudo o que ela guarda.',
    },
  ];
  // Atividades são o quadro interno da equipe; o cliente não vê a aba.
  if (equipe) {
    passos.push({
      id: 'aba-atividades',
      seletor: '[data-tour="aba-atividades"]',
      titulo: 'Aba Atividades',
      texto: 'As tarefas da equipe para entregar as demandas, em quadro (por situação) ou em lista.',
    });
  }
  if (equipe && funcao) {
    passos.push({
      id: 'vinculadas',
      seletor: '[data-tour="vinculadas"]',
      titulo: 'Vinculadas a mim',
      texto: funcao === 'LIDER'
        ? 'Mostra só as demandas que têm devs das equipes que você lidera. Clique de novo para ver todas.'
        : 'Mostra só as demandas em que um líder vinculou você para desenvolver. Clique de novo para ver todas.',
    });
  }
  return passos;
}

function passosAdministracao(): PassoTour[] {
  return [
    {
      id: 'admin-usuarios',
      seletor: '[data-tour="admin-usuarios"]',
      titulo: 'Usuários',
      texto: 'Quem acessa o NEXUS. Defina se a pessoa é solicitante ou da equipe e, na equipe, a função: líder (vincula devs às demandas) ou dev. Quem está numa equipe ativa só muda de função depois de sair dela.',
    },
    {
      id: 'admin-equipes',
      seletor: '[data-tour="admin-equipes"]',
      titulo: 'Equipes',
      texto: 'Monte cada equipe com pelo menos um líder e os devs. Uma pessoa pode estar em várias equipes. A equipe não é apagada: desativada, sai das escolhas e continua no histórico.',
    },
    {
      id: 'admin-metodologias',
      seletor: '[data-tour="admin-metodologias"]',
      titulo: 'Metodologias',
      texto: 'As opções que a equipe escolhe ao definir como e quando a demanda será feita. Crie novas, edite ou desative: as demandas antigas guardam o nome usado.',
    },
  ];
}

function passosDetalheDemanda(equipe: boolean): PassoTour[] {
  return [
    {
      id: 'etapas',
      seletor: '[data-tour="etapas"]',
      titulo: 'Etapas da demanda',
      texto: 'O caminho da demanda, em ordem: levantamento, protótipo, solicitação, requisitos e documento. Clique numa etapa para abri-la. O número azul marca a etapa atual, o ✓ as concluídas, e a linha de baixo diz a situação de cada uma.',
    },
    {
      id: 'aba-resumo',
      seletor: '[data-tour="aba-resumo"]',
      titulo: 'Resumo',
      texto: 'Comece por aqui: o aviso no topo diz o que fazer agora. Abaixo, o que foi pedido, quem está envolvido, a solução recomendada e o histórico.',
    },
    {
      id: 'aba-levantamento',
      seletor: '[data-tour="aba-levantamento"]',
      titulo: 'Levantamento',
      texto: equipe
        ? 'A necessidade contada pelo solicitante e as respostas da entrevista guiada (perguntas sugeridas pela IA em rodadas, ou do roteiro padrão quando ela não está disponível), com o tipo de solução calculado por regra e os sinais que pesaram na escolha.'
        : 'Onde você responde a entrevista guiada: perguntas simples, uma por vez, com opções, "Outro" ou "Não sei". A IA prepara as perguntas em poucas rodadas a partir do que você contou; se ela não estiver disponível, seguimos com um roteiro padrão. Suas respostas indicam, por uma regra fixa, o tipo de solução que faz sentido (web, desktop, rotina agendada…).',
    },
    {
      id: 'aba-prototipo',
      seletor: '[data-tour="aba-prototipo"]',
      titulo: 'Protótipo',
      texto: equipe
        ? 'Telas de exemplo montadas pelo simulador de demonstração a partir do tipo de solução. Depois da solicitação, aprove ou rejeite com motivo, aqui e no tipo de solução (aba Levantamento): até lá, ficam marcados como sugestão.'
        : 'Telas de exemplo de como o seu sistema pode ficar, montadas pelo simulador de demonstração. É uma sugestão ainda não validada; a equipe revisa depois que você enviar a solicitação.',
    },
    {
      id: 'aba-solicitacao',
      seletor: '[data-tour="aba-solicitacao"]',
      titulo: 'Solicitação',
      texto: equipe
        ? 'Marque se é possível fazer, agende a reunião para validar as regras e defina a metodologia e as datas. No bloco Desenvolvedores, o administrador ou um líder escolhe quem vai desenvolver; quem entra recebe um aviso.'
        : 'Quando o levantamento estiver pronto, escolha: deixar em stand-by para decidir depois ou enviar para a equipe. Aqui você acompanha a resposta e vê quem vai desenvolver.',
    },
    {
      id: 'aba-requisitos',
      seletor: '[data-tour="aba-requisitos"]',
      titulo: 'Requisitos',
      texto: equipe
        ? 'Revise cada requisito proposto pela IA: aprovar, editar ou rejeitar com motivo. Nada é aprovado sozinho.'
        : 'O que o sistema deve fazer e como. A IA sugere, e uma pessoa da equipe aprova, edita ou rejeita cada requisito.',
    },
    {
      id: 'aba-documento',
      seletor: '[data-tour="aba-documento"]',
      titulo: 'Documento',
      texto: 'Aqui você extrai o relatório da demanda, para ler ou imprimir. Enquanto faltar algo, ele se chama "Resumo da demanda": mostra o que já existe, os requisitos aprovados até agora e marca o que ainda é sugestão. Vira "Documento de requisitos" quando a demanda é possível, tem metodologia e datas, e a equipe validou os requisitos, o tipo de solução e o protótipo.',
    },
  ];
}

/** Passos do tour: abas principais primeiro e, depois, as abas da página atual (se houver). */
export function passosDoTour(url: string, opcoes: OpcoesTour): PassoTour[] {
  const { equipe, funcao } = opcoes;
  const caminho = url.split(/[?#]/)[0].replace(/\/+$/, '');
  const passos = passosGlobais(opcoes);
  if (caminho === '/demandas') return [...passos, ...passosListaDemandas(equipe, funcao)];
  if (caminho.startsWith('/administracao') && opcoes.admin && equipe) return [...passos, ...passosAdministracao()];
  if (/^\/demandas\/(?!nova$)[^/]+(\/[^/]+)?$/.test(caminho)) return [...passos, ...passosDetalheDemanda(equipe)];
  return passos;
}
