from apps.core.models import CatalogoBase


class Metodologia(CatalogoBase):
    """Metodologia disponível para planejar uma demanda, mantida pelo administrador."""

    class Meta:
        verbose_name = 'metodologia'
        verbose_name_plural = 'metodologias'
