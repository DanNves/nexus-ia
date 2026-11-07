from django.test import TestCase
from django.urls import reverse
from rest_framework import status
from rest_framework.test import APITestCase

from apps.contas.domain.perfis import Perfil
from apps.contas.tests.test_usuarios_api import criar
from apps.core.excecoes import ErroNegocio
from apps.core.models import EventoAuditoria
from apps.planejamento.models import Metodologia
from apps.planejamento.services import metodologias

ID_INEXISTENTE = '00000000-0000-0000-0000-000000000000'


class MigracaoDeDadosTests(TestCase):
    def test_semeia_scrum_kanban_e_cascata(self):
        self.assertEqual(sorted(Metodologia.objects.values_list('nome', flat=True)), ['Cascata', 'Kanban', 'Scrum'])
        self.assertTrue(all(m.ativa and m.descricao for m in Metodologia.objects.all()))

    def test_nome_semeado_conta_na_unicidade(self):
        self.assertTrue(Metodologia.nome_em_uso('SCRUM'))


class ServicoTests(TestCase):
    def setUp(self):
        self.admin = criar('admin1', Perfil.EQUIPE, admin=True)

    def test_criar_audita(self):
        nova = metodologias.criar(ator=self.admin, nome='XP', descricao='')
        self.assertTrue(EventoAuditoria.objects.filter(acao='METODOLOGIA_CRIADA', entidade_id=str(nova.pk), ator=self.admin).exists())

    def test_nome_repetido(self):
        for repetido in ('scrum', 'SCRUM', ' Scrum '):
            with self.assertRaises(ErroNegocio) as ctx:
                metodologias.criar(ator=self.admin, nome=repetido, descricao='')
            self.assertEqual(ctx.exception.status, 400)
            self.assertIn('nome', ctx.exception.campos)

    def test_nome_com_acento_em_outra_capitalizacao(self):
        metodologias.criar(ator=self.admin, nome='Híbrida', descricao='')
        with self.assertRaises(ErroNegocio):
            metodologias.criar(ator=self.admin, nome='HÍBRIDA', descricao='')

    def test_listar_so_ativas_por_padrao(self):
        kanban = Metodologia.objects.get(nome='Kanban')
        metodologias.alterar(ator=self.admin, metodologia=kanban, dados={'ativa': False})
        self.assertEqual([m.nome for m in metodologias.listar()], ['Cascata', 'Scrum'])
        self.assertEqual([m.nome for m in metodologias.listar(todas=True)], ['Cascata', 'Scrum', 'Kanban'])

    def test_alterar_audita_de_para_e_desativar_tem_acao_propria(self):
        scrum = Metodologia.objects.get(nome='Scrum')
        metodologias.alterar(ator=self.admin, metodologia=scrum, dados={'descricao': 'Sprints'})
        metodologias.alterar(ator=self.admin, metodologia=scrum, dados={'ativa': False})
        metodologias.alterar(ator=self.admin, metodologia=scrum, dados={'ativa': True})
        acoes = set(EventoAuditoria.objects.filter(entidade_id=str(scrum.pk)).values_list('acao', flat=True))
        self.assertEqual(acoes, {'METODOLOGIA_ALTERADA', 'METODOLOGIA_DESATIVADA', 'METODOLOGIA_REATIVADA'})
        evento = EventoAuditoria.objects.get(acao='METODOLOGIA_DESATIVADA', entidade_id=str(scrum.pk))
        self.assertEqual(evento.dados['ativa'], {'de': True, 'para': False})

    def test_sem_mudanca_nao_audita(self):
        scrum = Metodologia.objects.get(nome='Scrum')
        metodologias.alterar(ator=self.admin, metodologia=scrum, dados={'nome': 'Scrum'})
        self.assertFalse(EventoAuditoria.objects.filter(entidade_id=str(scrum.pk)).exists())


class ApiTests(APITestCase):
    def setUp(self):
        self.admin = criar('admin1', Perfil.EQUIPE, admin=True)
        self.equipe = criar('joana', Perfil.EQUIPE)
        self.cliente = criar('marina', Perfil.CLIENTE)
        self.lista = reverse('metodologias')
        self.scrum = Metodologia.objects.get(nome='Scrum')
        self.detalhe = reverse('metodologia', args=[self.scrum.pk])

    def entrar(self, usuario):
        self.client.force_authenticate(usuario)

    def test_sem_login_recebe_401(self):
        for resp in (self.client.get(self.lista), self.client.post(self.lista, {'nome': 'XP'}, format='json'),
                     self.client.patch(self.detalhe, {'nome': 'X'}, format='json')):
            self.assertEqual(resp.status_code, status.HTTP_401_UNAUTHORIZED)

    def test_solicitante_recebe_403(self):
        self.entrar(self.cliente)
        for resp in (self.client.get(self.lista), self.client.post(self.lista, {'nome': 'XP'}, format='json'),
                     self.client.patch(self.detalhe, {'nome': 'X'}, format='json')):
            self.assertEqual(resp.status_code, status.HTTP_403_FORBIDDEN)

    def test_equipe_sem_admin_consulta_mas_nao_grava(self):
        self.entrar(self.equipe)
        self.assertEqual(self.client.get(self.lista).status_code, status.HTTP_200_OK)
        self.assertEqual(self.client.post(self.lista, {'nome': 'XP'}, format='json').status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(self.client.patch(self.detalhe, {'nome': 'X'}, format='json').status_code, status.HTTP_403_FORBIDDEN)
        self.assertFalse(Metodologia.objects.filter(nome='XP').exists())

    def test_todas_so_para_admin(self):
        self.scrum.ativa = False
        self.scrum.save()
        self.entrar(self.equipe)
        self.assertEqual(self.client.get(self.lista, {'todas': '1'}).status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual([m['nome'] for m in self.client.get(self.lista).data], ['Cascata', 'Kanban'])
        self.entrar(self.admin)
        self.assertEqual(len(self.client.get(self.lista, {'todas': '1'}).data), 3)
        self.assertEqual(len(self.client.get(self.lista).data), 2)

    def test_formato_do_contrato(self):
        self.entrar(self.equipe)
        self.assertEqual(set(self.client.get(self.lista).json()[0]), {'id', 'nome', 'descricao', 'ativa'})

    def test_criar(self):
        self.entrar(self.admin)
        resp = self.client.post(self.lista, {'nome': 'XP', 'descricao': 'Programação em par'}, format='json')
        self.assertEqual(resp.status_code, status.HTTP_201_CREATED)
        self.assertEqual((resp.data['nome'], resp.data['descricao'], resp.data['ativa']), ('XP', 'Programação em par', True))

    def test_descricao_e_opcional_e_nome_obrigatorio(self):
        self.entrar(self.admin)
        self.assertEqual(self.client.post(self.lista, {'nome': 'XP'}, format='json').data['descricao'], '')
        resp = self.client.post(self.lista, {}, format='json')
        self.assertEqual(resp.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(resp.data['campos']['nome'], ['Informe o nome da metodologia.'])

    def test_nome_repetido_com_outra_capitalizacao(self):
        self.entrar(self.admin)
        resp = self.client.post(self.lista, {'nome': 'sCrUm'}, format='json')
        self.assertEqual(resp.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(resp.data['campos']['nome'], ['Já existe uma metodologia com este nome.'])

    def test_patch_parcial(self):
        self.entrar(self.admin)
        resp = self.client.patch(self.detalhe, {'descricao': 'Sprints quinzenais'}, format='json')
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.assertEqual((resp.data['nome'], resp.data['descricao']), ('Scrum', 'Sprints quinzenais'))

    def test_patch_nome_de_outra(self):
        self.entrar(self.admin)
        resp = self.client.patch(self.detalhe, {'nome': 'KANBAN'}, format='json')
        self.assertEqual(resp.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn('nome', resp.data['campos'])

    def test_desativar(self):
        self.entrar(self.admin)
        resp = self.client.patch(self.detalhe, {'ativa': False}, format='json')
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.assertFalse(resp.data['ativa'])
        self.assertNotIn('Scrum', [m['nome'] for m in self.client.get(self.lista).data])

    def test_inexistente_404(self):
        self.entrar(self.admin)
        url = reverse('metodologia', args=[ID_INEXISTENTE])
        self.assertEqual(self.client.patch(url, {'nome': 'X'}, format='json').status_code, status.HTTP_404_NOT_FOUND)

    def test_nao_existe_rota_de_apagar(self):
        self.entrar(self.admin)
        self.assertEqual(self.client.delete(self.detalhe).status_code, status.HTTP_405_METHOD_NOT_ALLOWED)
        self.assertTrue(Metodologia.objects.filter(pk=self.scrum.pk).exists())


class AdminDjangoTests(TestCase):
    def test_lista_e_nao_apaga(self):
        raiz = criar('raiz', Perfil.EQUIPE, admin=True, is_superuser=True)
        self.client.force_login(raiz)
        scrum = Metodologia.objects.get(nome='Scrum')
        self.assertEqual(self.client.get(reverse('admin:planejamento_metodologia_changelist')).status_code, status.HTTP_200_OK)
        self.assertEqual(self.client.get(reverse('admin:planejamento_metodologia_delete', args=[scrum.pk])).status_code,
                         status.HTTP_403_FORBIDDEN)
