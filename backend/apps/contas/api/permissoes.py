"""Proteção contra CSRF nas rotas /auth/* (o refresh token viaja em cookie).

Além do SameSite=Strict do cookie, recusa requisições que o navegador marca como vindas de
outro site: `Sec-Fetch-Site` cross-site/same-site ou `Origin` fora de AUTH_ORIGENS_PERMITIDAS.
Sem esses headers (curl, testes, navegadores antigos) a requisição segue.
A recusa é 403 e NÃO mexe no cookie: um site de terceiros não consegue forçar logout.
"""
from django.conf import settings
from rest_framework.permissions import SAFE_METHODS, BasePermission

from apps.contas.services.contas import eh_administrador, eh_equipe
from apps.core.excecoes import ErroNegocio

MENSAGEM_ORIGEM_RECUSADA = 'Requisição de origem não permitida.'
SEC_FETCH_SITE_ACEITOS = {'same-origin', 'none'}


def origem_confiavel(request) -> bool:
    sec_fetch_site = request.headers.get('Sec-Fetch-Site')
    if sec_fetch_site is not None and sec_fetch_site.strip().lower() not in SEC_FETCH_SITE_ACEITOS:
        return False
    origem = request.headers.get('Origin')
    if origem is not None and origem.strip().rstrip('/') not in settings.AUTH_ORIGENS_PERMITIDAS:
        return False
    return True


class EhAdministrador(BasePermission):
    """Gestão de usuários: só administrador ativo da equipe (is_staff + perfil EQUIPE)."""

    message = 'Só administradores podem gerenciar usuários.'

    def has_permission(self, request, view):
        return eh_administrador(request.user)


class EhEquipe(BasePermission):
    """Consulta interna: qualquer pessoa da equipe; solicitante recebe 403."""

    def has_permission(self, request, view):
        return eh_equipe(request.user)


class EquipeLeAdminEscreve(BasePermission):
    """Cadastros da administração: a equipe consulta, só o administrador grava."""

    def has_permission(self, request, view):
        if request.method in SAFE_METHODS:
            return eh_equipe(request.user)
        return eh_administrador(request.user)


class OrigemConfiavel(BasePermission):
    def has_permission(self, request, view):
        if not origem_confiavel(request):
            # ErroNegocio (e não PermissionDenied) para levar a mensagem própria no corpo.
            raise ErroNegocio(MENSAGEM_ORIGEM_RECUSADA, status=403)
        return True
