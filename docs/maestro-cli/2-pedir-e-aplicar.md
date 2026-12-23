# 2. Pedir e aplicar

Não há comandos para decorar: escreva em português, como em uma conversa.

| Você escreve | O Maestro |
| --- | --- |
| `corrija o texto do botão em @view.html` | Altera o arquivo. Citar com `@` é opcional e deixa tarefas pequenas mais rápidas |
| `crie um módulo para formatar datas` | Cria arquivos novos |
| `adicione testes para o cadastro` | Altera testes. Só faz isso quando você pede, e mostra o plano antes |
| `onde essa função é usada?` | Responde e não altera nada |
| `agora mostre o erro em vermelho` | Continua do pedido anterior |

**Aplicar** leva a alteração para o seu projeto como mudança local. Nada é commitado: revise e faça o commit quando quiser.

**Pedir ajuste** guarda o resultado. Escreva o que falta e ele continua dali; o projeto só recebe a versão final.

**Descartar** apaga o resultado. **Esc** deixa para decidir depois: o resultado fica em `/maestro` → *Resultado pendente*, e o próximo pedido continua dele.

**Desfazer:** `/maestro` → *Desfazer última alteração aplicada*, e confirme na lista de arquivos. Vale para a última; edições suas em outros pontos do arquivo são mantidas.

## O que ele garante

- Trabalha em uma cópia que inclui suas mudanças ainda não commitadas. Arquivos de credenciais fora do Git não são copiados.
- Se você editar o mesmo arquivo durante a tarefa, ele não sobrescreve: guarda o resultado e avisa.
- Só aceita alterações nos arquivos do plano.
- Nunca altera testes para fazê-los passar: só mexe neles se você citar testes no pedido.
- Sem testes no projeto, avisa que o resultado **não foi verificado**. Confira o diff.

Ele para e mostra o plano antes de executar quando o pedido é arriscado, usa mais de 5 arquivos, altera testes ou tem vários passos.

**Ainda não faz:** apagar ou renomear arquivos, alterar dependências e configuração de build ou de testes.
