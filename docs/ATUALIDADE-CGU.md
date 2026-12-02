# Ciclo A — Atualidade e confiabilidade CGU

Incidente de 02/12/2026: a coleta incremental registrada às 11h (Brasília) aceitou 12 consultas de data/fase, retornou zero documentos e não alterou o acervo. Última data documental com registros: 25/11/2026. A página oficial de origem dos dados indica despesas diárias atualizadas até 26/11/2026, em processamento até 27/11; não comprova a ausência de movimentação por UG. Fonte: https://portaldatransparencia.gov.br/origem-dos-dados.

## A1 — proteção de identidade em listagens

A listagem por data/fase, mesmo terminada com página vazia, não comprova retificação por desaparecimento. O merge rejeita omissões de identidades previamente observadas em todas as fases (incluindo aparições e observações de datas); resultados truncados continuam preservados. As rotinas isolam conflitos conhecidos sem descartar outras fases válidas. Alterações monetárias com identidade mantida seguem as regras anteriores; esta etapa não confirma disponibilidade temporal nem altera arquivos mensais existentes.

**Aceite:** testes de regressão para omissão total/parcial, aparições, relações e isolamento incremental; CI integral antes do merge. Reversão: revert do PR, sem migração.

## Continuidade

- A1: proteção de identidade implementada neste PR, homologação via CI.
- A2: monitor estruturado da linha oficial “Tesouro Gerencial - Despesas Diárias”; validar acesso real do runner e relação com endpoint documental.
- A3: distinguir paginação de disponibilidade, impedir que dias abertos ou não disponibilizados sejam confirmados, compatibilidade com acervo legado; revisar todos os consumidores.
- A4: fila durável reconstruível por data/fase, inclusive lacunas que ultrapassam a janela incremental; reabrir o incidente desde 26/11 sem invalidar o histórico indiscriminadamente.
- A5: integração incremental/backfill/revisão/watchdog, limites de requisições e commits.
- A6: alerta público, datas de consulta/fonte/documento/cobertura distintas.
- A7: recuperação do incidente quando a fonte avançar, auditoria seletiva de vazios históricos.
- A8: homologação integrada, documentação, monitorar recuperação real antes de afirmar normalização.

Próxima etapa: A2, seguida de A3/A4. Nenhum resultado de coleta nova é inferido a partir da execução de CI.

## A2 — monitor diagnóstico (02/12/2026)

R19 (#293) e A1 (#294) integrados. A documentação Swagger da CGU lista endpoints documentais, sem recurso de atualidade identificado na seção Despesas Públicas. A fonte de metadados adotada é a linha de despesas diárias da página oficial; orçamento, emendas, data prevista e carga em processamento não substituem a data declarada. O adaptador valida uma única linha, data civil, periodicidade e responsável, limita tamanho e tempo de resposta e não segue redirecionamentos nem usa credencial. Falhas retornam desconhecido e não modificam o acervo. O workflow incremental imprime somente metadados e contagens; neste estágio não condiciona coleta nem altera cobertura.

Homologação: CI com fixtures sintéticas; verificar em log real do workflow se a página HTML acessível ao runner contém a linha esperada. Metadado geral não comprova sincronismo do endpoint por UG/fase. A3 deverá incorporar estados conservadores, não tratar automaticamente a data geral como certificado de completude, manter informação durável de pendências e distinguir dia corrente. A2 ainda não persiste última observação nem exibe aviso público. Reversão: revert do PR. Próxima etapa: confirmar CI e observação real; A3/A4 com estado persistente, reavaliação a partir de 26/11 e cobertura efetiva.

## A3/A4 — cobertura provisória e retomada (02/12/2026)

A2 #295 integrou; execução real 46903837381: página pública retornou HTTP 405 no runner, API documental funcionou (24 fases, 18 ocorrências, nenhum mês alterado). Não contornar restrição nem depender do HTML para a coleta. A3 usa observação positiva do monitor apenas como evidência temporal necessária, nunca como prova isolada da cobertura da UG. Na ausência de evidência, fases com paginação encerrada desde 26/11/2026 permanecem incompletas, com motivo específico `fonte_nao_confirmada`, `aguardando_fonte` ou `dia_em_aberto`. O motivo preserva a distinção frente à paginação truncada. A cobertura confirmada após nova consulta e data declarada tem `sourceThrough`; metadado não é saldo homologado. Legado anterior a 26/11 permanece nominal, sem reclassificação indiscriminada. Dia em curso não é encerrado. Reabertura automática, idempotente, de checkpoints legados do incidente altera exclusivamente metadados de cobertura e timestamps; os documentos, relações e observações não são modificados. Escritores legados não encerram pendência sem evidência temporal. O backfill consulta metadados apenas se houver datas do incidente no lote, preservando a recuperação anterior. As pendências são reconstruíveis dos JSONs mensais e permanecem elegíveis além da janela incremental. Status `awaiting_source` distingue rodada válida mas provisória de falha operacional.

Aceite: CI integral, testes de virada temporal, conservação documental, reabertura idempotente e seleção histórica após mais de sete dias. Verificar coleta real pós-merge, quantidade de fases reabertas e publicação. A4 ainda necessita política de seleção/adiamento para evitar repetição excessiva de consultas quando o monitor permanece inacessível; A5 requer persistência compacta da observação e diagnóstico de regressão da data, mecanismo autorizado alternativo para 405, e harmonização com revisões/watchdog. A6 deverá exibir motivo e contagens de pendências, separando atualidade da fonte e data do documento. Reversão: não reverter isoladamente o esquema depois de gravar novos motivos; primeiro migrar metadados de forma validada (sem declarar confirmação artificial) ou manter o leitor compatível. Próxima ação: verificar CI e execução real; A4/A5/A6.

## A4/A5 — fila seletiva e observação persistente (02/12/2026)

A3/A4 (#301, CI 46906580370) integrado em 7631a2b9. A fila é derivada dos checkpoints, incluindo dias sem arquivo e sem confirmação desde 26/11; não depende de cache. Backfill automático mantém lacunas anteriores ao incidente elegíveis; quando a fonte declara a data, libera as datas pendentes até o corte; se a fonte é desconhecida, reserva no máximo uma data antiga fora da janela incremental de sete dias por lote, em rotação. Datas recentes seguem no incremental. A seleção não declara ausência de documentos nem retira datas do passivo auditado; reconsulta manual explícita continua disponível e conservadora. Checkpoint `data/operational/cgu-status.json` guarda somente estado, instante da observação registrada e última declaração positiva, uma atualização por dia ou mudança material. Falha, regressão e estado positivo vencido (24h) não autorizam nova confirmação. Backfill reutiliza o checkpoint em vez de acessar a página repetidamente. O escritor de revisões preserva a evidência temporal já associada a fases completas e não seleciona legado do incidente sem confirmação. Sem resposta documental válida, a migração pode ainda depender da próxima coleta/backfill; não há tentativa de contornar HTTP 405. A6: publicação derivada no índice de cobertura e alerta ao usuário; A7: validar execução real e investigar fonte oficial alternativa autorizada; A8: confirmar recuperação sem forçar datas. Rollback: preservar leitor compatível com motivos e sourceThrough e o arquivo de estado; desativar apenas seleção/monitor novo se houver regressão, sem promover pendências.
