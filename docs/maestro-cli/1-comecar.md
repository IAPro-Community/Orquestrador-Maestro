# 1. Começar

Use **Node 20 ou superior**, **Git** e um assistente instalado e autenticado. O Maestro aceita diferentes programas. O Codex comum continua disponível mesmo se você nunca abrir o Maestro CLI.

> Recurso experimental exercitado no Linux. A distribuição 1.3.1 não inclui o binário `maestro-cli`. Para testar a versão em desenvolvimento sem trocar a instalação global, abra a raiz do clone que contém `bin/maestro-cli.js`.

```bash
npm ci
CLI="$PWD/bin/maestro-cli.js"
cd ../meu-projeto     # substitua pela raiz Git do seu projeto de teste
node "$CLI" doctor
node "$CLI"
```

Nos demais exemplos do guia, substitua `maestro-cli` por `node "$CLI"` se estiver usando o clone. Use apenas um projeto de confiança. Para conferir a seleção de modelos sem gastar cota em inferência, rode `node "$CLI" orchestrate --discover "Corrigir validação em @form.js"`.

Se não encontrar uma versão compatível da interface OMP, o Maestro oferece instalar OMP e Bun em uma pasta própria. Se você recusar a instalação, o lançador tenta abrir a sessão clássica. Ao entrar na tela, confira o modo e a conta em `/maestro`. O [modo de orquestração](6-orquestrar.md) só é ativado quando solicitado. Você também pode [abrir o cliente nativo](7-chat.md) sem OMP.

Se a primeira instalação falhar durante o download, corrija o acesso ao npm e repita `maestro-cli install`. Para atualizar só a interface, use `maestro-cli update`. O comando `maestro-cli uninstall` remove o OMP e o Bun isolados. Se você já usou a interface ou personalizou as configurações, a pasta de dados do agente permanece no local e será reaproveitada na próxima instalação.

Ao migrar de `~/.orquestrador-maestro`, o instalador recupera perfis locais, a escolha ativa, o catálogo de modelos e preferências por conversa. Arquivos existentes em `~/.orquestrador` têm prioridade.

Ao desinstalar o núcleo com `orquestrador-maestro uninstall`, os arquivos de perfil das ferramentas que diferem do conteúdo distribuído ficam no lugar. Revise esses arquivos para remover referências do Maestro que você já não usa. Os backups do núcleo permanecem em `~/.orquestrador-public-backups`.

Quando aparecer *Maestro pronto*, escreva o pedido:

```text
> valide o nome em form.js: não aceitar vazio
```

1. **Usar este modelo nesta sessão?** Confira a cota e a conta antes de autorizar. Trocar a conta ou o modelo pode exigir nova autorização.
2. A linha de progresso mostra o que está acontecendo: `✔ Plano   ● editando form.js (12s)   ○ Testes`. **Esc** cancela.
3. No fim, escolha **Aplicar no projeto**, **Ver diff**, **Pedir ajuste** ou **Descartar**.

Pronto. Próximo passo: [pedir e aplicar](2-pedir-e-aplicar.md).
