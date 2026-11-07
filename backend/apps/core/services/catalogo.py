"""Operações comuns aos registros de catálogo (CatalogoBase: equipe, metodologia)."""
from django.db import IntegrityError, transaction

from apps.core.excecoes import ErroNegocio


def salvar(registro, mensagem_nome: str) -> None:
    try:
        with transaction.atomic():
            registro.save()
    except IntegrityError:
        # Duas gravações simultâneas passaram pela validação; o índice único decide.
        raise ErroNegocio(mensagem_nome, status=400, campos={'nome': [mensagem_nome]}) from None


def acao_de_alteracao(prefixo: str, mudancas: dict) -> str:
    """Desativar e reativar têm ação própria na auditoria (ex.: EQUIPE_DESATIVADA)."""
    if 'ativa' not in mudancas:
        return f'{prefixo}_ALTERADA'
    return f'{prefixo}_REATIVADA' if mudancas['ativa']['para'] else f'{prefixo}_DESATIVADA'
