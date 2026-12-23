# 1. Começar

Você precisa de **Node 20+**, **Git** e um assistente instalado e com login. O mais simples é o Claude Code: `npm i -g @anthropic-ai/claude-code`, depois `claude` para entrar.

> Experimental e testado só em Linux. O `maestro-cli` ainda não está no pacote publicado (1.3.1): até a próxima versão, use um clone do repositório (`node bin/maestro-cli.js`).

```bash
npm install -g @iapro/orquestrador-maestro-cli
cd meu-projeto        # a pasta principal de um repositório Git
maestro-cli
```

Na primeira vez o Maestro oferece instalar a tela (OMP, em uma pasta própria, sem mexer no que você já tem) e escolhe os modelos sozinho.

Quando aparecer *Maestro pronto*, escreva o pedido:

```text
> valide o nome em form.js: não aceitar vazio
```

1. **Usar este modelo nesta sessão?** Aparece uma vez a cada vez que você abre o Maestro, porque as tarefas gastam a cota da sua conta.
2. A linha de progresso mostra o que está acontecendo: `✔ Plano   ● editando form.js (12s)   ○ Testes`. **Esc** cancela.
3. No fim, escolha **Aplicar no projeto**, **Ver diff**, **Pedir ajuste** ou **Descartar**.

Pronto. Próximo passo: [pedir e aplicar](2-pedir-e-aplicar.md).
