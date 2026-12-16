"""Metodologias: a equipe consulta, o administrador cadastra. Contrato em claude/front/contratos.md (2026-11-06)."""
from rest_framework import status
from rest_framework.exceptions import PermissionDenied
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.contas.api.permissoes import EquipeLeAdminEscreve
from apps.contas.services.contas import eh_administrador
from apps.planejamento.api.serializers import MetodologiaEntradaSerializer, MetodologiaSerializer
from apps.planejamento.services import metodologias


class MetodologiasView(APIView):
    permission_classes = [EquipeLeAdminEscreve]

    def get(self, request):
        todas = request.query_params.get('todas') in ('1', 'true')
        if todas and not eh_administrador(request.user):
            raise PermissionDenied()  # só a tela de administração vê as inativas
        return Response(MetodologiaSerializer(metodologias.listar(todas=todas), many=True).data)

    def post(self, request):
        serializer = MetodologiaEntradaSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        d = serializer.validated_data
        nova = metodologias.criar(ator=request.user, nome=d['nome'], descricao=d['descricao'])
        return Response(MetodologiaSerializer(nova).data, status=status.HTTP_201_CREATED)


class MetodologiaView(APIView):
    permission_classes = [EquipeLeAdminEscreve]

    def patch(self, request, metodologia_id):
        alvo = metodologias.obter(metodologia_id)
        serializer = MetodologiaEntradaSerializer(data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        alterada = metodologias.alterar(ator=request.user, metodologia=alvo, dados=serializer.validated_data)
        return Response(MetodologiaSerializer(alterada).data)
