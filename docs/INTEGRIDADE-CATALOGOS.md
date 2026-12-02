# Programa B — integridade de catálogos e prevenção de regressões

Plano diretor de consolidação de 02/12/2026. Linha de base R19: 16.863 documentos e 9.436 pares financeiros, 1.426 instrumentos, 492 editais. A1 #294 integrado (972/972). A2 #295 integrado em paralelo, commit 7d6da9d. Sondagem independente #296 (run 46903710239, 977 testes) verificou HTTP 405 do runner na página oficial de origem dos dados da CGU; a consulta pública externa indicava 26/11/2026 disponível e 27/11 em processamento. PR #296 encerrada sem merge para evitar módulo duplicado; A3/A4 ficam na frente A. Não usar a falha como prova de atraso/zero ou contornar restrição.

## B1 — proteção de listagens completas de contratos e editais

R18 preservava lotes mensais parciais por CNPJ; mergeProcurement e mergeNotices ainda podiam substituir o conjunto de registros por resposta aparentemente integral sem verificar identidades omitidas. A contagem declarada e a paginação estável não comprovam exclusão. B1 compara identidades do escopo mensal (fonte/competência ou competência/modalidade) e rejeita lote completo que omite identidade já observada, inclusive substituição com contagem igual. A reconsulta com omissões contradiz o fechamento: reabrir somente o checkpoint afetado como parcial com contagem de registros preservados, sem atualizar campos ou incorporar novas identidades daquele lote. Lotes válidos de outros escopos continuam. Identidade repetida ou deslocada entre escopos também rejeita o lote, sem degradar evidência prévia somente por resposta estruturalmente inválida. Preservar campos, vínculos e registros de outros períodos. Retificação da mesma identidade segue as regras anteriores. Não tratar omissão como cancelamento. Nenhuma migração/schema, aumento de cota ou cron. R18 e incorporações diretas não modificadas. A recuperação de publicações PNCP por checkpoint não limpa fila se merge rejeitado; mantém arquivo anterior.

Telemetria fechada por fonte/mês/modalidade e contagens de omissões, registros preservados, recebidos e duplicados; nenhum identificador no resumo. Conflito de merge não é sucesso operacional. Cinco testes sintéticos; rollback por revert, sem apagar acervo.

## Continuidade

- B2: examinar e proteger atas, participantes, itens e resultados; identificar exclusão comprovada versus desaparecimento.
- B3: detectar duplicidade de identidade entre páginas PNCP, não confundir subitens com identidades.
- B4: explicitar protocolo de revisão de retificações e omissões.
- B5: validação comparativa de alterações antes do commit, sem nova base.
- B6: consolidar documentação e rollback; coordenar com ciclo A e R19.

A seguir C: produtividade por requisição e passivos financeiros. D: rastreabilidade de contratações; E: classificação e gates contábeis; F: desempenho e partição de artefatos; G: consulta; H: governança. Gráficos e integração com Tesouro/STA continuam suspensos.

## B2/B3 — proteção de atas, papéis e paginação PNCP

B1 integrado na PR #297, 981/981 testes (a37fd30). Auditoria do código: `collect-pncp-atas.mjs` já rejeitava omissão de ata, porém `mergeAtas` aceitava substituição direta; B2 centraliza a proteção no armazenamento sem alterar a estrutura. Cancelamento explícito com mesma identidade continua incorporável. Resultados licitados (`applyItemResults`), catálogos de itens (`applyTenderCatalogRevision`), detalhes de ARP (arquivos/instrumentos/itens) e unidades de ARP já protegem identidades anteriores: não replicar mecanismos. Participações: não apagar papel confirmado ou candidato por ausência em reconsulta. Permitir passagem do mesmo papel candidato a confirmado apenas quando o normalizador fornecer confirmação; não alterar regras de atribuição de campus. Rejeitar contagem declarada inválida e linhas sem CNPJ/papel reconhecido, sem inferir ausência. Sem mudança de cache, cron, cota, schema ou dados canônicos.

B3: paginação de contratos/editais PNCP compara também identidade oficial de cada linha; rejeita sobreposição entre páginas e duplicata na mesma página mesmo que total bruto concorde. Se um envelope declara totalRegistros, presença e valor precisam ser estáveis em todas as páginas. Não impor identidade PNCP ao Compras.gov. Recuperação integral mensal exige CNPJ correspondente, como R18. Sete testes sintéticos, incluindo cancelamento explícito, preservação de papel, dados incompletos, sobreposição, contagem e escopo. Reversão por revert. Não realizar sondagem extra para testar disponibilidade da fonte. Próximo: B4/B5 (protocolo de divergência e barreira de regressão pré-commit); C após medição real de enriquecimento. A2 permanece diagnóstico com bloqueio de acesso HTTP 405 observado.
