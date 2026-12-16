"""Chave de unicidade de nomes de catálogo (equipe, metodologia). Sem dependência de Django."""
import unicodedata


def chave_de_nome(nome: str) -> str:
    """Mesma chave para nomes que só diferem em maiúsculas, espaços ou forma do acento.

    Fica em Python porque, no SQLite, LOWER e iexact só tratam ASCII: "INTEGRAÇÃO" e "integração"
    seriam nomes diferentes. Gravar a chave pronta funciona igual em qualquer banco.
    """
    return unicodedata.normalize('NFC', ' '.join(nome.split()).casefold())
