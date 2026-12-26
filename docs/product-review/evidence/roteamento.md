# EVD-B03 · A configuração influencia o tamanho estimado da tarefa

Em Linux, repeti a sequência abaixo em dois projetos Git novos, cada um separado do seu home temporário, com o executável do pacote npm 1.3.1 e com a entrada equivalente da [cópia em desenvolvimento](baseline.md). Sem chamada a modelo, código de aplicação ou skill explicitamente solicitada.

```bash
git init -q -b main
echo '# Exemplo' > README.md
git add README.md
git -c user.name=Test -c user.email=test@example.invalid commit -qm init
orquestrador-maestro route explain --json 'Corrigir falha no teste de login'
orquestrador-maestro init-dev
orquestrador-maestro route explain --json 'Corrigir falha no teste de login'
echo '/DEV/' >> .git/info/exclude
orquestrador-maestro route explain --json 'Corrigir falha no teste de login'
```

Executar somente em fixture descartável. O último passo controla o sinal de Git para o experimento. Não se recomenda ocultar arquivos de um projeto real para resolver o problema.

| Estado nas duas linhas | Arquivos em changedFiles | Nível | Perfil | Justificativa |
|---|---:|---|---|---|
| README versionado | 0 | STANDARD | standard | default-standard |
| Após init-dev | 11 | COMPLEX | guided-engineering | scope-files:11 |
| Mesmos arquivos fora da lista de mudanças do Git | 0 | STANDARD | standard | default-standard |

O roteador v3 não escolheu skill primária nas seis chamadas. A comparação isola o efeito dos arquivos de manutenção no escopo aparente. Em outra execução com instalação completa no npm, o resultado intermediário também incluiu onze caminhos de DEV e orçamento de contexto de 10 mil tokens. Esse valor é um limite configurado. Não medimos cobrança nem consumo de tokens nesse teste.

**FND-B03 · Alta para ativação.** O primeiro uso pode elevar a complexidade por efeito do próprio assistente. Preservar no relatório as mudanças detectadas e distinguir arquivos gerados intactos de edições humanas que fazem parte da tarefa. Validar com o caso acima, com documentação modificada intencionalmente e com uma tarefa de código que realmente cruza onze arquivos. Ver [SPEC-01](../specs/01-primeiro-uso.md).
