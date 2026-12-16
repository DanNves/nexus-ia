import re

from django.contrib.auth import get_user_model, password_validation
from django.core.exceptions import ValidationError as DjangoValidationError
from rest_framework import serializers

from apps.contas.domain.perfis import Funcao, Perfil
from apps.contas.services import contas

USERNAME_RE = re.compile(r'^[A-Za-z0-9_.-]{3,30}$')


class UsuarioSerializer(serializers.ModelSerializer):
    usuario = serializers.CharField(source='username', read_only=True)
    # Administrador gerencia usuários (tela /usuarios). Só existe na equipe.
    admin = serializers.BooleanField(source='is_staff', read_only=True)

    class Meta:
        model = get_user_model()
        fields = ['id', 'usuario', 'nome', 'email', 'organizacao', 'perfil', 'funcao', 'admin']
        read_only_fields = fields


# ---------- Gestão de usuários (somente administrador) ----------

MENSAGEM_PERFIL = 'Escolha Cliente ou Equipe.'
MENSAGEM_FUNCAO = 'Escolha Líder, Dev ou nenhuma função.'
FUNCOES = [f.value for f in Funcao]


class UsuarioGestaoSerializer(serializers.ModelSerializer):
    usuario = serializers.CharField(source='username', read_only=True)
    admin = serializers.BooleanField(source='is_staff', read_only=True)
    ativo = serializers.BooleanField(source='is_active', read_only=True)
    ultimoAcesso = serializers.DateTimeField(source='last_login', read_only=True)
    criadoEm = serializers.DateTimeField(source='date_joined', read_only=True)

    class Meta:
        model = get_user_model()
        fields = ['id', 'usuario', 'nome', 'email', 'organizacao', 'perfil', 'funcao', 'admin', 'ativo', 'ultimoAcesso', 'criadoEm']
        read_only_fields = fields


def _validar_nome(valor: str) -> str:
    if len(valor) < 3:
        raise serializers.ValidationError('Informe um nome com pelo menos 3 letras.')
    return valor


def _validar_senha(senha: str, usuario) -> str:
    try:
        password_validation.validate_password(senha, usuario)
    except DjangoValidationError as exc:
        raise serializers.ValidationError(list(exc.messages)) from None
    return senha


class CriarUsuarioSerializer(serializers.Serializer):
    nome = serializers.CharField(max_length=120, error_messages={'blank': 'Informe o nome.', 'required': 'Informe o nome.'})
    usuario = serializers.CharField(max_length=30, error_messages={
        'blank': 'Escolha um nome de usuário.', 'required': 'Escolha um nome de usuário.'})
    email = serializers.EmailField(max_length=254, error_messages={
        'invalid': 'Informe um e-mail válido.', 'blank': 'Informe o e-mail.', 'required': 'Informe o e-mail.'})
    organizacao = serializers.CharField(max_length=120, required=False, allow_blank=True, default='')
    perfil = serializers.ChoiceField(choices=[p.value for p in Perfil], error_messages={
        'invalid_choice': MENSAGEM_PERFIL, 'required': MENSAGEM_PERFIL})
    funcao = serializers.ChoiceField(choices=FUNCOES, required=False, allow_blank=True, default='',
                                     error_messages={'invalid_choice': MENSAGEM_FUNCAO})
    admin = serializers.BooleanField(required=False, default=False)
    senha = serializers.CharField(write_only=True, max_length=128, trim_whitespace=False, error_messages={
        'blank': 'Defina uma senha inicial.', 'required': 'Defina uma senha inicial.'})

    def validate_nome(self, valor):
        return _validar_nome(valor)

    def validate_usuario(self, valor):
        if not USERNAME_RE.match(valor):
            raise serializers.ValidationError('Use de 3 a 30 caracteres: letras, números, ponto, hífen ou sublinhado.')
        if contas.usuario_existe(valor):
            raise serializers.ValidationError('Este nome de usuário já está em uso.')
        return valor

    def validate_email(self, valor):
        valor = valor.lower()
        if contas.email_em_uso(valor):
            raise serializers.ValidationError('Já existe uma conta com este e-mail.')
        return valor

    def validate(self, dados):
        provisorio = get_user_model()(username=dados['usuario'], email=dados['email'], nome=dados['nome'])
        try:
            _validar_senha(dados['senha'], provisorio)
        except serializers.ValidationError as exc:
            raise serializers.ValidationError({'senha': exc.detail}) from None
        return dados


class AlterarUsuarioSerializer(serializers.Serializer):
    """PATCH: todos os campos são opcionais; só os enviados mudam."""

    nome = serializers.CharField(max_length=120, required=False, error_messages={'blank': 'Informe o nome.'})
    email = serializers.EmailField(max_length=254, required=False, error_messages={
        'invalid': 'Informe um e-mail válido.', 'blank': 'Informe o e-mail.'})
    organizacao = serializers.CharField(max_length=120, required=False, allow_blank=True)
    perfil = serializers.ChoiceField(choices=[p.value for p in Perfil], required=False, error_messages={'invalid_choice': MENSAGEM_PERFIL})
    funcao = serializers.ChoiceField(choices=FUNCOES, required=False, allow_blank=True,
                                     error_messages={'invalid_choice': MENSAGEM_FUNCAO})
    admin = serializers.BooleanField(required=False)
    ativo = serializers.BooleanField(required=False)

    def validate_nome(self, valor):
        return _validar_nome(valor)

    def validate_email(self, valor):
        valor = valor.lower()
        alvo = self.context['usuario']
        if get_user_model().objects.filter(email__iexact=valor).exclude(pk=alvo.pk).exists():
            raise serializers.ValidationError('Já existe uma conta com este e-mail.')
        return valor


class SenhaUsuarioSerializer(serializers.Serializer):
    senha = serializers.CharField(write_only=True, max_length=128, trim_whitespace=False, error_messages={
        'blank': 'Defina a nova senha.', 'required': 'Defina a nova senha.'})

    def validate_senha(self, valor):
        return _validar_senha(valor, self.context['usuario'])


# ---------- Equipes ----------

LIMITE_MEMBROS = 200
MENSAGEM_SEM_LIDER = 'Escolha pelo menos um líder.'
MENSAGEM_IDS = 'Envie uma lista de identificadores válidos.'


def _lista_de_ids(*, error_messages=None, **opcoes) -> serializers.ListField:
    return serializers.ListField(child=serializers.UUIDField(error_messages={'invalid': MENSAGEM_IDS}), max_length=LIMITE_MEMBROS,
                                 error_messages={'not_a_list': MENSAGEM_IDS, **(error_messages or {})}, **opcoes)


class ResumoSerializer(serializers.Serializer):
    """`{id, nome}` de uma pessoa ou equipe citada em outro registro."""

    id = serializers.UUIDField(read_only=True)
    nome = serializers.CharField(read_only=True)


class EquipeSerializer(serializers.Serializer):
    id = serializers.UUIDField(read_only=True)
    nome = serializers.CharField(read_only=True)
    descricao = serializers.CharField(read_only=True)
    ativa = serializers.BooleanField(read_only=True)
    lideres = ResumoSerializer(many=True, read_only=True)
    devs = ResumoSerializer(many=True, read_only=True)
    criadaEm = serializers.DateTimeField(source='criado_em', read_only=True)


class EquipeEntradaSerializer(serializers.Serializer):
    """POST exige `nome` e `lideres`; no PATCH use `partial=True`. As regras de negócio ficam no serviço."""

    nome = serializers.CharField(max_length=120, error_messages={
        'blank': 'Informe o nome da equipe.', 'required': 'Informe o nome da equipe.'})
    descricao = serializers.CharField(max_length=500, required=False, allow_blank=True, default='')
    lideres = _lista_de_ids(error_messages={'required': MENSAGEM_SEM_LIDER, 'null': MENSAGEM_SEM_LIDER})
    devs = _lista_de_ids(required=False, default=list)
    ativa = serializers.BooleanField(required=False)


class DevSerializer(serializers.Serializer):
    id = serializers.UUIDField(read_only=True)
    nome = serializers.CharField(read_only=True)
    equipes = ResumoSerializer(source='equipes_ativas', many=True, read_only=True)


class FiltroDevsSerializer(serializers.Serializer):
    equipe = serializers.UUIDField(required=False, error_messages={'invalid': 'Equipe inválida.'})


class RegistroSerializer(serializers.Serializer):
    nome = serializers.CharField(max_length=120, trim_whitespace=True,
                                 error_messages={'blank': 'Informe seu nome.', 'required': 'Informe seu nome.'})
    usuario = serializers.CharField(max_length=30, trim_whitespace=True,
                                    error_messages={'blank': 'Escolha um nome de usuário.', 'required': 'Escolha um nome de usuário.'})
    email = serializers.EmailField(max_length=254, error_messages={
        'invalid': 'Informe um e-mail válido.', 'blank': 'Informe seu e-mail.', 'required': 'Informe seu e-mail.'})
    organizacao = serializers.CharField(max_length=120, required=False, allow_blank=True, default='')
    senha = serializers.CharField(write_only=True, max_length=128, trim_whitespace=False,
                                  error_messages={'blank': 'Crie uma senha.', 'required': 'Crie uma senha.'})
    confirmacao = serializers.CharField(write_only=True, max_length=128, trim_whitespace=False,
                                        error_messages={'blank': 'Repita a senha.', 'required': 'Repita a senha.'})

    def validate_nome(self, valor):
        if len(valor) < 3:
            raise serializers.ValidationError('Informe um nome com pelo menos 3 letras.')
        return valor

    def validate_usuario(self, valor):
        if not USERNAME_RE.match(valor):
            raise serializers.ValidationError('Use de 3 a 30 caracteres: letras, números, ponto, hífen ou sublinhado.')
        if contas.usuario_existe(valor):
            raise serializers.ValidationError('Este nome de usuário já está em uso.')
        return valor

    def validate_email(self, valor):
        valor = valor.lower()
        if contas.email_em_uso(valor):
            raise serializers.ValidationError('Já existe uma conta com este e-mail.')
        return valor

    def validate(self, dados):
        if dados['senha'] != dados['confirmacao']:
            raise serializers.ValidationError({'confirmacao': ['As senhas não são iguais.']})
        provisorio = get_user_model()(username=dados['usuario'], email=dados['email'], nome=dados['nome'])
        try:
            password_validation.validate_password(dados['senha'], provisorio)
        except DjangoValidationError as exc:
            raise serializers.ValidationError({'senha': list(exc.messages)}) from None
        return dados


class EntrarSerializer(serializers.Serializer):
    usuario = serializers.CharField(max_length=254, error_messages={
        'blank': 'Informe seu usuário ou e-mail.', 'required': 'Informe seu usuário ou e-mail.'})
    senha = serializers.CharField(max_length=128, trim_whitespace=False, error_messages={
        'blank': 'Informe sua senha.', 'required': 'Informe sua senha.'})
