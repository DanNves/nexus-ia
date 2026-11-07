"""Equipes: cadastro pelo administrador e consulta pela equipe (claude/front/contratos.md, 2026-11-06).

Regra que este módulo mantém: toda equipe ativa tem ao menos um líder e todos os seus membros são pessoas
ativas com a função certa. Por isso `usuarios.alterar` consulta `conflitos_de_membro` e recusa mudar a função
ou desativar quem está em equipe ativa. Equipe desativada é histórico: não trava ninguém, e passa pelas
mesmas validações ao ser reativada.
"""
from django.contrib.auth import get_user_model
from django.db import transaction
from django.db.models import Prefetch, Q, QuerySet

from apps.contas.domain.perfis import Funcao
from apps.contas.models import Equipe
from apps.core.excecoes import ErroNegocio
from apps.core.services import auditoria, catalogo

Usuario = get_user_model()

MENSAGEM_NOME = 'Já existe uma equipe com este nome.'
MENSAGEM_SEM_LIDER = 'Escolha pelo menos um líder.'
MENSAGEM_LIDERES = 'Escolha apenas pessoas ativas com a função de líder.'
MENSAGEM_DEVS = 'Escolha apenas pessoas ativas com a função de dev.'


def listar() -> QuerySet:
    return _com_membros(Equipe.objects.order_by('-ativa', 'nome'))


def obter(equipe_id) -> Equipe:
    equipe = _com_membros(Equipe.objects.filter(pk=equipe_id)).first()
    if equipe is None:
        raise ErroNegocio('Equipe não encontrada.', status=404)
    return equipe


def listar_devs(*, equipe_id=None) -> QuerySet:
    """Devs ativos. `equipes_ativas` traz só as equipes ativas de cada um (a resposta não mostra a situação)."""
    ativas = Equipe.objects.filter(ativa=True).only('id', 'nome').order_by('nome')
    devs = (Usuario.objects.filter(is_active=True, funcao=Funcao.DEV).only('id', 'nome').order_by('nome')
            .prefetch_related(Prefetch('equipes_como_dev', queryset=ativas, to_attr='equipes_ativas')))
    return devs.filter(equipes_como_dev=equipe_id) if equipe_id else devs


@transaction.atomic
def criar(*, ator, nome: str, descricao: str, lideres: list, devs: list) -> Equipe:
    _validar(nome=nome, lideres=lideres, devs=devs)
    equipe = Equipe(nome=nome, descricao=descricao)
    catalogo.salvar(equipe, MENSAGEM_NOME)
    equipe.lideres.set(lideres)
    equipe.devs.set(devs)
    auditoria.registrar(ator=ator, acao='EQUIPE_CRIADA', entidade_tipo='equipe', entidade_id=equipe.id,
                        dados={'nome': nome, 'lideres': _ids(lideres), 'devs': _ids(devs)})
    return obter(equipe.pk)


@transaction.atomic
def alterar(*, ator, equipe: Equipe, dados: dict) -> Equipe:
    """Aplica só os campos enviados; `lideres` e `devs` substituem a lista inteira."""
    antes = _estado(equipe)
    novo = {**antes, **dados}
    for lista in ('lideres', 'devs'):
        novo[lista] = _ids(novo[lista])

    # Enquanto esteve desativada, a equipe pode ter perdido membros válidos: ao reativar, confere tudo.
    reativando = novo['ativa'] and not antes['ativa']
    _validar(nome=novo['nome'], exceto=equipe.pk,
             lideres=novo['lideres'] if reativando or 'lideres' in dados else None,
             devs=novo['devs'] if reativando or 'devs' in dados else None)

    equipe.nome = novo['nome']
    equipe.descricao = novo['descricao']
    equipe.ativa = novo['ativa']
    catalogo.salvar(equipe, MENSAGEM_NOME)
    equipe.lideres.set(novo['lideres'])
    equipe.devs.set(novo['devs'])

    if (mudancas := auditoria.diferencas(antes, novo)):
        auditoria.registrar(ator=ator, acao=catalogo.acao_de_alteracao('EQUIPE', mudancas), entidade_tipo='equipe',
                            entidade_id=equipe.id, dados=mudancas)
    return obter(equipe.pk)


def conflitos_de_membro(usuario, *, funcao: str, ativo: bool) -> dict[str, list[str]]:
    """Erros por campo se `usuario` mudar para esta função/situação estando em equipe ativa. Vazio = pode mudar."""
    muda_funcao = funcao != usuario.funcao
    desativa = usuario.is_active and not ativo
    if not (muda_funcao or desativa):
        return {}
    nomes = list(Equipe.objects.filter(Q(lideres=usuario) | Q(devs=usuario), ativa=True)
                 .order_by('nome').values_list('nome', flat=True).distinct())
    if not nomes:
        return {}
    equipes = ', '.join(nomes)
    campos = {}
    if muda_funcao:
        campos['funcao'] = [f'Tire esta pessoa da equipe antes de mudar a função: {equipes}.']
    if desativa:
        campos['ativo'] = [f'Tire esta pessoa da equipe antes de desativar: {equipes}.']
    return campos


def _com_membros(equipes: QuerySet) -> QuerySet:
    pessoas = Usuario.objects.only('id', 'nome').order_by('nome')
    return equipes.prefetch_related(Prefetch('lideres', queryset=pessoas), Prefetch('devs', queryset=pessoas))


def _validar(*, nome: str, lideres: list | None, devs: list | None, exceto=None) -> None:
    """Junta os erros de todos os campos. Listas `None` não foram alteradas e não são conferidas."""
    campos = {}
    if Equipe.nome_em_uso(nome, exceto=exceto):
        campos['nome'] = [MENSAGEM_NOME]
    if lideres is not None and not lideres:
        campos['lideres'] = [MENSAGEM_SEM_LIDER]
    elif lideres and _fora_da_funcao(lideres, Funcao.LIDER):
        campos['lideres'] = [MENSAGEM_LIDERES]
    if devs and _fora_da_funcao(devs, Funcao.DEV):
        campos['devs'] = [MENSAGEM_DEVS]
    if campos:
        raise ErroNegocio('Revise os campos destacados.', status=400, campos=campos)


def _fora_da_funcao(ids: list, funcao: Funcao) -> bool:
    ids = set(ids)
    return Usuario.objects.filter(pk__in=ids, is_active=True, funcao=funcao).count() != len(ids)


def _ids(ids) -> list[str]:
    return sorted({str(i) for i in ids})


def _estado(equipe: Equipe) -> dict:
    return {
        'nome': equipe.nome, 'descricao': equipe.descricao, 'ativa': equipe.ativa,
        'lideres': _ids(u.pk for u in equipe.lideres.all()), 'devs': _ids(u.pk for u in equipe.devs.all()),
    }
