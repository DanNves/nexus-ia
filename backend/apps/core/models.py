import uuid

from django.conf import settings
from django.core.exceptions import ValidationError
from django.db import models

from apps.core.domain.nomes import chave_de_nome


class ModeloBase(models.Model):
    """PK UUID e datas de criação/alteração (docs/MODELO_DADOS.md §1)."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    criado_em = models.DateTimeField(auto_now_add=True)
    atualizado_em = models.DateTimeField(auto_now=True)

    class Meta:
        abstract = True


class CatalogoBase(ModeloBase):
    """Registro de catálogo com nome único, sem diferenciar maiúsculas. Nunca é apagado, só desativado."""

    nome = models.CharField(max_length=120)
    nome_chave = models.CharField(max_length=360, unique=True, editable=False)  # casefold pode triplicar o tamanho
    descricao = models.TextField(blank=True)
    ativa = models.BooleanField(default=True)

    class Meta:
        abstract = True

    @classmethod
    def nome_em_uso(cls, nome: str, exceto=None) -> bool:
        return cls.objects.filter(nome_chave=chave_de_nome(nome)).exclude(pk=exceto).exists()

    def clean(self):
        # `nome_chave` não aparece nos formulários do admin: sem isto, nome repetido viraria erro 500 lá.
        super().clean()
        if self.nome and self.nome_em_uso(self.nome, exceto=self.pk):
            raise ValidationError({'nome': 'Este nome já está em uso.'})

    def save(self, *args, **kwargs):
        self.nome_chave = chave_de_nome(self.nome)
        super().save(*args, **kwargs)

    def __str__(self):
        return self.nome


class _AuditoriaQuerySet(models.QuerySet):
    """Bloqueia alteração e exclusão em lote (que não passam por save()/delete() do model).

    Só vale para `objects`; o `_base_manager` continua padrão para o Django poder aplicar
    o SET_NULL em `ator` quando um usuário é excluído.
    """

    def update(self, **kwargs):
        raise ValueError('Eventos de auditoria não podem ser alterados.')

    def delete(self):
        raise ValueError('Eventos de auditoria não podem ser apagados.')


class EventoAuditoria(models.Model):
    """Registro append-only: uma vez gravado, não muda nem é apagado (CLAUDE.md §19)."""

    objects = _AuditoriaQuerySet.as_manager()

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    ator = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name='+')
    acao = models.CharField(max_length=60)
    entidade_tipo = models.CharField(max_length=60)
    entidade_id = models.CharField(max_length=64)
    dados = models.JSONField(default=dict, blank=True)
    criado_em = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-criado_em']
        indexes = [models.Index(fields=['entidade_tipo', 'entidade_id'])]
        verbose_name = 'evento de auditoria'
        verbose_name_plural = 'eventos de auditoria'

    def save(self, *args, **kwargs):
        if not self._state.adding:
            raise ValueError('Eventos de auditoria não podem ser alterados.')
        super().save(*args, **kwargs)

    def delete(self, *args, **kwargs):
        raise ValueError('Eventos de auditoria não podem ser apagados.')

    def __str__(self):
        return f'{self.acao} {self.entidade_tipo}:{self.entidade_id}'
