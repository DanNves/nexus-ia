"""Equipes e devs: a equipe consulta, o administrador cadastra. Contrato em claude/front/contratos.md (2026-11-06)."""
from rest_framework import status
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.contas.api.permissoes import EhEquipe, EquipeLeAdminEscreve
from apps.contas.api.serializers import DevSerializer, EquipeEntradaSerializer, EquipeSerializer, FiltroDevsSerializer
from apps.contas.services import equipes


class EquipesView(APIView):
    permission_classes = [EquipeLeAdminEscreve]

    def get(self, request):
        return Response(EquipeSerializer(equipes.listar(), many=True).data)

    def post(self, request):
        serializer = EquipeEntradaSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        d = serializer.validated_data
        nova = equipes.criar(ator=request.user, nome=d['nome'], descricao=d['descricao'], lideres=d['lideres'], devs=d['devs'])
        return Response(EquipeSerializer(nova).data, status=status.HTTP_201_CREATED)


class EquipeView(APIView):
    permission_classes = [EquipeLeAdminEscreve]

    def get(self, request, equipe_id):
        return Response(EquipeSerializer(equipes.obter(equipe_id)).data)

    def patch(self, request, equipe_id):
        alvo = equipes.obter(equipe_id)
        serializer = EquipeEntradaSerializer(data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        alterada = equipes.alterar(ator=request.user, equipe=alvo, dados=serializer.validated_data)
        return Response(EquipeSerializer(alterada).data)


class DevsView(APIView):
    permission_classes = [EhEquipe]

    def get(self, request):
        filtro = FiltroDevsSerializer(data=request.query_params)
        filtro.is_valid(raise_exception=True)
        return Response(DevSerializer(equipes.listar_devs(equipe_id=filtro.validated_data.get('equipe')), many=True).data)
