import React from 'react';

// Illustrative session: the wording matches docs/maestro-cli, the project and the change are examples.
export default function SessionPreview(){
  return <figure className="session-preview">
    <div className="v2-terminal">
      <header><span>maestro-cli</span></header>
      <div className="session-body">
        <p className="session-ask"><span aria-hidden="true">&gt; </span>valide o nome em form.js: não aceitar vazio</p>
        <ul>
          <li>✔ Plano</li>
          <li>✔ form.js editado na cópia</li>
          <li>✔ Testes passaram</li>
        </ul>
        <pre aria-label="Diff da alteração">
          <code className="diff-context">{'  function salvar(nome) {'}</code>
          <code className="diff-add">{"+   if (!nome.trim()) return 'Nome vazio';"}</code>
          <code className="diff-context">{'    return gravar(nome);'}</code>
        </pre>
        <ol>
          <li className="session-selected">Aplicar no projeto</li>
          <li>Ver diff</li>
          <li>Pedir ajuste</li>
          <li>Descartar</li>
        </ol>
      </div>
    </div>
    <figcaption>Exemplo de sessão. Nada foi alterado no projeto até aqui.</figcaption>
  </figure>;
}
