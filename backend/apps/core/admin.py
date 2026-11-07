from django.contrib import admin


class CatalogoAdmin(admin.ModelAdmin):
    """Base dos registros de catálogo (CatalogoBase): são desativados, nunca apagados."""

    list_display = ('nome', 'ativa', 'criado_em')
    list_filter = ('ativa',)
    search_fields = ('nome',)

    def has_delete_permission(self, request, obj=None):
        return False
