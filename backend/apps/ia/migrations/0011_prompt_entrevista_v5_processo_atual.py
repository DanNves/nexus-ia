"""Prompt v5 de `entrevista`: fecha o que a avaliação real da v4 mostrou (2026-11-06, 7 casos AV-ENT, Gemini).

A v4 resolveu o caso principal (AV-ENT-06: ata com 6 temas respondidos, todos reconhecidos, 1 pergunta), mas:
- AV-ENT-07: tratou o processo ATUAL como decisão, e cortou o "Hoje" da citação para isso ("mandam os pedidos pelo
  celular" saiu de "Hoje os representantes mandam os pedidos pelo celular"). É o erro mais caro: some a pergunta sobre
  onde o sistema novo será usado. Além do texto abaixo, `apps/ia/domain/entrevista.py` agora recusa citação tirada de
  frase sobre o processo atual;
- AV-ENT-02: pôs respostas da entrevista em `jaEsclarecido` (o filtro de citação já descarta, mas mede o modelo);
- AV-ENT-07: gerou a opção "Ainda não sabemos ao certo", variação de "Não sei".
Esquema = v4. Derivada da v4 (0010), preservada e desativada.
"""
from django.db import migrations

TROCAS = (
    ('- Respostas da entrevista NÃO entram aqui: elas já estão registradas.\n',
     '- Respostas da entrevista NÃO entram aqui: elas já estão registradas. O trecho vem sempre do texto do cliente, '
     'nunca do rótulo de uma resposta.\n'),
    ('- Como é feito HOJE não decide como o sistema novo será: "hoje anotamos no celular" não resolve o tema onde.\n',
     '- Como é feito HOJE não decide como o sistema novo será. Frase que conta o processo atual ("hoje", "atualmente", '
     '"usamos", "anotamos") NUNCA serve de trecho, nem cortando essa palavra: "hoje mandam os pedidos pelo celular" não '
     'resolve os temas usuarios nem onde. O tema continua aberto e vira pergunta.\n'),
    ('NÃO inclua "Outro", "Não sei" nem "Nenhuma das anteriores": a tela já oferece essas opções.',
     'NÃO inclua "Outro", "Não sei", "Nenhuma das anteriores" nem variações como "Ainda não sabemos": a tela já oferece '
     'essas opções.'),
)


def criar_v5(apps, schema_editor):
    PromptTemplate = apps.get_model('ia', 'PromptTemplate')
    v4 = PromptTemplate.objects.get(chave='entrevista', versao=4)
    texto = v4.texto
    for antigo, novo in TROCAS:
        if antigo not in texto:
            raise RuntimeError(f'Texto da v4 de entrevista diferente do esperado: {antigo[:40]}…')
        texto = texto.replace(antigo, novo)
    PromptTemplate.objects.filter(chave='entrevista', ativo=True).update(ativo=False)
    PromptTemplate.objects.update_or_create(
        chave='entrevista', versao=5, defaults={'texto': texto, 'schema_json': v4.schema_json, 'ativo': True},
    )


def voltar_v4(apps, schema_editor):
    PromptTemplate = apps.get_model('ia', 'PromptTemplate')
    PromptTemplate.objects.filter(chave='entrevista', versao=5).delete()  # PROTECT se houver LogIA da v5
    PromptTemplate.objects.filter(chave='entrevista', versao=4).update(ativo=True)


class Migration(migrations.Migration):
    dependencies = [('ia', '0010_prompt_entrevista_v4_ja_esclarecido')]
    operations = [migrations.RunPython(criar_v5, voltar_v4)]
