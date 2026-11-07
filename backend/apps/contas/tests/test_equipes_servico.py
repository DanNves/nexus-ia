from uuid import uuid4

from django.db import IntegrityError, transaction
from django.test import TestCase

from apps.contas.domain.perfis import Funcao, Perfil, conflito_de_funcao
from apps.contas.models import Equipe
from apps.contas.services import equipes
from apps.contas.tests.test_usuarios_api import criar
from apps.core.excecoes import ErroNegocio
from apps.core.models import EventoAuditoria


class BaseEquipes(TestCase):
    def setUp(self):
        self.admin = criar('admin1', Perfil.EQUIPE, admin=True)
        self.lider = criar('lider1', Perfil.EQUIPE, funcao=Funcao.LIDER, nome='Rafael Lima')
        self.lider2 = criar('lider2', Perfil.EQUIPE, funcao=Funcao.LIDER, nome='Bruna Dias')
        self.dev = criar('dev1', Perfil.EQUIPE, funcao=Funcao.DEV, nome='Júlia Santos')

    def nova(self, nome='Portal', lideres=None, devs=None, descricao=''):
        return equipes.criar(ator=self.admin, nome=nome, descricao=descricao,
                             lideres=lideres if lideres is not None else [self.lider.pk],
                             devs=devs if devs is not None else [self.dev.pk])

    def campos_do_erro(self, funcao, *args, **kwargs):
        with self.assertRaises(ErroNegocio) as ctx:
            funcao(*args, **kwargs)
        self.assertEqual(ctx.exception.status, 400)
        return ctx.exception.campos


class CriarEquipeTests(BaseEquipes):
    def test_cria_com_membros_e_audita(self):
        equipe = self.nova(descricao='Time do portal')
        self.assertEqual(list(equipe.lideres.all()), [self.lider])
        self.assertEqual(list(equipe.devs.all()), [self.dev])
        evento = EventoAuditoria.objects.get(acao='EQUIPE_CRIADA', entidade_id=str(equipe.id), ator=self.admin)
        self.assertEqual(evento.dados['lideres'], [str(self.lider.pk)])

    def test_sem_lider_e_recusado(self):
        self.assertIn('lideres', self.campos_do_erro(self.nova, lideres=[]))
        self.assertFalse(Equipe.objects.exists())

    def test_lider_precisa_ser_ativo_e_ter_a_funcao(self):
        inativo = criar('lider3', Perfil.EQUIPE, funcao=Funcao.LIDER, is_active=False)
        sem_funcao = criar('sem', Perfil.EQUIPE)
        cliente = criar('marina', Perfil.CLIENTE)
        for pessoa in (inativo, sem_funcao, cliente, self.dev):
            self.assertIn('lideres', self.campos_do_erro(self.nova, lideres=[self.lider.pk, pessoa.pk]), pessoa.username)

    def test_dev_precisa_ser_ativo_e_ter_a_funcao(self):
        inativo = criar('dev2', Perfil.EQUIPE, funcao=Funcao.DEV, is_active=False)
        for pessoa in (inativo, self.lider):
            self.assertIn('devs', self.campos_do_erro(self.nova, devs=[pessoa.pk]), pessoa.username)

    def test_id_inexistente_e_recusado(self):
        self.assertIn('lideres', self.campos_do_erro(self.nova, lideres=[uuid4()]))

    def test_erros_vem_juntos(self):
        self.nova()
        campos = self.campos_do_erro(self.nova, nome='portal', lideres=[], devs=[self.lider.pk])
        self.assertEqual(set(campos), {'nome', 'lideres', 'devs'})

    def test_nome_unico_ignora_capitalizacao_acento_e_espacos(self):
        self.nova(nome='Integração Fiscal')
        for repetido in ('integração fiscal', 'INTEGRAÇÃO FISCAL', '  Integração   Fiscal '):
            self.assertIn('nome', self.campos_do_erro(self.nova, nome=repetido), repetido)
        # Acento diferente é outro nome: o contrato só pede ignorar maiúsculas.
        self.nova(nome='Integracao Fiscal')


class AlterarEquipeTests(BaseEquipes):
    def test_listas_substituem_e_auditoria_guarda_de_para(self):
        equipe = self.nova()
        alterada = equipes.alterar(ator=self.admin, equipe=equipe, dados={'lideres': [self.lider2.pk], 'devs': []})
        self.assertEqual(list(alterada.lideres.all()), [self.lider2])
        self.assertEqual(list(alterada.devs.all()), [])
        evento = EventoAuditoria.objects.get(acao='EQUIPE_ALTERADA', entidade_id=str(equipe.id))
        self.assertEqual(evento.dados['lideres'], {'de': [str(self.lider.pk)], 'para': [str(self.lider2.pk)]})
        self.assertEqual(evento.dados['devs']['para'], [])

    def test_nao_pode_ficar_sem_lider(self):
        equipe = self.nova()
        self.assertIn('lideres', self.campos_do_erro(equipes.alterar, ator=self.admin, equipe=equipe, dados={'lideres': []}))
        self.assertEqual(list(equipe.lideres.all()), [self.lider])

    def test_sem_mudanca_nao_audita(self):
        equipe = self.nova()
        equipes.alterar(ator=self.admin, equipe=equipe, dados={'nome': 'Portal', 'lideres': [self.lider.pk]})
        self.assertFalse(EventoAuditoria.objects.filter(acao='EQUIPE_ALTERADA').exists())

    def test_manter_o_proprio_nome_nao_e_repeticao(self):
        equipe = self.nova()
        alterada = equipes.alterar(ator=self.admin, equipe=equipe, dados={'nome': 'PORTAL'})
        self.assertEqual(alterada.nome, 'PORTAL')

    def test_nome_de_outra_equipe_e_recusado(self):
        self.nova(nome='Portal')
        outra = self.nova(nome='Mobile')
        self.assertIn('nome', self.campos_do_erro(equipes.alterar, ator=self.admin, equipe=outra, dados={'nome': 'portal'}))

    def test_desativar_e_reativar_auditam_com_acoes_proprias(self):
        equipe = self.nova()
        equipes.alterar(ator=self.admin, equipe=equipe, dados={'ativa': False})
        equipes.alterar(ator=self.admin, equipe=equipe, dados={'ativa': True})
        acoes = set(EventoAuditoria.objects.filter(entidade_id=str(equipe.id)).values_list('acao', flat=True))
        self.assertEqual(acoes, {'EQUIPE_CRIADA', 'EQUIPE_DESATIVADA', 'EQUIPE_REATIVADA'})

    def test_reativar_confere_membros_que_ficaram_invalidos(self):
        equipe = self.nova()
        equipes.alterar(ator=self.admin, equipe=equipe, dados={'ativa': False})
        self.dev.is_active = False
        self.dev.save()
        self.lider.funcao = ''
        self.lider.save()

        campos = self.campos_do_erro(equipes.alterar, ator=self.admin, equipe=equipe, dados={'ativa': True})
        self.assertEqual(set(campos), {'lideres', 'devs'})
        equipe.refresh_from_db()
        self.assertFalse(equipe.ativa)

        reativada = equipes.alterar(ator=self.admin, equipe=equipe,
                                    dados={'ativa': True, 'lideres': [self.lider2.pk], 'devs': []})
        self.assertTrue(reativada.ativa)

    def test_editar_descricao_de_equipe_inativa_nao_cobra_as_listas(self):
        equipe = self.nova()
        equipes.alterar(ator=self.admin, equipe=equipe, dados={'ativa': False})
        self.dev.is_active = False
        self.dev.save()
        alterada = equipes.alterar(ator=self.admin, equipe=equipe, dados={'descricao': 'Encerrada'})
        self.assertEqual(alterada.descricao, 'Encerrada')


class ConflitosDeMembroTests(BaseEquipes):
    def test_sem_mudanca_nao_ha_conflito(self):
        self.nova()
        self.assertEqual(equipes.conflitos_de_membro(self.dev, funcao=Funcao.DEV, ativo=True), {})

    def test_fora_de_equipe_pode_mudar(self):
        self.assertEqual(equipes.conflitos_de_membro(self.lider2, funcao='', ativo=False), {})

    def test_membro_de_equipe_ativa_nao_muda_e_o_erro_cita_as_equipes(self):
        self.nova(nome='Portal')
        self.nova(nome='Mobile')
        campos = equipes.conflitos_de_membro(self.dev, funcao=Funcao.LIDER, ativo=False)
        self.assertEqual(set(campos), {'funcao', 'ativo'})
        self.assertIn('Mobile, Portal', campos['funcao'][0])

    def test_equipe_inativa_nao_trava(self):
        equipe = self.nova()
        equipes.alterar(ator=self.admin, equipe=equipe, dados={'ativa': False})
        self.assertEqual(equipes.conflitos_de_membro(self.dev, funcao='', ativo=False), {})


class ListarDevsTests(BaseEquipes):
    def test_so_devs_ativos_com_as_equipes_ativas(self):
        criar('dev2', Perfil.EQUIPE, funcao=Funcao.DEV, is_active=False)
        ativa = self.nova(nome='Portal')
        inativa = self.nova(nome='Mobile')
        equipes.alterar(ator=self.admin, equipe=inativa, dados={'ativa': False})

        devs = list(equipes.listar_devs())
        self.assertEqual(devs, [self.dev])
        self.assertEqual(devs[0].equipes_ativas, [ativa])

    def test_filtra_por_equipe(self):
        outro = criar('dev3', Perfil.EQUIPE, funcao=Funcao.DEV)
        equipe = self.nova()
        self.assertEqual(list(equipes.listar_devs(equipe_id=equipe.pk)), [self.dev])
        self.assertCountEqual(equipes.listar_devs(), [self.dev, outro])


class FuncaoTests(TestCase):
    def test_regra_de_dominio(self):
        self.assertIsNone(conflito_de_funcao(perfil=Perfil.EQUIPE, funcao=Funcao.LIDER))
        self.assertIsNone(conflito_de_funcao(perfil=Perfil.CLIENTE, funcao=''))
        self.assertIsNotNone(conflito_de_funcao(perfil=Perfil.CLIENTE, funcao=Funcao.DEV))

    def test_banco_recusa_cliente_com_funcao(self):
        with self.assertRaises(IntegrityError), transaction.atomic():
            criar('marina', Perfil.CLIENTE, funcao=Funcao.DEV)
