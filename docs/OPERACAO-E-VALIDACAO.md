# Roteiro de operação, validação e retomada — H1/H2

Registro técnico de 02/12/2026. O Observatório é projeto independente de consulta documental pública, não sistema contábil oficial. Este roteiro complementa AGENTS.md, PLANO-DIRETOR.md, INTEGRIDADE-CATALOGOS.md, ATUALIDADE-CGU.md e politica-retencao.md; não institui responsabilidade funcional nem autoriza despesas ou saldos. A cobertura, o código e as evidências das execuções prevalecem sobre este registro histórico.

## Linha de base verificável

- Main e Pages: commit 847677fc288970210af40aba71e5a699e3d588a9; CI 46924781320 e Pages 46924781119 aprovados, 1.044/1.044 testes.
- 36 competências com arquivo; 1.041/1.066 dias encerrados completos (97,65%), 25 incompletos. 17.916 registros documentais brutos e 7.692 consultas complementares pendentes (não somar como documentos distintos).
- 1.427 instrumentos (198 contratos formais, 1.226 empenhos substitutivos, 3 outros), 493 editais, 1.510 atas. D4: execução 46921441957, 8 HTTP 200, 30 contratos descobertos, cinco consultados, zero novo vínculo, quatro identidades positivas anteriores sem processo/CNPJ. Não promover candidatos.
- F2: 82 arquivos, 20.087.758 bytes sem compressão, máximo 1.170.296 bytes; meses 15.438.068, contratações 2.759.075, índices 1.212.354. Não confundir com tráfego HTTP nem tamanho comprimido do artefato. Limiares da política de retenção indicam necessidade de análise, não de exclusão nem partição automática; medir latência e memória no navegador antes de migrar.
- PR #315 (G1/G2, 8d876ba) e #316 (G3, aac23b4) abertos; o GitHub não registrou workflows ou checks para as heads. Reabertura dos dois PRs foi tentada sem alteração do código; consultar estado atual antes de agir. G3: quatro testes pontuais executados localmente com os arquivos exatos conferidos por hash Git. A CI integral e teste manual da interface ainda são necessários. O ambiente local não consegue resolver github.com para clonar o acervo. Nenhum merge de G1/G2/G3 sem validação suficiente.

## Roteiro de acompanhamento

| Evento | Evidência mínima | Encaminhamento |
| --- | --- | --- |
| Coleta agendada | Run, conclusão, janela, chamadas por fase, stopReason, alterações efetivas e barreira B5 | Distinguir rodada adiada/sem mudança/falha de coleta efetiva; não aumentar frequência nem cotas sem comparação |
| Atualidade CGU | data/operational/cgu-status.json e painel público; data declarada, observada e último dia completo | HTTP 405 ou estado desconhecido não comprova atraso, vazio nem inexistência; manter pendências e priorização A4 |
| Cobertura histórica | npm run audit:baseline / diagnose-coverage --audit-md; dia/fase, passivos por exercício, SHA | Comparar o mesmo denominador, registrar novos documentos e revisões; A8 exige evidência para identidades legadas |
| Vínculos e itens | npm run audit:four-fronts, C1/R1 e logs D1–D4 | Comparar pares novos/perdidos e origem conhecida; preservar confirmado, candidato, ausente e indisponível |
| Publicação | CI completa do SHA pertinente, Pages e verificação dos arquivos servidos | Ausência de check não é sucesso; deploy anterior não valida um commit novo |
| Armazenamento | retencao.yml e linha F2 do build real, não a fixture de testes | Examinar alertas de tamanho, latência e memória; nenhuma exclusão de dados canônicos ou reescrita de main |
| Classificação e RAP | preflight e referência oficial independente | Manter bloqueios de homologação E1/RAP; não liberar agregação monetária definitiva |

## Portas de integração e incidente de CI

1. Conferir base e head, diff, ausência de dados privados, estado de PR e mudanças paralelas. Executar os comandos do AGENTS.md: npm run check:syntax, npm test, npm run check:data, npm run build:site, npm run backfill:plan. A CI existente executa ainda auditorias e planejamentos sem chamadas de coleta.
2. Conferir checks e workflow runs pelo SHA, não apenas pelo número do PR; distinguir ausência de execução, enfileirado, cancelado, erro e sucesso. Se a automação não iniciou, registrar o incidente. Não repetir reaberturas indefinidamente nem declarar aprovação por mergeabilidade. A alternativa manual, quando este workflow estiver integrado, é Actions > Validar Observatório > Run workflow > selecionar a branch e verificar o SHA executado. O acionamento manual não coleta dados nem publica Pages.
3. Antes de mesclar outro PR que toca o mesmo arquivo, comparar alterações e revalidar a composição; se necessário atualizar a branch sem reescrever main. Usar SHA esperado da head para merge.
4. Após merge, conferir CI da main e Pages, incluindo verificação efetiva de arquivos servidos. Só então registrar produção confirmada. Em falha, investigar e reverter o PR específico, preservando dados canônicos e compatibilidade dos leitores.
5. Teste manual G: pesquisa com vários termos e CNPJ/processo/PNCP pontuados, consulta direcionada por ID seguida de alteração do termo, consulta parcial e integral, falha e recuperação de arquivo mensal de origem. Usar somente dados públicos minimizados; não interpretar ausência de resultados como ausência de despesa. Medir desempenho em desktop e celular sem criar telemetria de usuários.

## H2 — prevenção da lista de sintaxe desatualizada

Inventário na main 847677f: 296 arquivos JavaScript (154 em src/assets/scripts, 142 em test); o comando de sintaxe enumerava manualmente 111 módulos, omitindo 43 de produção, entre eles public-loaders, coverage-panel, watchdog-agenda e check-data-regression. A lista explícita podia ficar obsoleta a cada novo coletor. O comando passa a descobrir arquivos .js/.mjs/.cjs recursivamente em src, assets, scripts e test, em ordem estável, sem ler data, dist, dependências ou seguir links simbólicos encontrados durante a varredura. Executa o parser Node por arquivo sem executar o módulo, sem shell, rede ou segredo; falha ao encontrar erro, diretório ausente ou árvore vazia. Não substitui testes de comportamento, validação de esquema ou build. Três testes locais em diretórios temporários passaram, inclusive erro sintático real e módulo que lançaria exceção se executado. A CI integral do novo comando ainda precisa medir tempo e validar a árvore canônica.

A CI ganha acionamento manual, sem mudar gatilhos anteriores, permissões read-only, agenda, cotas, publicação ou coleta. Este mecanismo só estará disponível após integrar a mudança à branch padrão. Não há nova automação de produção. Rollback: revert deste PR; restaura comando e gatilhos anteriores, sem alterações de dados.

## Próxima retomada

Validar #315 e #316, integrar sequencialmente e conferir Pages; validar H1/H2 e eventual execução manual. Não criar cadeia ilimitada de PRs enquanto checks não aparecerem. Depois acompanhar A8/C2/D4 com rodadas reais, medir F2 no navegador, e reavaliar o passivo de 25 dias incompletos e de enriquecimento; E1 continua condicionado a referência oficial independente. As demais prioridades e bloqueios estão em INTEGRIDADE-CATALOGOS.md e nas issues #304, #88, #90, #29, #28, #27, #17, #4, #3 e #2. Não alterar cron ou cotas apenas para gerar logs.


## I1 — recuperação dirigida e acompanhamento do passivo (02/12/2026)

F/G/H1/H2 integrados: #317 c8e0e2a, #315 b16dbed, #316 68ae609. CI 46927938166 aprovada, 1.049/1.049 testes e 298 arquivos; Pages 46927937993 confirmou arquivos servidos. Teste manual da interface ainda pendente. 17.915 identidades, 17.916 registros, 10.048 pares, uma NE referenciada sem documento, 7.692 enriquecimentos pendentes. Cobertura 1.041/1.066 (97,65%): 19 lacunas históricas elegíveis (2024=10, 2025=6, 2026=3), seis dias com atualidade desconhecida desde 26/11 (18 fases). Nove dias sem cobertura, 16 parciais, 63 fases pendentes, seis dias retomáveis somente pelos valores de liquidação. Dry-run adaptativo seleciona os 19 dias elegíveis nas dez competências; não aumentar o lote. Última recuperação dirigida 46812640362 ocorreu antes do backfill recente e não tinha candidatos; nova NE identificada pela auditoria atual. Não afirmar que a origem foi recuperada antes de consultar. Último backfill 46920435609: 360 HTTP 200, 10 dias completos, +564 registros, +142 pares, zero exclusões; a rodada real posterior à proteção #314 ainda está pendente.

C2: última execução 46919420424 adiada pela janela, não é rodada produtiva. Última efetiva 46906621996: 120 tarefas/240 HTTP 200, +55 pares B5, -77 consultas complementares no próprio lote; a incorporação histórica posterior aumentou o passivo. Plano atual: 6.792 pagamentos e 795 liquidações pendentes no planejador (definições distintas da auditoria geral), proporção 8,54:1, ajuste extremo C2 corretamente inativo; mantém 20 liquidações e 48 pagamentos no prefixo de 120 tarefas, além de 20 catálogos e 32 históricos. Não ajustar cotas nem antecipar rodadas. D4 último 46921441957 sem novo vínculo, 8 HTTP 200. A8 estado unknown/http_405, manter issue #304 aberta.

I1: o recuperador de origens podia encerrar pelo orçamento no meio das tarefas e emitir status complete; caso de CGU_BUDGET_STOP entre a checagem e a chamada era classificado como validation_or_network. Registrar contagem planejada, tarefas adiadas pelo orçamento e interrupções dentro de tentativa; status budget_deferred quando há adiamento sem falhas de fonte. Não impor cooldown por limite operacional, preservar dados já validados e classificar como complete quando o teto for alcançado após a última tarefa concluída. Falhas HTTP reais continuam classificadas e o status partial preservado. CI passa a simular o escopo all com limite de 15, sem API, cache operacional ou segredo; não prova disponibilidade. Três testes de regressão. Sem novas agendas, cotas ou persistência. O push da mudança no recuperador ativa a rotina de recuperação já prevista no workflow; verificar seu resultado real após merge, não duplicar disparos. Rollback: revert do PR. Próximo: CI, merge, Pages e resultado efetivo da recuperação dirigida; acompanhar rodada histórica e C2/D4 existentes.
