from django.contrib import admin

from apps.core.admin import CatalogoAdmin
from apps.planejamento.models import Metodologia


@admin.register(Metodologia)
class MetodologiaAdmin(CatalogoAdmin):
    pass
