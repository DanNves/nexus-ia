"""Regras determinísticas da tarefa `entrevista` aplicadas DEPOIS da IA (sem Django).

A IA propõe uma rodada de perguntas; aqui se garante o que dá para garantir sem julgamento:
- item de `jaEsclarecido` sem citação que exista de fato em UMA frase do texto da demanda sai (a IA não pode dispensar
  uma pergunta com base em algo que o cliente não escreveu), e cada tema aparece uma vez só;
- item citado de frase sobre o processo atual sai: como é feito hoje não decide como o sistema novo será;
- item citado de oração negada fica sem sinais: o texto resolve o tema, mas "não vai funcionar sem internet" não pode
  virar `PRECISA_OFFLINE`;
- `trecho` passa a ser o texto real da frase de origem, não o que o modelo escreveu: é o que aparece como citação;
- sinal sem tema (`USO_CAMERA`, `AVISO_NO_CELULAR`) só fica se a frase citada falar do assunto;
- pergunta sobre tema já resolvido (pelo texto ou por resposta anterior) sai, mesmo escrita com outras palavras;
- pergunta igual ou muito parecida com uma já respondida (ou com outra da mesma rodada) sai;
- opções "Outro"/"Não sei" saem (a interface já oferece as duas);
- `valor` das opções e `id` das perguntas viram slugs seguros, sem repetição e sem colidir com ids já respondidos;
- sinais fora do catálogo (`apps.cenario.domain.sinais`) saem;
- pergunta que ficar com menos de `MIN_OPCOES` opções sai; com `MIN_OPCOES_REAIS` basta, se o que faltou foi uma
  opção de dúvida que a tela já oferece (a tela soma "Outro" e "Não sei");
- tema que o modelo deu por resolvido, recusado aqui e sem pergunta na rodada volta em `temasAbertos`, para o front
  servir a pergunta do roteiro (o mesmo que "corrigir" um item entendido);
- no modo conversa, o texto livre das respostas (`outro`) também é lido, com as mesmas regras de citação;
- `leituraFinal` (modo conversa, depois da última rodada) só lê: nunca traz pergunta nova;
- `suficiente` vira true na última rodada permitida ou quando não sobra pergunta;
- `foraDoEscopo` (decisão do MODELO, não há filtro por palavra: o negócio do cliente é assunto válido) devolve só o
  aviso: sem perguntas, sem itens, sem resumo e com `suficiente` false, para a entrevista não terminar como se tivesse
  dado certo;
- `respostasForaDoEscopo` só aceita respostas livres (`outro`) que vieram na entrada, e essas respostas não contam: não
  fecham tema nem impedem a pergunta de voltar.

O catálogo de sinais é o contrato público (domínio puro) do módulo cenário; importá-lo não fere a regra de fronteira
(nenhum model de outro módulo é usado).
"""
from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass

from apps.cenario.domain.sinais import TEMAS, filtrar as filtrar_sinais, tema_do_sinal
from apps.ia.domain.anonimizacao import mascarar
from apps.ia.domain.texto import sem_acento

MAX_PERGUNTAS = 5
MIN_OPCOES = 3
MIN_OPCOES_REAIS = 2  # só quando a terceira saiu por ser "Não sei"/"Outro" disfarçado; o esquema exige 3 do modelo
MAX_OPCOES = 5
MAX_LACUNAS = 5
TAMANHO_SLUG = 40

# Citação precisa de ao menos 2 palavras de conteúdo, mesmo literal: "celular" sozinho aparece em qualquer lugar e não
# prova o que foi dito. 2 é o que "usam o celular" tem (citação legítima); `radicais` não conta "o", "sistema" etc.
MIN_PALAVRAS_CITACAO = 2

# Citação com outra pontuação ou um erro de digitação corrigido ainda vale: basta esta fração das palavras de conteúdo
# existir na MESMA frase, perto umas das outras. Só com `MIN_RADICAIS_CITACAO` palavras ou mais; citação curtinha precisa
# aparecer inteira. A janela é de `FATOR_JANELA_CITACAO` vezes o tamanho da citação: transcrição sem pontuação vira uma
# "frase" enorme, e sem a janela qualquer montagem de palavras soltas passaria nela.
LIMITE_CITACAO = 0.8
MIN_RADICAIS_CITACAO = 3
FATOR_JANELA_CITACAO = 2

# Limites do esquema (`trecho` 160, `entendimento` 120). Valem também depois de o pós-processamento trocar o texto.
TAMANHO_TRECHO = 160
TAMANHO_ENTENDIMENTO = 120
RETICENCIAS = '…'

# Frase que conta como o trabalho é feito agora. Na dúvida a citação cai e o assunto vira pergunta: o erro barato é
# perguntar a mais; o caro é supor o aparelho do sistema novo a partir do processo antigo (AV-ENT-07).
_FRASE = re.compile(r'(?<=[.!?;])\s+|\n+')
# "agora" e "no momento" só quando contam o jeito de agora: "agora queremos" é pedido, "no momento da entrega" é ocasião.
_PROCESSO_ATUAL = re.compile(
    r'\b(?:hoje|atualmente|por enquanto'
    r'|agora(?!\s+(?:a gente\s+|nos\s+|eu\s+)?(?:quer\w*|precis\w*|vamos|vai|gostari\w*|desej\w*|planej\w*|pensamos))'
    r'|no momento(?!\s+(?:d[aeo]s?|em que|que)\b))\b')
# Quebra de linha manual no meio da frase (.txt com linhas cortadas): a linha seguinte começa em minúscula e a anterior
# não termina a frase. Lista ("- item") e parágrafo novo (maiúscula ou linha em branco) continuam separando.
_QUEBRA_NO_MEIO = re.compile(r'(?<![.!?;:\n])[ \t]*\n[ \t]*(?=[^\W\d_])(?!\n)')
_PALAVRA = re.compile(r'[^\W_]+')

# Negação vale para a oração em que aparece. A frase inteira seria largo demais: em "o trabalho não pode parar, então
# precisa funcionar sem internet" (AV-ENT-06, citação real do modelo) o "não" é de outra oração e `PRECISA_OFFLINE` é
# legítimo. "sem" não entra: "funcionar sem internet" é pedido, não negação.
_NEGACOES = frozenset({'nao', 'nunca', 'jamais', 'nem', 'nenhum', 'nenhuma', 'ninguem', 'tampouco', 'sequer'})
_SEPARADOR_ORACAO = re.compile(r'[,;:()\u2013\u2014]| - ')
_CONECTIVOS_ORACAO = frozenset({'e', 'mas', 'porem', 'pois', 'porque', 'entao', 'contudo', 'entretanto', 'portanto',
                                'todavia'})

# Palavras que decidem um sinal. Na via aproximada, a citação pode perder uma palavra qualquer (pontuação, erro de
# digitação), menos estas: "consultam preços no celular" não pode valer por "consultam preços no balcão" (QA 5).
# Números também decidem ("até 10 pessoas" × "até 50 pessoas"). Radicais de 5 letras, como em `radicais`.
_PALAVRAS_DECISIVAS = (
    'celular celulares smartphone tablet computador computadores notebook desktop navegador aplicativo app site rua '
    'campo escritorio balcao internet offline online conexao sinal rede wifi impressora leitor balanca etiqueta '
    'scanner localizacao gps mapa camera foto diario diariamente semanal mensal noite madrugada horario sempre semana '
    'mes ano hora email arquivo planilha relatorio integracao integrar equipe clientes funcionarios sozinho externo '
    'publico pacientes alunos interno mil dezenas centenas aviso notificacao alerta nao nunca nenhum nenhuma ninguem'
)

# Sinais sem tema não têm dono: passariam junto de qualquer citação. Só ficam se a frase citada falar do assunto.
# Sinal sem tema que não estiver aqui nunca passa pelo texto (um teste confere o catálogo).
_EVIDENCIA_SINAL_SEM_TEMA: dict[str, tuple[re.Pattern, ...]] = {
    'USO_CAMERA': (re.compile(r'\b(?:cameras?|fotos?|fotografa\w*|qr ?codes?|codigos? de barras?|escane\w*)\b'),),
    'AVISO_NO_CELULAR': (re.compile(r'\b(?:avis[oa]\w*|alertas?|notifica\w*|lembretes?)\b'),
                         re.compile(r'\b(?:celular|celulares|smartphones?|telefones?|whatsapp|push)\b')),
}

# Similaridade de Jaccard entre "radicais" (5 primeiras letras) das palavras de conteúdo dos enunciados. A partir
# deste valor a pergunta é considerada repetição. Calibrado nos testes (`test_entrevista.py`): pega a mesma pergunta
# com outra ordem/flexão ("Precisa funcionar sem internet?" × "O sistema precisa funcionar sem internet?") e deixa
# passar perguntas diferentes sobre o mesmo tema ("Precisa funcionar sem internet?" × "A internet costuma cair onde
# o sistema é usado?"). Não entende sinônimos ("usar" × "utilizar"): repetição com outras palavras fica para o prompt
# e para a avaliação (AV-ENT-*).
LIMITE_REPETICAO_PERGUNTA = 0.6
TAMANHO_RADICAL = 5

# Palavras que não distinguem uma pergunta de outra. "quem", "onde", "quando" e "quantas" ficam de fora desta lista
# de propósito: são o que diferencia "Quem vai usar?" de "Onde vai usar?".
_VAZIAS_PERGUNTA = frozenset({
    'que', 'qual', 'quais', 'como', 'para', 'com', 'uma', 'umas', 'uns', 'por', 'pelo', 'pela', 'pelos', 'pelas',
    'dos', 'das', 'nos', 'nas', 'num', 'numa', 'sao', 'ser', 'sera', 'serao', 'seria', 'vai', 'vao', 'voce', 'voces',
    'seu', 'sua', 'seus', 'suas', 'tem', 'ter', 'tera', 'precisa', 'precisam', 'precisaria', 'sistema', 'solucao',
    'aplicacao', 'programa', 'mais', 'menos', 'muito', 'muita', 'isso', 'esse', 'essa', 'este', 'esta', 'algum',
    'alguma', 'alguns', 'algumas', 'deve', 'devem', 'pode', 'podem', 'costuma', 'normalmente', 'geralmente',
    'hoje', 'dia', 'ainda', 'tambem', 'sobre', 'cada', 'entre', 'vez', 'vezes', 'precisar', 'existe', 'existem',
    'haver', 'havera',
})

# Rótulos/valores de opção que a interface já oferece. Comparação exata depois de normalizar: "Outro sistema que já
# usamos" NÃO é removido (só "Outro", "Outro: qual?", "Não sei", ...).
_ROTULOS_DA_INTERFACE = frozenset({
    'outro', 'outra', 'outros', 'outras', 'outro qual', 'outra qual', 'outros quais', 'outro especifique',
    'outra especifique', 'outra opcao', 'outra resposta', 'outro caso', 'outros casos', 'outro motivo',
    'nao sei', 'nao sei dizer', 'nao sei responder', 'nao tenho certeza', 'nao sei informar', 'prefiro nao responder',
    'nenhuma das anteriores', 'nenhuma das opcoes', 'nao sabemos', 'ainda nao sabemos', 'ainda nao sabemos ao certo',
    'nao sei dizer com certeza',
    'nao sabemos ao certo',
})
_VALORES_DA_INTERFACE = frozenset({'outro', 'outra', 'outros', 'nao_sei', 'naosei', 'nao_sabe', 'nao_tenho_certeza'})


def _normalizar(texto: str) -> str:
    return ' '.join(re.findall(r'[a-z0-9]+', sem_acento((texto or '').casefold())))


def slug(texto: str, padrao: str) -> str:
    """Identificador seguro: minúsculas sem acento, [a-z0-9_], até `TAMANHO_SLUG` caracteres."""
    valor = '_'.join(_normalizar(texto).split())[:TAMANHO_SLUG].strip('_')
    return valor or padrao


def _unico(base: str, usados: set[str]) -> str:
    valor, n = base, 2
    while valor in usados:
        sufixo = f'_{n}'
        valor = base[:TAMANHO_SLUG - len(sufixo)] + sufixo
        n += 1
    usados.add(valor)
    return valor


def _radical(palavra: str) -> str | None:
    """Radical de uma palavra já normalizada, ou None se ela não for de conteúdo."""
    if len(palavra) < 3 or palavra.isdigit() or palavra in _VAZIAS_PERGUNTA:
        return None
    return palavra[:TAMANHO_RADICAL]


def radicais(texto: str) -> frozenset[str]:
    return frozenset(r for r in map(_radical, _normalizar(texto).split()) if r)


def similaridade_pergunta(a: str, b: str) -> float:
    ra, rb = radicais(a), radicais(b)
    if not ra or not rb:
        return 1.0 if _normalizar(a) == _normalizar(b) and _normalizar(a) else 0.0
    return len(ra & rb) / len(ra | rb)


def pergunta_repetida(enunciado: str, anteriores) -> str | None:
    """Primeira pergunta de `anteriores` igual ou parecida (≥ limite) com `enunciado`, senão None."""
    for anterior in anteriores:
        if similaridade_pergunta(enunciado, anterior or '') >= LIMITE_REPETICAO_PERGUNTA:
            return anterior
    return None


# A família do "não sei" (avaliação real: "Ainda não sei dizer", "Ainda não sabemos ao certo"). Um rótulo é dúvida se,
# depois do verbo, só sobram palavras de enchimento: "Não sei a senha do sistema antigo" traz "senha" e fica.
_DUVIDA = re.compile(
    r'^(?:(?:eu|nos|a gente|ainda|por enquanto|sinceramente|honestamente)\s+)*'
    r'(?:nao|nem)\s+(?:sei|sabemos|sabe|sabem|tenho|temos|definimos|decidimos|conheco|conhecemos|lembro|lembramos)'
    r'(?:\s+(?:dizer|responder|informar|opinar|avaliar|ao|certo|ainda|agora|bem|direito|exatamente|com|certeza|ate|'
    r'o|momento|por|enquanto|isso|disso|sobre|nada|definido|definida|ainda|no|na))*$')


def eh_opcao_da_interface(opcao: dict) -> bool:
    rotulo = _normalizar(opcao.get('rotulo', ''))
    return (rotulo in _ROTULOS_DA_INTERFACE or bool(_DUVIDA.match(rotulo))
            or slug(opcao.get('valor', ''), '') in _VALORES_DA_INTERFACE)


def _opcoes(brutas) -> tuple[list[dict], int]:
    """Opções aproveitáveis e quantas saíram por serem as que a tela já oferece ("Outro", "Não sei" e variações)."""
    opcoes, valores, rotulos, da_interface = [], set(), set(), 0
    for opcao in brutas or ():
        if not isinstance(opcao, dict):
            continue
        if eh_opcao_da_interface(opcao):
            da_interface += 1
            continue
        rotulo = (opcao.get('rotulo') or '').strip()
        chave_rotulo = _normalizar(rotulo)
        if not chave_rotulo or chave_rotulo in rotulos:
            continue
        rotulos.add(chave_rotulo)
        valor = _unico(slug(opcao.get('valor') or rotulo, 'opcao'), valores)
        opcoes.append({'valor': valor, 'rotulo': rotulo, 'sinais': filtrar_sinais(opcao.get('sinais'))})
    return opcoes[:MAX_OPCOES], da_interface


def _opcoes_suficientes(opcoes: list[dict], da_interface: int) -> bool:
    return len(opcoes) >= MIN_OPCOES or (bool(da_interface) and len(opcoes) >= MIN_OPCOES_REAIS)


def texto_da_demanda(entrada: dict) -> str:
    """Tudo que o cliente escreveu na demanda. Cada campo é um parágrafo: o nome não começa a frase da descrição."""
    demanda = entrada.get('demanda') or {}
    return '\n\n'.join([demanda.get('nome') or '', demanda.get('descricao') or '', *(demanda.get('necessidade') or ())])


def textos_de_leitura(entrada: dict, fora_do_escopo=()) -> str:
    """O que pode servir de citação: a demanda e o texto livre (`outro`) das respostas, menos o fora do escopo.

    O rótulo de uma opção escolhida nunca entra: ele foi escrito pela IA, não pelo cliente.
    """
    livres = [r['outro'] for r in entrada.get('respostas') or () if isinstance(r, dict)
              and isinstance(r.get('outro'), str) and r['outro'].strip() and r.get('id') not in set(fora_do_escopo)]
    return '\n\n'.join([texto_da_demanda(entrada), *livres])


def fala_do_processo_atual(frase: str) -> bool:
    """A frase conta como o trabalho é feito agora ("hoje", "atualmente", "agora", "no momento", "por enquanto")?"""
    return bool(_PROCESSO_ATUAL.search(_normalizar(frase)))


def _palavras_com_posicao(texto: str) -> list[tuple[str, int, int]]:
    """(palavra normalizada, início, fim) de cada palavra, para voltar da comparação ao texto original."""
    return [(parte, m.start(), m.end()) for m in _PALAVRA.finditer(unicodedata.normalize('NFC', texto))
            for parte in _normalizar(m.group()).split()]


@dataclass(frozen=True)
class _Frase:
    """Frase original (em NFC e com espaços simples) e suas palavras normalizadas, na ordem."""
    texto: str
    palavras: tuple[str, ...]
    posicoes: tuple[tuple[int, int], ...]
    oracoes: tuple[int, ...]  # número da oração de cada palavra


def _frase(texto: str) -> _Frase:
    achadas = _palavras_com_posicao(texto)
    oracoes, atual, fim_anterior = [], 0, 0
    for palavra, inicio, fim in achadas:
        # Conectivo só como palavra solta: o "e" de "e-mail" não começa oração.
        conectivo = (palavra in _CONECTIVOS_ORACAO and texto[fim_anterior:inicio].isspace()
                     and (fim == len(texto) or texto[fim].isspace()))
        if oracoes and (conectivo or _SEPARADOR_ORACAO.search(texto[fim_anterior:inicio])):
            atual += 1
        oracoes.append(atual)
        fim_anterior = fim
    return _Frase(texto, tuple(a[0] for a in achadas), tuple(a[1:] for a in achadas), tuple(oracoes))


def _juntar_linhas_cortadas(texto: str) -> str:
    return _QUEBRA_NO_MEIO.sub(lambda m: ' ' if texto[m.end()].islower() else m.group(), texto)


def _frases(texto: str) -> list[_Frase]:
    texto = _juntar_linhas_cortadas(texto)
    frases = (_frase(' '.join(unicodedata.normalize('NFC', parte).split())) for parte in _FRASE.split(texto))
    return [f for f in frases if f.palavras]


def _em_palavras(texto: str, inicio: int, fim: int) -> str:
    """`texto[inicio:fim]` sem cortar palavra ao meio, com reticências onde houve corte.

    Cortar só em espaço importa para a privacidade: um dado pessoal cortado fica com palavras inteiras, e `mascarar`
    reconhece cada palavra do valor original.
    """
    if inicio > 0 and texto[inicio - 1] != ' ':
        espaco = texto.find(' ', inicio, fim)
        inicio = espaco + 1 if espaco >= 0 else inicio
    if fim < len(texto) and texto[fim] != ' ':
        espaco = texto.rfind(' ', inicio, fim)
        fim = espaco if espaco > inicio else fim
    return f'{RETICENCIAS if inicio > 0 else ""}{texto[inicio:fim].strip()}{RETICENCIAS if fim < len(texto) else ""}'


@dataclass(frozen=True)
class _Origem:
    """Onde uma citação está: a frase e as palavras casadas (`primeira` até `fim`, exclusivo)."""
    frase: _Frase
    primeira: int
    fim: int

    @property
    def normalizada(self) -> str:
        return ' '.join(self.frase.palavras)

    @property
    def processo_atual(self) -> bool:
        return fala_do_processo_atual(self.normalizada)

    @property
    def negada(self) -> bool:
        """Toda oração citada tem negação. Citação de frase mista (uma oração negada, outra não) não conta."""
        negadas = {o for p, o in zip(self.frase.palavras, self.frase.oracoes) if p in _NEGACOES}
        return set(self.frase.oracoes[self.primeira:self.fim]) <= negadas

    def recorte(self, limite: int = TAMANHO_TRECHO) -> str:
        """A frase; se não couber, a janela em volta da citação (o início pode nem conter o que foi citado)."""
        texto = self.frase.texto
        if len(texto) <= limite:
            return texto
        inicio, fim = self.frase.posicoes[self.primeira][0], self.frase.posicoes[self.fim - 1][1]
        espaco = limite - 2 * len(RETICENCIAS)
        comeco = min(max(0, inicio - max(0, espaco - (fim - inicio)) // 2), len(texto) - espaco)
        return _em_palavras(texto, comeco, comeco + espaco)


def _literal(citadas: list[str], frase: _Frase) -> _Origem | None:
    """A citação aparece inteira e em sequência, com limite de palavra ("a" não vale por estar dentro de "padaria")."""
    corrido = f' {" ".join(frase.palavras)} '
    posicao = corrido.find(f' {" ".join(citadas)} ')
    if posicao < 0:
        return None
    primeira = corrido.count(' ', 0, posicao + 1) - 1
    return _Origem(frase, primeira, primeira + len(citadas))


_RADICAIS_DECISIVOS = frozenset(p[:TAMANHO_RADICAL] for p in _PALAVRAS_DECISIVAS.split())


def _aproximada(citadas: list[str], procurados: frozenset[str], largura: int, frase: _Frase) -> _Origem | None:
    """Janela de até `largura` palavras da frase com a fração mínima dos radicais citados.

    A tolerância nunca cobre palavra decisiva nem número: se a citação tem e a frase não, a citação não é desta frase.
    """
    radicais_da_frase = {r for r in map(_radical, frase.palavras) if r}
    if (procurados - radicais_da_frase) & _RADICAIS_DECISIVOS:
        return None
    if {p for p in citadas if p.isdigit()} - {p for p in frase.palavras if p.isdigit()}:
        return None
    achados = [(i, r) for i, p in enumerate(frase.palavras) if (r := _radical(p)) in procurados]
    na_janela: dict[str, int] = {}
    esquerda = 0
    for i, radical in achados:
        na_janela[radical] = na_janela.get(radical, 0) + 1
        while i - achados[esquerda][0] >= largura:
            saindo = achados[esquerda][1]
            na_janela[saindo] -= 1
            if not na_janela[saindo]:
                del na_janela[saindo]
            esquerda += 1
        if len(na_janela) / len(procurados) >= LIMITE_CITACAO:
            return _Origem(frase, achados[esquerda][0], i + 1)
    return None


def _origens(trecho: str, frases: list[_Frase]) -> list[_Origem]:
    """Todas as frases de onde o `trecho` pode ter saído: as literais ou, sem nenhuma, as aproximadas.

    Todas, não só a primeira: a mesma citação pode vir de uma frase sobre hoje e de outra sobre o sistema novo, e quem
    usa o resultado precisa olhar as duas para decidir na dúvida.
    """
    citadas = [p for p, _, _ in _palavras_com_posicao(trecho)]
    procurados = frozenset(r for r in map(_radical, citadas) if r)
    if len(procurados) < MIN_PALAVRAS_CITACAO:
        return []
    literais = [o for o in (_literal(citadas, f) for f in frases) if o]
    if literais or len(procurados) < MIN_RADICAIS_CITACAO:
        return literais
    largura = FATOR_JANELA_CITACAO * len(citadas)
    return [o for o in (_aproximada(citadas, procurados, largura, f) for f in frases) if o]


def citacao_no_texto(trecho: str, texto: str) -> bool:
    """O `trecho` saiu de uma frase do `texto`? Literal com limite de palavra ou, se longo, quase igual, na mesma frase."""
    return bool(_origens(trecho, _frases(texto)))


def citacao_do_processo_atual(trecho: str, texto: str) -> bool:
    """A frase do `texto` de onde o `trecho` saiu fala de como é feito hoje? (o trecho pode ter cortado o "hoje")."""
    return any(o.processo_atual for o in _origens(trecho, _frases(texto)))


def _sinal_sustentado(sinal: str, tema: str, frase: str) -> bool:
    """O sinal pode acompanhar um item deste tema citando esta frase (normalizada)?"""
    dono = tema_do_sinal(sinal)
    if dono is not None:
        return dono == tema
    evidencias = _EVIDENCIA_SINAL_SEM_TEMA.get(sinal)
    return bool(evidencias) and all(p.search(frase) for p in evidencias)


def _temas_respondidos(respondidas: list[dict]) -> set[str]:
    """Temas fechados por resposta concreta. "Não sei" e "Outro" sozinho não fecham: a IA ainda pode aprofundar."""
    temas: set[str] = set()
    for r in respondidas:
        if not r.get('respostas'):
            continue
        if r.get('id') in TEMAS:  # pergunta do roteiro: o id já é o tema (vale também para resposta "não", sem sinal)
            temas.add(r['id'])
        temas.update(t for t in map(tema_do_sinal, filtrar_sinais(r.get('sinais'))) if t)
    return temas


# Sinais cujo sentido já é negativo: a frase que os sustenta costuma ter "não", "ninguém", "nunca".
_SINAIS_DE_NEGACAO = frozenset({'SEM_OPERADOR', 'SEM_PERIFERICOS', 'INTERNET_DISPONIVEL'})

# Temas em que a negação É a resposta (decisão do orquestrador, 2026-11-06): "não conversa com nenhum outro sistema"
# resolve `integracao`. Nos demais, a negação só diz o que NÃO é: "o sistema nunca vai ser usado no celular" não diz
# onde será usado; o item sai e o tema vira pergunta, salvo os `_SINAIS_DE_NEGACAO` ("ninguém precisa operar").
_TEMAS_RESOLVIDOS_POR_NEGACAO = frozenset({'internet', 'integracao', 'perifericos', 'localizacao'})


def _esclarecidos(texto: str, brutos, fechados: set[str]) -> tuple[list[dict], list[str]]:
    """Um item por tema do catálogo, com citação conferida, e os temas que o modelo deu por resolvidos e saíram aqui.

    Tema já respondido fica de fora: a resposta vale mais. Sinal de outro tema sai do item: quem responde por ele é o
    item daquele tema, com a citação dele. O `trecho` gravado é o da frase de origem.
    """
    frases = _frases(texto)
    itens: list[dict] = []
    recusados: list[str] = []
    vistos = set(fechados)
    for bruto in brutos or ():
        tema = bruto.get('tema') if isinstance(bruto, dict) else None
        trecho = (bruto.get('trecho') or '').strip() if tema else ''
        entendimento = (bruto.get('entendimento') or '').strip() if tema else ''
        if tema not in TEMAS or tema in vistos:
            continue
        origens = _origens(trecho, frases) if entendimento else []
        if not origens or any(o.processo_atual for o in origens):
            recusados.append(tema)
            continue
        origem = origens[0]
        sinais = [s for s in filtrar_sinais(bruto.get('sinais')) if _sinal_sustentado(s, tema, origem.normalizada)]
        if any(o.negada for o in origens):
            sinais = [s for s in sinais if s in _SINAIS_DE_NEGACAO]
            if not sinais and tema not in _TEMAS_RESOLVIDOS_POR_NEGACAO:
                recusados.append(tema)
                continue
        vistos.add(tema)
        itens.append({'tema': tema, 'entendimento': entendimento, 'trecho': origem.recorte(), 'sinais': sinais})
    return itens, list(dict.fromkeys(t for t in recusados if t not in vistos))


def _caber(texto: str, limite: int) -> str:
    return texto if len(texto) <= limite else _em_palavras(texto, 0, limite - len(RETICENCIAS))


def mascarar_esclarecidos(dados: dict, valores) -> dict:
    """Esconde os `valores` (dados pessoais originais) em `jaEsclarecido`. Não altera `dados`.

    Roda depois de `ajustar_entrevista`: `trecho` e `entendimento` são impressos como citação no relatório, e o texto
    original do cliente já fica guardado na plataforma.
    """
    if not valores:
        return dados
    itens = [{**e, 'trecho': _caber(mascarar(e['trecho'], valores), TAMANHO_TRECHO),
              'entendimento': _caber(mascarar(e['entendimento'], valores), TAMANHO_ENTENDIMENTO)}
             for e in dados.get('jaEsclarecido') or ()]
    return {**dados, 'jaEsclarecido': itens}


def _respostas_fora_do_escopo(respondidas: list[dict], marcadas) -> list[str]:
    """Ids apontados pelo modelo que são mesmo de resposta livre desta entrada. Ele não invalida resposta por opção."""
    ids = {i for i in marcadas or () if isinstance(i, str)}
    return list(dict.fromkeys(r['id'] for r in respondidas
                              if r.get('id') in ids and (r.get('outro') or '').strip()))


# Campos que só o pós-processamento escreve: não estão no esquema do prompt (o modelo não os produz).
CAMPOS_DO_SISTEMA = ('temasAbertos',)


def sem_campos_do_sistema(dados):
    if not isinstance(dados, dict):
        return dados
    return {k: v for k, v in dados.items() if k not in CAMPOS_DO_SISTEMA}


def _sobre_tema_fechado(opcoes: list[dict], fechados: set[str]) -> bool:
    """As opções só levam a temas já resolvidos. Pergunta sem sinal (prioridade 2) não tem tema e nunca sai por aqui."""
    temas = {t for opcao in opcoes for t in map(tema_do_sinal, opcao['sinais']) if t}
    return bool(temas) and temas <= fechados


def ajustar_entrevista(entrada: dict, dados: dict) -> dict:
    """Aplica as regras acima. Não altera `dados` (devolve um dicionário novo)."""
    respondidas = [r for r in entrada.get('respostas') or () if isinstance(r, dict)]
    fora_do_escopo = _respostas_fora_do_escopo(respondidas, dados.get('respostasForaDoEscopo'))
    if dados.get('foraDoEscopo') is True:
        return {'foraDoEscopo': True, 'respostasForaDoEscopo': fora_do_escopo, 'temasAbertos': [], 'jaEsclarecido': [],
                'perguntas': [], 'suficiente': False, 'resumo': '', 'lacunas': []}

    respondidas = [r for r in respondidas if r.get('id') not in fora_do_escopo]
    enunciados = [r.get('pergunta', '') for r in respondidas]
    ids_usados = {slug(r['id'], '') for r in respondidas if r.get('id')} - {''}
    respondidos = _temas_respondidos(respondidas)
    esclarecidos, recusados = _esclarecidos(textos_de_leitura(entrada, fora_do_escopo), dados.get('jaEsclarecido'),
                                            respondidos)
    fechados = respondidos | {e['tema'] for e in esclarecidos}
    leitura_final = entrada.get('leituraFinal') is True

    perguntas: list[dict] = []
    for bruta in () if leitura_final else dados.get('perguntas') or ():
        if len(perguntas) >= MAX_PERGUNTAS:
            break
        enunciado = (bruta.get('enunciado') or '').strip()
        if not enunciado or pergunta_repetida(enunciado, enunciados):
            continue
        opcoes, da_interface = _opcoes(bruta.get('opcoes'))
        if not _opcoes_suficientes(opcoes, da_interface) or _sobre_tema_fechado(opcoes, fechados):
            continue
        enunciados.append(enunciado)  # também evita duas perguntas parecidas na mesma rodada
        perguntas.append({
            'id': _unico(slug(bruta.get('id') or enunciado, 'pergunta'), ids_usados),
            'enunciado': enunciado,
            'ajuda': (bruta.get('ajuda') or '').strip(),
            'multipla': bool(bruta.get('multipla')),
            'opcoes': opcoes,
        })

    rodada = entrada.get('rodada') or 1
    maxima = entrada.get('rodadaMaxima')  # posto pelo serializer; sem ele, não força
    ultima = bool(maxima) and rodada >= maxima
    lacunas = list(dict.fromkeys(t.strip() for t in dados.get('lacunas') or () if isinstance(t, str) and t.strip()))
    # Tema recusado não some: se nenhuma pergunta da rodada o cobre, o front serve a do roteiro (QA 7).
    cobertos = fechados | {t for p in perguntas for o in p['opcoes'] for t in map(tema_do_sinal, o['sinais']) if t}
    temas_abertos = [t for t in recusados if t not in cobertos]
    return {
        'foraDoEscopo': False,
        'respostasForaDoEscopo': fora_do_escopo,
        'temasAbertos': temas_abertos,
        'jaEsclarecido': esclarecidos,
        'perguntas': perguntas,
        'suficiente': (bool(dados.get('suficiente')) or ultima or not perguntas) and not temas_abertos,
        'resumo': (dados.get('resumo') or '').strip(),
        'lacunas': lacunas[:MAX_LACUNAS],
    }
