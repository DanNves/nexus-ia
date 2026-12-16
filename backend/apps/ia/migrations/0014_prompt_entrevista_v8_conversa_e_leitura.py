"""Prompt v8 de `entrevista`: modo conversa, leitura do texto livre e o que a avaliação real da v7 mostrou.

Avaliação real da v7 (2026-11-06, 28 casos, Gemini): 22/28. Na entrevista:
- AV-ENT-07, 09 e 11: opções de dúvida disfarçadas ("Ainda não sei dizer", "Ainda não sabemos ao certo"). O domínio agora
  reconhece a família pelo padrão (`apps/ia/domain/entrevista.py`); o texto passa a dar exemplos dessa família;
- AV-ENT-06: `frequencia` não reconhecida em "A conferência acontece o dia inteiro." (também na v5, não na v6). Hipótese:
  desde a v5 a regra de processo atual cita verbos no presente ("usamos", "anotamos") e o modelo generaliza para toda
  frase no presente. A regra passa a citar só as marcas de tempo que o domínio confere e diz o que vale no presente;
- AV-ENT-13: "Depende do dia" (vaga, mas sobre a pergunta) foi apontada como fora do escopo. Mais exemplos do que não
  entra, sem repetir o texto do caso.
Novidades de contrato (claude/front/contratos.md, 2026-11-06, "Modo da entrevista"):
- o texto livre das respostas (`outro`) passa a ser texto do cliente e pode servir de trecho de `jaEsclarecido`;
- negação só resolve os temas em que ela é a resposta (decisão do orquestrador);
- `modo` CHAT: enunciado em tom de conversa, uma coisa por pergunta; `leituraFinal`: só leitura, sem perguntas.
Esquema = v7 (`temasAbertos` é escrito pelo pós-processamento, não pelo modelo). Derivada da v7 (0013), preservada.
"""
from django.db import migrations

TROCAS = (
    ('- Respostas da entrevista NÃO entram aqui: elas já estão registradas. O trecho vem sempre do texto do cliente, '
     'nunca do rótulo de uma resposta.\n',
     '- Respostas por opção NÃO entram aqui: elas já estão registradas. O texto livre de uma resposta (campo "outro") é '
     'texto do cliente e pode servir de trecho, copiado dele, exceto o das respostas de respostasForaDoEscopo. Nunca use '
     'o rótulo de uma opção como trecho.\n'),
    ('- Como é feito HOJE não decide como o sistema novo será. Frase que conta o processo atual ("hoje", "atualmente", '
     '"usamos", "anotamos") NUNCA serve de trecho, nem cortando essa palavra: "hoje mandam os pedidos pelo celular" não '
     'resolve os temas usuarios nem onde. O tema continua aberto e vira pergunta.\n',
     '- Como é feito HOJE não decide como o sistema novo será. Frase que conta o jeito de agora ("hoje", "atualmente", '
     '"agora", "no momento", "por enquanto") NUNCA serve de trecho, nem cortando essa palavra: "hoje mandam os pedidos '
     'pelo celular" não resolve os temas usuarios nem onde. O tema continua aberto e vira pergunta. Frase no presente '
     'sobre a própria tarefa, sem essas marcas, vale: "os pedidos chegam a qualquer hora do dia" resolve frequencia.\n'),
    ('Lista vazia se o texto nega algo (ex.: "não conversa com nenhum outro sistema" resolve o tema integracao, sem '
     'sinal).\n',
     'Lista vazia se o texto nega algo (ex.: "não conversa com nenhum outro sistema" resolve o tema integracao, sem '
     'sinal). A negação só resolve internet, integracao, perifericos e localizacao; nos outros temas ela só diz o que '
     'não é ("nunca vai ser usado no celular" não diz onde será usado): não liste, pergunte.\n'),
    ('NÃO inclua "Outro", "Não sei", "Nenhuma das anteriores" nem variações como "Ainda não sabemos": a tela já oferece '
     'essas opções.',
     'NÃO inclua "Outro", "Não sei", "Nenhuma das anteriores" nem nenhuma variação de dúvida ("Ainda não sei dizer", '
     '"Não sabemos ao certo", "Não tenho certeza ainda"): a tela já oferece essas opções. Cada opção é uma resposta '
     'concreta.'),
    ('Resposta curta, vaga ou confusa sobre a pergunta não entra.',
     'Resposta curta, vaga, incompleta ou confusa sobre a pergunta ("às vezes", "não lembro", "cada caso é um caso") NÃO '
     'entra: ela fala da pergunta; aprofunde de outro jeito. Só entra o texto sobre um assunto sem relação com o '
     'software.'),
    ('resumo: até 400 caracteres com o que já entendemos da necessidade',
     'modo: com modo="CHAT" a pessoa está conversando com você. Escreva cada enunciado como fala de conversa, curta e '
     'cordial (ex.: "E no dia a dia, onde vocês vão usar?"), ainda com uma coisa só por pergunta e terminando com "?". '
     'As opções continuam: viram atalhos de resposta.\n'
     'leituraFinal: com leituraFinal=true é só leitura das últimas respostas livres: preencha jaEsclarecido, resumo e '
     'lacunas; perguntas vazia e suficiente=true.\n\n'
     'resumo: até 400 caracteres com o que já entendemos da necessidade'),
)


def criar_v8(apps, schema_editor):
    PromptTemplate = apps.get_model('ia', 'PromptTemplate')
    v7 = PromptTemplate.objects.get(chave='entrevista', versao=7)
    texto = v7.texto
    for antigo, novo in TROCAS:
        if antigo not in texto:
            raise RuntimeError(f'Texto da v7 de entrevista diferente do esperado: {antigo[:40]}…')
        texto = texto.replace(antigo, novo)
    PromptTemplate.objects.filter(chave='entrevista', ativo=True).update(ativo=False)
    PromptTemplate.objects.update_or_create(
        chave='entrevista', versao=8, defaults={'texto': texto, 'schema_json': v7.schema_json, 'ativo': True},
    )


def voltar_v7(apps, schema_editor):
    PromptTemplate = apps.get_model('ia', 'PromptTemplate')
    PromptTemplate.objects.filter(chave='entrevista', versao=8).delete()  # PROTECT se houver LogIA da v8
    PromptTemplate.objects.filter(chave='entrevista', versao=7).update(ativo=True)


class Migration(migrations.Migration):
    dependencies = [('ia', '0013_prompts_escopo_do_sistema')]
    operations = [migrations.RunPython(criar_v8, voltar_v7)]
