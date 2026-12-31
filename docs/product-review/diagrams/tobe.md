# TO-BE · Continuidade verificável

Proposta sob [DEC-02](../16-target-architecture.md). Comparar com [AS-IS](asis.md). As setas de leitura não transferem permissão de escrita.

```text
         CLI tradicional       TUI opcional        Nexus / IDE
                |                    |                 |
                |                    |           Bridge v1 (stdio)
                +--------------------+-----------------+
                                     |
                    Aplicação local do Maestro
                      /                      \
          Consulta e retomada            Ação explícita
             |          |                       |
      Contexto Git   Resultado          política + aprovação
       e memória     por critério               |
             |          |               executor responsável
             |          |                /              \
             |          |          worktree Git     provider
             |          |                 |
             |          +----------- verificação
             |                            |
             +---- leitura de RunStore e artefatos locais
```

## Sequência quando a tarefa troca de ferramenta

```text
Agente A   -> executor      registra tentativa delimitada e alteração
Verificador -> RunStore     associa critério, conteúdo observado e resultado
Usuário    -> Git           altera novamente um arquivo
Cliente B  -> aplicação     solicita retomada no próprio escopo
Aplicação  -> avaliação     compara evidência e estado atual
Avaliação  -> cliente B     indica prova vencida ou vínculo desconhecido
Usuário    -> aplicação     autoriza nova verificação se aplicável
Aplicação  -> cliente B     exibe resultado, pendências e próximo passo
Usuário    -> cliente B     decide aceitar, revisar ou interromper
```

Se houver um executor ainda ativo ou incerto, o cliente não reinicia a tarefa. Mostra responsável e instrução de reconciliação. Nenhum caminho deste desenho exige serviço remoto para consultar o projeto.
