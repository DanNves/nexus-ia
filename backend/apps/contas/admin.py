from django.contrib import admin
from django.contrib.auth.admin import UserAdmin

from apps.contas.models import Equipe, Usuario
from apps.core.admin import CatalogoAdmin


@admin.register(Usuario)
class UsuarioAdmin(UserAdmin):
    list_display = ('username', 'nome', 'email', 'perfil', 'funcao', 'is_active', 'last_login')
    list_filter = ('perfil', 'funcao', 'is_active', 'is_staff')
    search_fields = ('username', 'nome', 'email')
    ordering = ('username',)
    fieldsets = UserAdmin.fieldsets + (('NEXUS', {'fields': ('nome', 'organizacao', 'perfil', 'funcao')}),)
    add_fieldsets = UserAdmin.add_fieldsets + (('NEXUS', {'fields': ('nome', 'email', 'perfil', 'funcao')}),)


@admin.register(Equipe)
class EquipeAdmin(CatalogoAdmin):
    filter_horizontal = ('lideres', 'devs')
