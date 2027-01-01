import React from 'react';
import Layout from '@theme/Layout';
import Link from '@docusaurus/Link';
import Head from '@docusaurus/Head';
import useBaseUrl from '@docusaurus/useBaseUrl';
import SessionPreview from '@site/src/components/SessionPreview';

const changes = [
  ['Onde a IA edita','Direto nos seus arquivos, conforme a ferramenta que você usa','Em uma cópia. Seu projeto recebe só o que você aplicar'],
  ['Quem faz o quê','Um modelo por sessão','Um modelo forte planeja e um mais leve edita. A revisão é opcional'],
  ['Testes falharam','Você copia o erro e pede de novo','Tentar corrigir usa a saída dos testes, com limite de tentativas e chamadas'],
  ['Acabou a cota','A tarefa para','Com o Nexus, você escolhe outra conta e a mesma tarefa continua'],
  ['Mudou de ideia','Você desfaz pelo Git','O menu desfaz a última alteração aplicada e mantém edições suas em outros pontos']
];

const features = [
  ['Converse, não decore comandos','Escreva o pedido em português. O próximo continua de onde o anterior parou. Perguntas são respondidas sem alterar nada.','/docs/maestro-cli/pedir-e-aplicar/','Pedir e aplicar'],
  ['Escolha quem planeja e quem edita','Combine Claude, Codex, OpenCode e Antigravity por papel. O Maestro confirma qual modelo respondeu e descarta o resultado se não conseguir confirmar.','/docs/maestro-cli/modelos-e-contas/','Modelos e contas'],
  ['Corrija até passar, com limite','São até 3 tentativas e 6 chamadas. Ele para antes se a mesma falha se repetir ou se você teclar Esc.','/docs/maestro-cli/corrigir-ate-passar/','Corrigir até passar'],
  ['Aprove cada plano','Em mudanças delicadas, abra /orquestrar. Você vê os modelos sugeridos, simula sem gastar cota e aprova cada plano antes da edição.','/docs/maestro-cli/orquestrar/','Orquestrar'],
  ['Fique no seu terminal','O piloto maestro-cli chat abre Codex, Claude Code ou OpenCode em uma cópia. Ao sair, você revisa e decide.','/docs/maestro-cli/chat/','Chat com cliente nativo']
];

const roles = [
  ['Econômico','Claude Sonnet','Claude Haiku','Pedidos simples'],
  ['Recomendado','Claude Opus','Claude Haiku','Dia a dia'],
  ['Codex','GPT Astra','GPT Luna','Quem usa só o Codex'],
  ['Com revisor','Claude Opus','Claude Haiku','Mudanças delicadas. O GPT Sol revisa as arriscadas']
];

const everyone = [
  ['Instalação mais previsível','O instalador de uma linha confirma que a versão existe antes de alterar qualquer coisa. Desinstalar mantém as skills que você editou.'],
  ['Credenciais mais protegidas','Importar memória e gerar o briefing ocultam credenciais. A revisão independente não recebe o .npmrc.'],
  ['Trabalho que não se perde','Uma configuração de skills inválida gera um aviso em vez de derrubar o comando. O histórico de auditoria se mantém com vários processos gravando.'],
  ['Execução em paralelo','O executor durável, ainda experimental, roda tarefas independentes ao mesmo tempo, cada uma na própria cópia.']
];

const limits = [
  ['O maestro-cli é experimental e foi validado no Linux.','No Windows e no macOS os testes automatizados passam, mas o uso real ainda não foi homologado. O comando orquestrador-maestro continua disponível nos três sistemas.'],
  ['Planejar e editar usa duas chamadas.','Em tarefas comuns isso pode custar mais do que usar a ferramenta sozinha. Você ganha plano, cópia, testes e aprovação, não uma promessa de economia.'],
  ['A cópia protege seus arquivos, não isola a máquina.','Use projetos e assistentes de confiança. No Linux com bubblewrap, os testes rodam sem rede e sem acesso às pastas de credenciais conhecidas.'],
  ['Sem testes no projeto, não há prova automática.','O resultado aparece como não verificado, e você precisa revisar o diff antes de aplicar.']
];

export default function WhatsNew(){
  const image=useBaseUrl('/img/maestro-1-5-0.png',{absolute:true});
  return <Layout
    title="Novidades da versão 1.5.0"
    description="Maestro 1.5.0: a IA trabalha em uma cópia, roda os testes e só altera seu projeto quando você aprova."
  >
    <Head>
      <meta property="og:title" content="Maestro 1.5.0: sua IA trabalha, você decide"/>
      <meta property="og:image" content={image}/>
      <meta name="twitter:image" content={image}/>
      <meta name="twitter:card" content="summary_large_image"/>
    </Head>
    <main className="marketing-v2">
      <section className="v2-hero release-hero">
        <div className="v2-grid" aria-hidden="true"/>
        <div className="shell v2-hero-layout">
          <div className="v2-hero-copy">
            <div className="v2-kicker"><span></span> MAESTRO 1.5.0 · VERSÃO DE TESTE</div>
            <h1><span>Sua IA trabalha.</span><strong>Você decide.</strong></h1>
            <p>Peça uma mudança no terminal. A IA edita uma cópia do projeto, o Maestro roda os testes e mostra o resultado. Seus arquivos só mudam quando você escolhe <b>Aplicar</b>.</p>
            <div className="v2-actions">
              <a className="v2-button v2-button-primary" href="#atualizar">Experimentar a 1.5.0</a>
              <Link className="v2-button v2-button-quiet" to="/docs/maestro-cli/comecar/">Fazer a primeira tarefa</Link>
            </div>
          </div>
          <SessionPreview/>
        </div>
      </section>

      <section className="v2-manifesto">
        <div className="shell v2-manifesto-grid release-why">
          <div className="v2-section-index">POR QUE ATUALIZAR</div>
          <p className="v2-big-copy">A IA já escreve o código. Faltava <em>um lugar seguro para conferir</em> antes que ele chegue ao seu projeto.</p>
        </div>
      </section>

      <section className="v2-process">
        <div className="shell">
          <div className="v2-section-head">
            <h2>O que muda no seu dia.</h2>
            <p>Da 1.3.1 para a 1.5.0, usando o novo comando <code>maestro-cli</code>.</p>
          </div>
          <div className="release-table" role="region" aria-label="Comparação entre 1.3.1 e 1.5.0" tabIndex="0">
            <table>
              <thead><tr><th scope="col">Situação</th><th scope="col">Antes</th><th scope="col">Com a 1.5.0</th></tr></thead>
              <tbody>{changes.map(([when,before,after])=><tr key={when}><th scope="row">{when}</th><td data-label="Antes">{before}</td><td data-label="Com a 1.5.0">{after}</td></tr>)}</tbody>
            </table>
          </div>
        </div>
      </section>

      <section className="v2-router-section">
        <div className="shell">
          <div className="v2-section-head">
            <h2>Um terminal, do pedido ao diff.</h2>
            <p>Use só o que precisar. O Codex, o Claude Code e os outros programas continuam funcionando como antes.</p>
          </div>
          <div className="release-features">
            {features.map(([title,text,to,label])=><article key={title}>
              <h3>{title}</h3>
              <div><p>{text}</p><Link to={to}>{label}</Link></div>
            </article>)}
          </div>
        </div>
      </section>

      <section className="v2-skills-section">
        <div className="shell">
          <div className="v2-section-head">
            <h2>Modelo forte pensa. Modelo leve executa.</h2>
            <p>Planejar exige entender o projeto. Editar um plano pronto exige menos. Você pode trocar qualquer papel.</p>
          </div>
          <div className="release-table" role="region" aria-label="Combinações de modelos sugeridas" tabIndex="0">
            <table>
              <thead><tr><th scope="col">Opção</th><th scope="col">Planeja</th><th scope="col">Edita</th><th scope="col">Quando usar</th></tr></thead>
              <tbody>{roles.map(([name,plans,edits,when])=><tr key={name}><th scope="row">{name}</th><td data-label="Planeja">{plans}</td><td data-label="Edita">{edits}</td><td data-label="Quando usar">{when}</td></tr>)}</tbody>
            </table>
          </div>
        </div>
      </section>

      <section className="v2-process">
        <div className="shell">
          <div className="v2-section-head">
            <h2>Não vai usar a nova tela? Atualize mesmo assim.</h2>
            <p>O comando <code>orquestrador-maestro</code> também melhora.</p>
          </div>
          <div className="release-pairs">
            {everyone.map(([title,text])=><article key={title}><h3>{title}</h3><p>{text}</p></article>)}
          </div>
        </div>
      </section>

      <section className="v2-start" id="atualizar">
        <div className="shell v2-start-grid">
          <div>
            <h2>Atualize e faça um pedido.</h2>
            <p>Requer Node.js 20.19 ou superior, Git e um assistente já autenticado. Esta é a versão de teste <code>1.5.0-rc.1</code>, no canal <code>next</code>. A estável continua sendo a 1.3.1. A atualização cria um backup, e <code>orquestrador-maestro rollback</code> desfaz.</p>
            <div className="v2-actions">
              <Link className="v2-button v2-button-primary" to="/docs/releases/v1.5.0/">Notas e guia de atualização</Link>
              <Link className="v2-button v2-button-quiet" to="/docs/installation/">Instalar do zero</Link>
            </div>
          </div>
          <div className="v2-terminal">
            <header><span>JÁ USO O MAESTRO</span></header>
            <pre><code>{`npm install -g @iapro/orquestrador-maestro-cli@next
orquestrador-maestro update
orquestrador-maestro verify

cd meu-projeto
maestro-cli doctor
maestro-cli`}</code></pre>
          </div>
        </div>
      </section>

      <section className="v2-faq">
        <div className="shell">
          <div className="v2-section-head">
            <h2>O que você precisa saber antes.</h2>
            <p>Os limites desta versão, sem letra miúda.</p>
          </div>
          <div className="release-pairs">
            {limits.map(([title,text])=><article key={title}><h3>{title}</h3><p>{text}</p></article>)}
          </div>
        </div>
      </section>
    </main>
  </Layout>;
}
