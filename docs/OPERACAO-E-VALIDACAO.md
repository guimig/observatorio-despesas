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
