from django.urls import path

from apps.planejamento.api import views

urlpatterns = [
    path('metodologias', views.MetodologiasView.as_view(), name='metodologias'),
    path('metodologias/<uuid:metodologia_id>', views.MetodologiaView.as_view(), name='metodologia'),
]
