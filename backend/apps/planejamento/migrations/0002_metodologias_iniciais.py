"""Metodologias iniciais (CLAUDE.md §5.7; claude/front/contratos.md, 2026-11-06).

Os nomes são os que o front já usava em lista fixa. Depois daqui o catálogo é mantido pelo administrador,
por isso a migração não sobrescreve registro já existente e, ao ser desfeita, não apaga nada.
"""
from django.db import migrations

METODOLOGIAS = [
    ('Scrum', 'scrum', 'Entregas em ciclos curtos (sprints), com revisão ao fim de cada ciclo.'),
    ('Kanban', 'kanban', 'Fluxo contínuo de tarefas, com limite de trabalho em andamento.'),
    ('Cascata', 'cascata', 'Etapas em sequência: cada uma começa quando a anterior termina.'),
]


def semear(apps, schema_editor):
    Metodologia = apps.get_model('planejamento', 'Metodologia')
    for nome, chave, descricao in METODOLOGIAS:
        Metodologia.objects.get_or_create(nome_chave=chave, defaults={'nome': nome, 'descricao': descricao})


class Migration(migrations.Migration):

    dependencies = [
        ('planejamento', '0001_initial'),
    ]

    operations = [
        migrations.RunPython(semear, migrations.RunPython.noop),
    ]
