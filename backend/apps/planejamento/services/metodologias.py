"""Catálogo de metodologias, mantido pelo administrador (claude/front/contratos.md, 2026-11-06)."""
from django.db import transaction
from django.db.models import QuerySet

from apps.core.excecoes import ErroNegocio
from apps.core.services import auditoria, catalogo
from apps.planejamento.models import Metodologia

MENSAGEM_NOME = 'Já existe uma metodologia com este nome.'


def listar(*, todas: bool = False) -> QuerySet:
    metodologias = Metodologia.objects.order_by('-ativa', 'nome')
    return metodologias if todas else metodologias.filter(ativa=True)


def obter(metodologia_id) -> Metodologia:
    metodologia = Metodologia.objects.filter(pk=metodologia_id).first()
    if metodologia is None:
        raise ErroNegocio('Metodologia não encontrada.', status=404)
    return metodologia


@transaction.atomic
def criar(*, ator, nome: str, descricao: str) -> Metodologia:
    _validar_nome(nome)
    metodologia = Metodologia(nome=nome, descricao=descricao)
    catalogo.salvar(metodologia, MENSAGEM_NOME)
    auditoria.registrar(ator=ator, acao='METODOLOGIA_CRIADA', entidade_tipo='metodologia', entidade_id=metodologia.id,
                        dados={'nome': nome})
    return metodologia


@transaction.atomic
def alterar(*, ator, metodologia: Metodologia, dados: dict) -> Metodologia:
    """Aplica só os campos enviados."""
    antes = _estado(metodologia)
    novo = {**antes, **dados}
    _validar_nome(novo['nome'], exceto=metodologia.pk)

    metodologia.nome = novo['nome']
    metodologia.descricao = novo['descricao']
    metodologia.ativa = novo['ativa']
    catalogo.salvar(metodologia, MENSAGEM_NOME)

    if (mudancas := auditoria.diferencas(antes, novo)):
        auditoria.registrar(ator=ator, acao=catalogo.acao_de_alteracao('METODOLOGIA', mudancas), entidade_tipo='metodologia',
                            entidade_id=metodologia.id, dados=mudancas)
    return metodologia


def _validar_nome(nome: str, exceto=None) -> None:
    if Metodologia.nome_em_uso(nome, exceto=exceto):
        raise ErroNegocio(MENSAGEM_NOME, status=400, campos={'nome': [MENSAGEM_NOME]})


def _estado(metodologia: Metodologia) -> dict:
    return {'nome': metodologia.nome, 'descricao': metodologia.descricao, 'ativa': metodologia.ativa}
