import uuid

from django.conf import settings
from django.contrib.auth.models import AbstractUser
from django.db import models
from django.db.models.functions import Lower

from apps.contas.domain.perfis import Funcao, Perfil
from apps.core.models import CatalogoBase


class Usuario(AbstractUser):
    """Usuário do NEXUS. Login pelo nome de usuário ou e-mail; o perfil define o que ele vê."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    nome = models.CharField(max_length=120)
    organizacao = models.CharField(max_length=120, blank=True)
    perfil = models.CharField(max_length=20, choices=[(p.value, p.value.title()) for p in Perfil], default=Perfil.CLIENTE)
    # db_default: processo com o código anterior ainda no ar continua inserindo usuários depois do migrate.
    funcao = models.CharField(max_length=10, blank=True, default='', db_default='',
                              choices=[(Funcao.LIDER.value, 'Líder'), (Funcao.DEV.value, 'Dev')])

    REQUIRED_FIELDS = ['email', 'nome']

    class Meta:
        verbose_name = 'usuário'
        verbose_name_plural = 'usuários'
        constraints = [
            models.UniqueConstraint(Lower('username'), name='usuario_username_unico_ci'),
            models.UniqueConstraint(Lower('email'), name='usuario_email_unico_ci', condition=~models.Q(email='')),
            models.CheckConstraint(condition=models.Q(funcao='') | models.Q(perfil=Perfil.EQUIPE.value),
                                   name='usuario_funcao_so_na_equipe',
                                   violation_error_message='Só quem é da equipe pode ter função.'),
        ]

    @property
    def eh_equipe(self) -> bool:
        return self.perfil == Perfil.EQUIPE

    def __str__(self):
        return f'{self.nome} ({self.username})'


class Equipe(CatalogoBase):
    """Grupo de pessoas da equipe responsável. Uma pessoa pode estar em várias equipes."""

    lideres = models.ManyToManyField(settings.AUTH_USER_MODEL, related_name='equipes_lideradas',
                                     limit_choices_to={'is_active': True, 'funcao': Funcao.LIDER.value})
    devs = models.ManyToManyField(settings.AUTH_USER_MODEL, related_name='equipes_como_dev', blank=True,
                                  limit_choices_to={'is_active': True, 'funcao': Funcao.DEV.value})

    class Meta:
        verbose_name = 'equipe'
        verbose_name_plural = 'equipes'
