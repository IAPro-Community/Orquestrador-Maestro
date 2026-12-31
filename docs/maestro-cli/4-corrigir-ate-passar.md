# 4. Corrigir até passar

## Quando os testes falham

A tela final oferece **Tentar corrigir**. O Maestro continua da alteração que já fez, lê o final da saída dos testes e tenta de novo, no máximo 3 tentativas e 6 chamadas ao modelo.

Ele para antes do limite se a mesma falha se repetir, se a cota acabar ou se você teclar Esc. Nada é aplicado sem você escolher.

Sem testes no projeto não há como saber se passou, então ele faz uma tentativa só.

## Pedidos grandes

Descreva o objetivo inteiro. Se for grande demais para uma alteração, o Maestro propõe até 5 passos, mostra a lista e espera o seu **Executar**. Os passos rodam em sequência e terminam em um único diff.

```text
> crie um módulo de validação, use no cadastro e no login, e mostre as mensagens na tela
```

Com o Claude Haiku funciona melhor quando você:

- diz como saber que ficou pronto ("os testes de cadastro devem passar");
- cita os arquivos principais com `@`;
- faz um objetivo por vez.
