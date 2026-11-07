from rest_framework import serializers

from apps.planejamento.models import Metodologia


class MetodologiaSerializer(serializers.ModelSerializer):
    class Meta:
        model = Metodologia
        fields = ['id', 'nome', 'descricao', 'ativa']
        read_only_fields = fields


class MetodologiaEntradaSerializer(serializers.Serializer):
    """POST exige `nome`; no PATCH use `partial=True`. A unicidade do nome fica no serviço."""

    nome = serializers.CharField(max_length=120, error_messages={
        'blank': 'Informe o nome da metodologia.', 'required': 'Informe o nome da metodologia.'})
    descricao = serializers.CharField(max_length=500, required=False, allow_blank=True, default='')
    ativa = serializers.BooleanField(required=False)
