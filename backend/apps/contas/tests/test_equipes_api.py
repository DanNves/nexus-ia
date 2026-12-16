from django.contrib.auth import get_user_model
from django.urls import reverse
from rest_framework import status
from rest_framework.test import APITestCase

from apps.contas.domain.perfis import Funcao, Perfil
from apps.contas.models import Equipe
from apps.contas.services import equipes
from apps.contas.tests.test_usuarios_api import SENHA, criar
from apps.core.models import EventoAuditoria

Usuario = get_user_model()
ID_INEXISTENTE = '00000000-0000-0000-0000-000000000000'


class BaseApi(APITestCase):
    def setUp(self):
        self.admin = criar('admin1', Perfil.EQUIPE, admin=True, nome='Ana Ribeiro')
        self.equipe_sem_admin = criar('joana', Perfil.EQUIPE)
        self.cliente = criar('marina', Perfil.CLIENTE)
        self.lider = criar('lider1', Perfil.EQUIPE, funcao=Funcao.LIDER, nome='Rafael Lima')
        self.lider2 = criar('lider2', Perfil.EQUIPE, funcao=Funcao.LIDER, nome='Bruna Dias')
        self.dev = criar('dev1', Perfil.EQUIPE, funcao=Funcao.DEV, nome='Júlia Santos')
        self.lista = reverse('equipes')

    def entrar(self, usuario):
        self.client.force_authenticate(usuario)

    def corpo(self, **extra):
        dados = {'nome': 'Portal', 'descricao': 'Time do portal', 'lideres': [str(self.lider.pk)], 'devs': [str(self.dev.pk)]}
        dados.update(extra)
        return dados

    def nova(self, **extra):
        dados = {'nome': 'Portal', 'descricao': '', 'lideres': [self.lider.pk], 'devs': [self.dev.pk], **extra}
        return equipes.criar(ator=self.admin, **dados)


class PermissaoEquipesTests(BaseApi):
    def setUp(self):
        super().setUp()
        self.equipe = self.nova()
        self.detalhe = reverse('equipe', args=[self.equipe.pk])
        self.devs = reverse('devs')

    def test_sem_login_recebe_401(self):
        for resp in (self.client.get(self.lista), self.client.post(self.lista, self.corpo(), format='json'),
                     self.client.get(self.detalhe), self.client.patch(self.detalhe, {}, format='json'),
                     self.client.get(self.devs)):
            self.assertEqual(resp.status_code, status.HTTP_401_UNAUTHORIZED)

    def test_solicitante_recebe_403_em_tudo(self):
        self.entrar(self.cliente)
        for resp in (self.client.get(self.lista), self.client.post(self.lista, self.corpo(nome='Outra'), format='json'),
                     self.client.get(self.detalhe), self.client.patch(self.detalhe, {'nome': 'X'}, format='json'),
                     self.client.get(self.devs)):
            self.assertEqual(resp.status_code, status.HTTP_403_FORBIDDEN)
        self.equipe.refresh_from_db()
        self.assertEqual(self.equipe.nome, 'Portal')

    def test_solicitante_marcado_como_staff_nao_vira_admin(self):
        self.cliente.is_staff = True
        self.cliente.save()
        self.entrar(self.cliente)
        self.assertEqual(self.client.post(self.lista, self.corpo(nome='Outra'), format='json').status_code, status.HTTP_403_FORBIDDEN)

    def test_equipe_sem_admin_consulta_mas_nao_grava(self):
        for pessoa in (self.equipe_sem_admin, self.lider):  # líder não é administrador
            self.entrar(pessoa)
            self.assertEqual(self.client.get(self.lista).status_code, status.HTTP_200_OK)
            self.assertEqual(self.client.get(self.detalhe).status_code, status.HTTP_200_OK)
            self.assertEqual(self.client.get(self.devs).status_code, status.HTTP_200_OK)
            self.assertEqual(self.client.post(self.lista, self.corpo(nome='Outra'), format='json').status_code, status.HTTP_403_FORBIDDEN)
            self.assertEqual(self.client.patch(self.detalhe, {'nome': 'X'}, format='json').status_code, status.HTTP_403_FORBIDDEN)


class ListarEquipesTests(BaseApi):
    def test_formato_do_contrato(self):
        equipe = self.nova(descricao='Time do portal')
        self.entrar(self.equipe_sem_admin)
        resp = self.client.get(self.lista)
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        item = resp.json()[0]
        self.assertEqual(set(item), {'id', 'nome', 'descricao', 'ativa', 'lideres', 'devs', 'criadaEm'})
        self.assertEqual(item['id'], str(equipe.pk))
        self.assertEqual(item['lideres'], [{'id': str(self.lider.pk), 'nome': 'Rafael Lima'}])
        self.assertEqual(item['devs'], [{'id': str(self.dev.pk), 'nome': 'Júlia Santos'}])

    def test_inativas_vem_depois(self):
        inativa = self.nova(nome='Antiga')
        equipes.alterar(ator=self.admin, equipe=inativa, dados={'ativa': False})
        self.nova(nome='Zebra')
        self.entrar(self.admin)
        self.assertEqual([e['nome'] for e in self.client.get(self.lista).data], ['Zebra', 'Antiga'])

    def test_sem_n_mais_1(self):
        self.nova(nome='A')
        self.entrar(self.admin)
        with self.assertNumQueries(3):  # equipes + líderes + devs
            self.client.get(self.lista)
        for nome in ('B', 'C', 'D'):
            self.nova(nome=nome)
        with self.assertNumQueries(3):
            self.client.get(self.lista)

    def test_inexistente_404(self):
        self.entrar(self.admin)
        self.assertEqual(self.client.get(reverse('equipe', args=[ID_INEXISTENTE])).status_code, status.HTTP_404_NOT_FOUND)
        self.assertEqual(self.client.patch(reverse('equipe', args=[ID_INEXISTENTE]), {'nome': 'X'}, format='json').status_code,
                         status.HTTP_404_NOT_FOUND)


class CriarEquipeApiTests(BaseApi):
    def setUp(self):
        super().setUp()
        self.entrar(self.admin)

    def test_cria_e_audita(self):
        resp = self.client.post(self.lista, self.corpo(), format='json')
        self.assertEqual(resp.status_code, status.HTTP_201_CREATED)
        self.assertEqual(resp.data['nome'], 'Portal')
        self.assertTrue(resp.data['ativa'])
        self.assertEqual([p['nome'] for p in resp.data['lideres']], ['Rafael Lima'])
        self.assertTrue(EventoAuditoria.objects.filter(acao='EQUIPE_CRIADA', entidade_id=str(resp.data['id']), ator=self.admin).exists())

    def test_devs_e_descricao_sao_opcionais(self):
        resp = self.client.post(self.lista, {'nome': 'Portal', 'lideres': [str(self.lider.pk)]}, format='json')
        self.assertEqual(resp.status_code, status.HTTP_201_CREATED)
        self.assertEqual((resp.data['devs'], resp.data['descricao']), ([], ''))

    def test_campos_obrigatorios(self):
        resp = self.client.post(self.lista, {}, format='json')
        self.assertEqual(resp.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(set(resp.data['campos']), {'nome', 'lideres'})
        self.assertTrue(all(resp.data['campos'].values()))

    def test_lista_de_lideres_vazia(self):
        resp = self.client.post(self.lista, self.corpo(lideres=[]), format='json')
        self.assertEqual(resp.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(resp.data['campos']['lideres'], ['Escolha pelo menos um líder.'])

    def test_id_mal_formado_traz_mensagem_no_campo(self):
        """Erro por índice do ListField chegaria ao front como lista vazia."""
        for valor in (['abc'], 'abc', [1], [{'id': 'x'}], {'id': 'x'}):
            resp = self.client.post(self.lista, self.corpo(lideres=valor), format='json')
            self.assertEqual(resp.status_code, status.HTTP_400_BAD_REQUEST, valor)
            self.assertTrue(resp.data['campos']['lideres'], valor)

    def test_lideres_e_devs_com_funcao_errada(self):
        resp = self.client.post(self.lista, self.corpo(lideres=[str(self.dev.pk)], devs=[str(self.lider.pk)]), format='json')
        self.assertEqual(resp.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(set(resp.data['campos']), {'lideres', 'devs'})

    def test_id_repetido_conta_uma_vez(self):
        resp = self.client.post(self.lista, self.corpo(lideres=[str(self.lider.pk)] * 2), format='json')
        self.assertEqual(resp.status_code, status.HTTP_201_CREATED)
        self.assertEqual(len(resp.data['lideres']), 1)

    def test_nome_repetido_com_outra_capitalizacao(self):
        self.client.post(self.lista, self.corpo(nome='Integração'), format='json')
        for repetido in ('integração', 'INTEGRAÇÃO'):
            resp = self.client.post(self.lista, self.corpo(nome=repetido), format='json')
            self.assertEqual(resp.status_code, status.HTTP_400_BAD_REQUEST, repetido)
            self.assertIn('nome', resp.data['campos'])
        self.assertEqual(Equipe.objects.count(), 1)

    def test_nome_em_branco(self):
        resp = self.client.post(self.lista, self.corpo(nome='   '), format='json')
        self.assertEqual(resp.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(resp.data['campos']['nome'], ['Informe o nome da equipe.'])


class AlterarEquipeApiTests(BaseApi):
    def setUp(self):
        super().setUp()
        self.equipe = self.nova()
        self.url = reverse('equipe', args=[self.equipe.pk])
        self.entrar(self.admin)

    def test_parcial_mantem_o_que_nao_veio(self):
        resp = self.client.patch(self.url, {'descricao': 'Novo texto'}, format='json')
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.assertEqual(resp.data['descricao'], 'Novo texto')
        self.assertEqual(resp.data['nome'], 'Portal')
        self.assertEqual(len(resp.data['lideres']), 1)

    def test_listas_substituem(self):
        resp = self.client.patch(self.url, {'lideres': [str(self.lider2.pk)], 'devs': []}, format='json')
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.assertEqual([p['nome'] for p in resp.data['lideres']], ['Bruna Dias'])
        self.assertEqual(resp.data['devs'], [])

    def test_nao_fica_sem_lider(self):
        resp = self.client.patch(self.url, {'lideres': []}, format='json')
        self.assertEqual(resp.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn('lideres', resp.data['campos'])

    def test_desativar_grava_auditoria_e_mantem_o_registro(self):
        resp = self.client.patch(self.url, {'ativa': False}, format='json')
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.assertFalse(resp.data['ativa'])
        self.assertTrue(EventoAuditoria.objects.filter(acao='EQUIPE_DESATIVADA', entidade_id=str(self.equipe.pk), ator=self.admin).exists())

    def test_nao_existe_rota_de_apagar(self):
        self.assertEqual(self.client.delete(self.url).status_code, status.HTTP_405_METHOD_NOT_ALLOWED)
        self.assertTrue(Equipe.objects.filter(pk=self.equipe.pk).exists())


class MembroDeEquipeNaGestaoDeUsuariosTests(BaseApi):
    """PATCH /usuarios/:id não pode deixar a equipe inconsistente: recusa e manda tirar da equipe antes."""

    def setUp(self):
        super().setUp()
        self.equipe = self.nova()
        self.entrar(self.admin)

    def patch(self, pessoa, corpo):
        return self.client.patch(reverse('usuario', args=[pessoa.pk]), corpo, format='json')

    def recusado(self, pessoa, corpo, campo):
        resp = self.patch(pessoa, corpo)
        self.assertEqual(resp.status_code, status.HTTP_400_BAD_REQUEST, corpo)
        self.assertIn(campo, resp.data['campos'], corpo)
        antes = (pessoa.perfil, pessoa.funcao, pessoa.is_active)
        pessoa.refresh_from_db()
        self.assertEqual((pessoa.perfil, pessoa.funcao, pessoa.is_active), antes)
        return resp

    def test_mudar_funcao_de_quem_esta_em_equipe(self):
        resp = self.recusado(self.dev, {'funcao': 'LIDER'}, 'funcao')
        self.assertIn('Portal', resp.data['mensagem'])
        self.recusado(self.dev, {'funcao': ''}, 'funcao')
        self.recusado(self.lider, {'funcao': 'DEV'}, 'funcao')

    def test_desativar_quem_esta_em_equipe(self):
        self.recusado(self.dev, {'ativo': False}, 'ativo')
        self.recusado(self.lider, {'ativo': False}, 'ativo')

    def test_passar_a_solicitante_quem_esta_em_equipe(self):
        self.recusado(self.lider, {'perfil': 'CLIENTE'}, 'funcao')
        self.recusado(self.lider, {'perfil': 'CLIENTE', 'funcao': ''}, 'funcao')

    def test_outras_alteracoes_continuam_livres(self):
        resp = self.patch(self.dev, {'nome': 'Júlia S. Santos', 'funcao': 'DEV', 'ativo': True})
        self.assertEqual(resp.status_code, status.HTTP_200_OK)

    def test_fora_da_equipe_a_mudanca_passa(self):
        self.client.patch(reverse('equipe', args=[self.equipe.pk]), {'devs': []}, format='json')
        self.assertEqual(self.patch(self.dev, {'funcao': 'LIDER'}).status_code, status.HTTP_200_OK)
        self.assertEqual(self.patch(self.dev, {'perfil': 'CLIENTE', 'funcao': ''}).status_code, status.HTTP_200_OK)

    def test_equipe_desativada_nao_trava(self):
        self.client.patch(reverse('equipe', args=[self.equipe.pk]), {'ativa': False}, format='json')
        self.assertEqual(self.patch(self.lider, {'ativo': False}).status_code, status.HTTP_200_OK)
        resp = self.client.patch(reverse('equipe', args=[self.equipe.pk]), {'ativa': True}, format='json')
        self.assertEqual(resp.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn('lideres', resp.data['campos'])


class DevsApiTests(BaseApi):
    def setUp(self):
        super().setUp()
        self.url = reverse('devs')
        self.entrar(self.equipe_sem_admin)

    def test_formato_do_contrato(self):
        equipe = self.nova()
        self.assertEqual(self.client.get(self.url).json(), [
            {'id': str(self.dev.pk), 'nome': 'Júlia Santos', 'equipes': [{'id': str(equipe.pk), 'nome': 'Portal'}]},
        ])

    def test_dev_sem_equipe_aparece_com_lista_vazia(self):
        self.assertEqual(self.client.get(self.url).json()[0]['equipes'], [])

    def test_so_ativos_com_funcao_dev(self):
        criar('dev2', Perfil.EQUIPE, funcao=Funcao.DEV, is_active=False)
        self.assertEqual([d['nome'] for d in self.client.get(self.url).data], ['Júlia Santos'])

    def test_filtro_por_equipe(self):
        criar('dev3', Perfil.EQUIPE, funcao=Funcao.DEV, nome='Carla Prado')
        equipe = self.nova()
        self.assertEqual([d['id'] for d in self.client.get(self.url, {'equipe': str(equipe.pk)}).json()], [str(self.dev.pk)])
        self.assertEqual(len(self.client.get(self.url).data), 2)
        self.assertEqual(self.client.get(self.url, {'equipe': ''}).status_code, status.HTTP_200_OK)
        self.assertEqual(self.client.get(self.url, {'equipe': ID_INEXISTENTE}).data, [])

    def test_equipe_mal_formada_400(self):
        resp = self.client.get(self.url, {'equipe': 'abc'})
        self.assertEqual(resp.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(resp.data['campos']['equipe'], ['Equipe inválida.'])

    def test_sem_n_mais_1(self):
        self.nova(nome='A')
        with self.assertNumQueries(2):  # devs + equipes
            self.client.get(self.url)
        for i in range(3):
            criar(f'dev{i + 10}', Perfil.EQUIPE, funcao=Funcao.DEV)
        with self.assertNumQueries(2):
            self.client.get(self.url)


class FuncaoDoUsuarioApiTests(BaseApi):
    def corpo(self, **extra):
        dados = {'nome': 'Paulo Souza', 'usuario': 'paulo', 'email': 'paulo@exemplo.com', 'perfil': 'EQUIPE', 'senha': SENHA}
        dados.update(extra)
        return dados

    def test_criar_com_funcao(self):
        self.entrar(self.admin)
        resp = self.client.post(reverse('usuarios'), self.corpo(funcao='DEV'), format='json')
        self.assertEqual(resp.status_code, status.HTTP_201_CREATED)
        self.assertEqual(resp.data['funcao'], 'DEV')
        evento = EventoAuditoria.objects.get(acao='USUARIO_CRIADO', entidade_id=str(resp.data['id']))
        self.assertEqual(evento.dados['funcao'], 'DEV')

    def test_funcao_e_opcional(self):
        self.entrar(self.admin)
        resp = self.client.post(reverse('usuarios'), self.corpo(), format='json')
        self.assertEqual(resp.data['funcao'], '')

    def test_solicitante_nao_tem_funcao(self):
        self.entrar(self.admin)
        resp = self.client.post(reverse('usuarios'), self.corpo(perfil='CLIENTE', funcao='DEV'), format='json')
        self.assertEqual(resp.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn('funcao', resp.data['campos'])
        resp = self.client.patch(reverse('usuario', args=[self.cliente.pk]), {'funcao': 'LIDER'}, format='json')
        self.assertEqual(resp.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn('funcao', resp.data['campos'])

    def test_funcao_invalida(self):
        self.entrar(self.admin)
        resp = self.client.post(reverse('usuarios'), self.corpo(funcao='CHEFE'), format='json')
        self.assertEqual(resp.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(resp.data['campos']['funcao'], ['Escolha Líder, Dev ou nenhuma função.'])

    def test_mudar_funcao_audita_de_para(self):
        self.entrar(self.admin)
        resp = self.client.patch(reverse('usuario', args=[self.equipe_sem_admin.pk]), {'funcao': 'LIDER'}, format='json')
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        evento = EventoAuditoria.objects.get(acao='USUARIO_ALTERADO', entidade_id=str(self.equipe_sem_admin.pk))
        self.assertEqual(evento.dados['funcao'], {'de': '', 'para': 'LIDER'})

    def test_admin_pode_mudar_a_propria_funcao(self):
        self.entrar(self.admin)
        resp = self.client.patch(reverse('usuario', args=[self.admin.pk]), {'funcao': 'LIDER'}, format='json')
        self.assertEqual(resp.status_code, status.HTTP_200_OK)

    def test_aparece_em_me_e_na_listagem(self):
        self.entrar(self.lider)
        self.assertEqual(self.client.get(reverse('me')).data['funcao'], 'LIDER')
        self.entrar(self.admin)
        por_usuario = {u['usuario']: u['funcao'] for u in self.client.get(reverse('usuarios')).data}
        self.assertEqual((por_usuario['dev1'], por_usuario['marina']), ('DEV', ''))


class AdminDjangoTests(BaseApi):
    def setUp(self):
        super().setUp()
        self.superusuario = Usuario.objects.create_superuser('raiz', 'raiz@exemplo.com', SENHA, nome='Raiz')
        self.client.force_login(self.superusuario)

    def test_lista_e_abre_equipe(self):
        equipe = self.nova()
        self.assertEqual(self.client.get(reverse('admin:contas_equipe_changelist')).status_code, status.HTTP_200_OK)
        self.assertEqual(self.client.get(reverse('admin:contas_equipe_change', args=[equipe.pk])).status_code, status.HTTP_200_OK)

    def test_nome_repetido_no_admin_nao_e_erro_500(self):
        self.nova(nome='Integração')
        resp = self.client.post(reverse('admin:contas_equipe_add'), {'nome': 'INTEGRAÇÃO', 'lideres': [str(self.lider.pk)], 'ativa': 'on'})
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.assertEqual(Equipe.objects.count(), 1)

    def test_equipe_nao_e_apagada_pelo_admin(self):
        equipe = self.nova()
        resp = self.client.get(reverse('admin:contas_equipe_delete', args=[equipe.pk]))
        self.assertEqual(resp.status_code, status.HTTP_403_FORBIDDEN)
