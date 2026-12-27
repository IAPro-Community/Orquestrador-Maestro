# 7. Usar o terminal do seu assistente

> **Ainda não está no npm.** A versão estável (1.3.1) não inclui o comando `maestro-cli`. Para testar, use o clone do repositório como mostra [Começar](1-comecar.md) e defina `CLI` como indicado ali. Os blocos abaixo já usam `node "$CLI"`; no texto, `maestro-cli` é o mesmo comando.

O comando experimental `maestro-cli chat` abre o Codex, o Claude Code ou o OpenCode em uma cópia separada. Você conversa, usa os atalhos e escolhe o modelo na interface que já conhece. Ao sair, o Maestro mostra as alterações e pede uma decisão. Você pode continuar abrindo `codex` diretamente como antes. Instalar o pacote por si só não redireciona suas conversas.

## Qual entrada usar

| Quero | Entrada | Quem controla as ferramentas e os modelos |
| --- | --- | --- |
| Continuar na minha ferramenta habitual | `codex`, `claude` ou `opencode` | O próprio cliente, segundo as permissões dele |
| Usar esse terminal em uma cópia revisável | `maestro-cli chat codex` | O cliente trabalha na cópia. O Maestro cuida da revisão e da aplicação |
| Planejar com um modelo e implementar com outro | [`maestro-cli orchestrate`](6-orquestrar.md) | O Maestro pede aprovação para cada plano e exige evidência do modelo em cada etapa |
| Usar a tela do Maestro | [`maestro-cli`](1-comecar.md) | Você escolhe o modo no OMP. A orquestração é opcional por conversa |

## Primeiro teste

Use **Linux, Git, Node 20 ou superior**, um cliente já instalado e o `bubblewrap` com suporte a overlay e aos namespaces exigidos pelo sistema. O piloto testa o isolamento antes de abrir o cliente. Se o teste falhar, a abertura é interrompida. OMP e Nexus são opcionais.

Na raiz Git de um projeto de confiança, verifique primeiro o que está instalado. A listagem não faz inferência e não confirma login, acesso ao modelo ou saldo.

```sh
node "$CLI" chat --list
node "$CLI" chat codex --conversation cadastro
```

1. Confira o projeto, o cliente e a conta. Digite `s` para abrir a cópia. O cliente usa a própria cota e pode pedir permissões lá dentro.
2. Peça uma mudança pequena. Ao terminar, saia da interface do cliente. Confira os arquivos e o diff no terminal.
3. Digite `verificar` para executar na cópia os scripts reconhecidos. Sem verificações disponíveis, o Maestro exige a confirmação de revisão manual com `revisar`. Código novo e testes alterados juntos exigem atenção extra.
4. Digite `aplicar` para levar a proposta ao projeto como alteração local, sem preparar o índice. Use `descartar` no primeiro menu para apagar a cópia. Enter guarda o trabalho para depois.

## Retomar, ajustar e desfazer

```sh
node "$CLI" chat --review --conversation cadastro
node "$CLI" chat claude --resume --conversation cadastro
node "$CLI" chat --undo --conversation cadastro
```

- Repita o nome da conversa e a raiz do projeto. Use até 64 letras ASCII, números, hífens ou sublinhados. Sem nome, o Maestro usa a conversa padrão desse projeto.
- `--resume` reabre **os arquivos**. O histórico de mensagens pertence ao cliente, e o diretório pessoal temporário do cliente é descartado ao sair. O modelo e a conta voltam a ser escolhidos a cada abertura. `--review` e `--undo` funcionam sem consultar um modelo.
- Para desfazer, confirme os arquivos e digite `desfazer`. Vale a última aplicação do projeto, vinculada à conversa que a produziu. Uma troca de branch, outro commit ou edições sobrepostas podem impedir o desfazer.

## Conta, modelo e permissões

O cliente usa o login local por padrão. Para usar o Nexus, acrescente `--account codex:balance` ou informe uma referência de conta da mesma ferramenta. `--model` aceita um identificador compatível com a CLI. No OpenCode 2, escolha o modelo na própria tela. A TUI nativa permite trocar de modelo. Para exigir confirmação estruturada de qual modelo executou, use [Orquestrar](6-orquestrar.md).

A cópia contém arquivos regulares rastreados e novos visíveis ao Git, inclusive edições locais. O Maestro exclui caminhos protegidos conhecidos, links, estado interno e alguns diretórios de trabalho. Mantém um repositório local com uma base própria, sem remoto e sem compartilhar o histórico do projeto. Dependências ignoradas pelo Git podem faltar. O cliente não pode criar commits nessa cópia. Para autorizar mudanças em testes, informe `--allow-tests` ao criar a conversa.

A cópia não é um ambiente confidencial. O cliente pode acessar a rede, ler configurações locais e enviar contexto ao provedor. As alterações no diretório pessoal ficam numa camada temporária. Projetos recebidos de terceiros, extensões, logins e servidores externos exigem confiança. Os scripts do projeto rodam em outra camada descartável sem rede. Alterações de dependências e dos comandos de verificação, remoções, links e diffs que não podem ser exibidos integralmente bloqueiam a aplicação. Se uma edição conflitar, a cópia permanece disponível.

[Decisão e limites de isolamento](../architecture/ADR_0069_NATIVE_CHAT.md) · [Testes de regressão](../../tests/cli-chat.test.js)
