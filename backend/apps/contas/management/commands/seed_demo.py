"""Cria/atualiza os usuários de demonstração pedidos pelo autor (CLAUDE.md §22) e a equipe deles.

Credenciais FRACAS e públicas ("123"): só para demonstração em localhost.
Idempotente: rodar de novo restaura senha, perfil, função e dados das contas e a composição da equipe.
"""
from django.conf import settings
from django.contrib.auth import get_user_model
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from apps.contas.domain.perfis import Funcao, Perfil
from apps.contas.models import Equipe
from apps.core.domain.nomes import chave_de_nome

SENHA_DEMO = '123'

USUARIOS_DEMO = [
    {
        'username': 'Admin', 'nome': 'Ana Ribeiro', 'organizacao': 'Equipe NEXUS', 'email': 'admin@nexus.local',
        'perfil': Perfil.EQUIPE, 'funcao': '', 'is_staff': True, 'is_superuser': True,
    },
    {
        'username': 'EquipeAdmin', 'nome': 'Rafael Lima', 'organizacao': 'Equipe NEXUS', 'email': 'equipe@nexus.local',
        'perfil': Perfil.EQUIPE, 'funcao': Funcao.LIDER, 'is_staff': True, 'is_superuser': True,
    },
    {
        'username': 'Dev', 'nome': 'Júlia Santos', 'organizacao': 'Equipe NEXUS', 'email': 'dev@nexus.local',
        'perfil': Perfil.EQUIPE, 'funcao': Funcao.DEV, 'is_staff': False, 'is_superuser': False,
    },
    {
        'username': 'Usuario', 'nome': 'Marina Costa', 'organizacao': 'Clínica Bem Viver', 'email': 'usuario@nexus.local',
        'perfil': Perfil.CLIENTE, 'funcao': '', 'is_staff': False, 'is_superuser': False,
    },
]

EQUIPE_DEMO = {'nome': 'Desenvolvimento', 'descricao': 'Equipe de demonstração.', 'lideres': ['EquipeAdmin'], 'devs': ['Dev']}


class Command(BaseCommand):
    help = 'Cria/atualiza as contas de demonstração (Admin, EquipeAdmin, Dev e Usuario, senha 123) e a equipe. Só com DEBUG=True.'

    def add_arguments(self, parser):
        parser.add_argument('--forcar', action='store_true',
                            help='Roda mesmo com DEBUG=False (não use fora de uma demonstração local).')

    def handle(self, *args, **opcoes):
        if not settings.DEBUG and not opcoes['forcar']:
            raise CommandError('DEBUG=False: seed_demo cria contas com senha fraca e foi bloqueado. '
                               'Use --forcar só em ambiente de demonstração local.')

        Usuario = get_user_model()
        with transaction.atomic():
            contas = {}
            for dados in USUARIOS_DEMO:
                dados = dict(dados)
                username = dados.pop('username')
                usuario = Usuario.objects.filter(username__iexact=username).first()
                criado = usuario is None
                if criado:
                    usuario = Usuario(username=username)
                if Usuario.objects.filter(email__iexact=dados['email']).exclude(pk=usuario.pk).exists():
                    raise CommandError(f'O e-mail {dados["email"]} já pertence a outra conta.')
                for campo, valor in dados.items():
                    setattr(usuario, campo, valor)
                usuario.username = username
                usuario.is_active = True
                usuario.set_password(SENHA_DEMO)  # fora dos validadores de propósito: só no seed
                usuario.save()
                contas[username] = usuario
                self.stdout.write(f'{"criado" if criado else "atualizado"}: {username} ({usuario.perfil})')

            equipe, _ = Equipe.objects.update_or_create(
                nome_chave=chave_de_nome(EQUIPE_DEMO['nome']),
                defaults={'nome': EQUIPE_DEMO['nome'], 'descricao': EQUIPE_DEMO['descricao'], 'ativa': True},
            )
            equipe.lideres.set(contas[nome] for nome in EQUIPE_DEMO['lideres'])
            equipe.devs.set(contas[nome] for nome in EQUIPE_DEMO['devs'])
            self.stdout.write(f'equipe: {equipe.nome}')

        self.stdout.write(self.style.WARNING(
            'Credenciais de DEMONSTRAÇÃO (senha "123"). Não use em ambiente acessível por outras pessoas.'))
        self.stdout.write(self.style.SUCCESS('Usuários de demonstração prontos.'))
