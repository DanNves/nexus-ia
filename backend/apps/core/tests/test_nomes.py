from unittest import TestCase

from apps.core.domain.nomes import chave_de_nome


class ChaveDeNomeTests(TestCase):
    def test_ignora_maiusculas_mesmo_com_acento(self):
        self.assertEqual(chave_de_nome('INTEGRAÇÃO'), chave_de_nome('integração'))

    def test_ignora_espacos_sobrando(self):
        self.assertEqual(chave_de_nome('  Time   Fiscal '), 'time fiscal')

    def test_mesmo_acento_em_forma_composta_ou_separada(self):
        self.assertEqual(chave_de_nome('Gestão'), chave_de_nome('Gestão'))

    def test_acento_diferente_e_outro_nome(self):
        self.assertNotEqual(chave_de_nome('Gestão'), chave_de_nome('Gestao'))
