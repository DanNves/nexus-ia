"""Prompt v6 de `entrevista`: menos perguntas só quando o tema está coberto, nunca por economia.

Avaliação real da v5 (2026-11-06): AV-ENT-03, 05 e 07 trouxeram 2 perguntas na rodada 1 com `jaEsclarecido` quase vazio,
deixando temas da prioridade 1 em `lacunas` (internet, outro sistema, volume). O pós-processamento não tirou nenhuma
(comparação bruta × final). A causa é a frase que a v4 acrescentou, "Quanto mais o texto já disser, menos perguntas",
lida como "pergunte pouco": o mesmo defeito que a v3 tinha corrigido, e caro, porque há no máximo 3 rodadas.
Esquema = v5. Derivada da v5 (0011), preservada e desativada.
"""
from django.db import migrations

TROCAS = (
    ('- Rodada 1: cubra de uma vez tudo da prioridade 1 que ficou de fora de jaEsclarecido; se sobrar espaço, comece a '
     'prioridade 2. Quanto mais o texto já disser, menos perguntas: um texto completo pede uma ou duas, ou nenhuma.',
     '- Rodada 1: cada tema da prioridade 1 que ficou de fora de jaEsclarecido vira uma pergunta agora; nunca o deixe em '
     'lacunas. Com 4 temas abertos são 4 perguntas. Com menos temas abertos que perguntas disponíveis, acrescente só o '
     'que for realmente necessário da prioridade 2. Faça menos perguntas apenas quando jaEsclarecido cobrir os temas: '
     'um texto completo pede uma ou duas, ou nenhuma.'),
)


def criar_v6(apps, schema_editor):
    PromptTemplate = apps.get_model('ia', 'PromptTemplate')
    v5 = PromptTemplate.objects.get(chave='entrevista', versao=5)
    texto = v5.texto
    for antigo, novo in TROCAS:
        if antigo not in texto:
            raise RuntimeError(f'Texto da v5 de entrevista diferente do esperado: {antigo[:40]}…')
        texto = texto.replace(antigo, novo)
    PromptTemplate.objects.filter(chave='entrevista', ativo=True).update(ativo=False)
    PromptTemplate.objects.update_or_create(
        chave='entrevista', versao=6, defaults={'texto': texto, 'schema_json': v5.schema_json, 'ativo': True},
    )


def voltar_v5(apps, schema_editor):
    PromptTemplate = apps.get_model('ia', 'PromptTemplate')
    PromptTemplate.objects.filter(chave='entrevista', versao=6).delete()  # PROTECT se houver LogIA da v6
    PromptTemplate.objects.filter(chave='entrevista', versao=5).update(ativo=True)


class Migration(migrations.Migration):
    dependencies = [('ia', '0011_prompt_entrevista_v5_processo_atual')]
    operations = [migrations.RunPython(criar_v6, voltar_v5)]
