"""Prompt v4 de `entrevista`: ler o texto inteiro ANTES de perguntar e mostrar o que já ficou claro.

Pedido do autor (2026-11-06): não fazer perguntas que o texto enviado já esclareceu. Até a v3 isso era só uma instrução
("NÃO pergunte o que elas já respondem") e tinha dois furos:
- nada obrigava o modelo a demonstrar a leitura, e não havia como conferir;
- quando ele obedecia, o que veio do texto não gerava sinal: "os entregadores usam no celular" tirava a pergunta do
  aparelho e o cenário ficava sem `USO_CELULAR`.

Mudanças (esquema = v3 + `jaEsclarecido`, primeira propriedade para ser preenchida antes das perguntas):
- `jaEsclarecido`: um item por tema que o texto responde, com citação literal e sinais. O pós-processamento confere a
  citação e descarta perguntas de tema resolvido (`apps/ia/domain/entrevista.py`), e os sinais entram no cenário;
- rodada 1 deixa de dizer "normalmente 4 ou 5 perguntas": conta só o que ficou de fora de `jaEsclarecido`;
- texto com o processo de HOJE não vale como decisão sobre o sistema novo.
`enum` nos temas fica de fora pelo mesmo motivo da v2 (complexidade do esquema derruba a chamada com HTTP 400): tema
fora da lista é descartado pelo pós-processamento. Derivada da v3 (0009), preservada e desativada.
"""
import copy

from django.db import migrations

TEMAS_V4 = (
    ('usuarios', 'quem usa'),
    ('onde', 'onde e em que aparelho usa'),
    ('internet', 'se precisa funcionar sem internet'),
    ('perifericos', 'equipamentos ligados ao computador'),
    ('localizacao', 'se precisa saber onde a pessoa está'),
    ('frequencia', 'com que frequência acontece e se roda sozinho'),
    ('resultado', 'o que acontece no final, quando roda sozinho'),
    ('integracao', 'se troca informações com outro sistema'),
    ('volume', 'quantas pessoas ao mesmo tempo'),
)

BLOCO_ESCLARECIDO = (
    'jaEsclarecido: preencha PRIMEIRO, antes de escrever as perguntas. Um item por tema que o TEXTO do cliente (nome, '
    'descrição ou necessidade) responde com clareza. Temas possíveis:\n'
    + '\n'.join(f'- {tema}: {significado}' for tema, significado in TEMAS_V4)
    + '\n- entendimento: até 120 caracteres, em linguagem simples, o que o texto diz sobre o tema.\n'
    '- trecho: cópia literal de até 160 caracteres do texto do cliente que sustenta o entendimento, sem dados pessoais. '
    'Item sem cópia literal é descartado e a pergunta volta a ser feita.\n'
    '- sinais: códigos do catálogo que o trecho indica. Lista vazia se o texto nega algo (ex.: "não conversa com nenhum '
    'outro sistema" resolve o tema integracao, sem sinal).\n'
    '- Respostas da entrevista NÃO entram aqui: elas já estão registradas.\n'
    '- Como é feito HOJE não decide como o sistema novo será: "hoje anotamos no celular" não resolve o tema onde.\n'
    '- Se o texto for vago ou só insinuar, não liste: pergunte. Na dúvida, pergunte. Lista vazia se nada estiver claro.\n\n'
)

TROCAS = (
    ('Antes de perguntar:\n'
     '- Leia a necessidade e as respostas. NÃO pergunte o que elas já respondem, nem com outras palavras. Ex.: se a '
     'necessidade diz que os entregadores usam no celular, não pergunte quem usa nem em que aparelho.',
     'Antes de perguntar:\n'
     '- Leia TODO o texto (nome, descrição e cada item de necessidade, que pode ser uma ata longa) e todas as respostas. '
     'NÃO pergunte o que eles já respondem, nem com outras palavras, nem para confirmar. Ex.: se a necessidade diz que '
     'os entregadores usam no celular, não pergunte quem usa nem em que aparelho. Pergunta sobre tema de jaEsclarecido '
     'ou sobre tema já respondido é descartada.'),
    ('- Rodada 1: cubra de uma vez tudo da prioridade 1 que ainda estiver em aberto (normalmente 4 ou 5 perguntas); '
     'se sobrar espaço, comece a prioridade 2.',
     '- Rodada 1: cubra de uma vez tudo da prioridade 1 que ficou de fora de jaEsclarecido; se sobrar espaço, comece a '
     'prioridade 2. Quanto mais o texto já disser, menos perguntas: um texto completo pede uma ou duas, ou nenhuma.'),
    ('resumo: até 400 caracteres com o que já entendemos da necessidade',
     BLOCO_ESCLARECIDO + 'resumo: até 400 caracteres com o que já entendemos da necessidade'),
)

TEXTO = lambda n: {'type': 'string', 'maxLength': n}  # noqa: E731

ITEM_ESCLARECIDO = {
    'type': 'object',
    'properties': {
        'tema': TEXTO(20),
        'entendimento': TEXTO(120),
        'trecho': TEXTO(160),
        'sinais': {'type': 'array', 'maxItems': 4, 'items': {'type': 'string'}},
    },
    'required': ['tema', 'entendimento', 'trecho', 'sinais'],
    'additionalProperties': False,
}


def criar_v4(apps, schema_editor):
    PromptTemplate = apps.get_model('ia', 'PromptTemplate')
    v3 = PromptTemplate.objects.get(chave='entrevista', versao=3)
    texto = v3.texto
    for antigo, novo in TROCAS:
        if antigo not in texto:
            raise RuntimeError(f'Texto da v3 de entrevista diferente do esperado: {antigo[:40]}…')
        texto = texto.replace(antigo, novo)
    schema = copy.deepcopy(v3.schema_json)
    # Primeira propriedade: o modelo escreve na ordem do esquema, então lê o texto antes de escrever as perguntas.
    schema['properties'] = {
        'jaEsclarecido': {'type': 'array', 'maxItems': len(TEMAS_V4), 'items': ITEM_ESCLARECIDO},
        **schema['properties'],
    }
    schema['required'] = ['jaEsclarecido', *schema['required']]
    PromptTemplate.objects.filter(chave='entrevista', ativo=True).update(ativo=False)
    PromptTemplate.objects.update_or_create(
        chave='entrevista', versao=4, defaults={'texto': texto, 'schema_json': schema, 'ativo': True},
    )


def voltar_v3(apps, schema_editor):
    PromptTemplate = apps.get_model('ia', 'PromptTemplate')
    PromptTemplate.objects.filter(chave='entrevista', versao=4).delete()  # PROTECT se houver LogIA da v4
    PromptTemplate.objects.filter(chave='entrevista', versao=3).update(ativo=True)


class Migration(migrations.Migration):
    dependencies = [('ia', '0009_prompt_entrevista_v3_rodada_cheia')]
    operations = [migrations.RunPython(criar_v4, voltar_v3)]
