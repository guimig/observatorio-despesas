# Ciclo A — Atualidade e confiabilidade CGU

Incidente de 02/12/2026: a coleta incremental registrada às 11h (Brasília) aceitou 12 consultas de data/fase, retornou zero documentos e não alterou o acervo. Última data documental com registros: 25/11/2026. A página oficial de origem dos dados indica despesas diárias atualizadas até 26/11/2026, em processamento até 27/11; não comprova a ausência de movimentação por UG. Fonte: https://portaldatransparencia.gov.br/origem-dos-dados.

## A1 — proteção de identidade em listagens

A listagem por data/fase, mesmo terminada com página vazia, não comprova retificação por desaparecimento. O merge rejeita omissões de identidades previamente observadas em todas as fases (incluindo aparições e observações de datas); resultados truncados continuam preservados. As rotinas isolam conflitos conhecidos sem descartar outras fases válidas. Alterações monetárias com identidade mantida seguem as regras anteriores; esta etapa não confirma disponibilidade temporal nem altera arquivos mensais existentes.

**Aceite:** testes de regressão para omissão total/parcial, aparições, relações e isolamento incremental; CI integral antes do merge. Reversão: revert do PR, sem migração.

## Continuidade

- A1: integrado na PR #294 (3f4c638, 972/972 testes).
- A2: monitor estruturado da linha oficial “Tesouro Gerencial - Despesas Diárias”; validar acesso real do runner e relação com endpoint documental.
- A3: distinguir paginação de disponibilidade, impedir que dias abertos ou não disponibilizados sejam confirmados, compatibilidade com acervo legado; revisar todos os consumidores.
- A4: fila durável reconstruível por data/fase, inclusive lacunas que ultrapassam a janela incremental; reabrir o incidente desde 26/11 sem invalidar o histórico indiscriminadamente.
- A5: integração incremental/backfill/revisão/watchdog, limites de requisições e commits.
- A6: alerta público, datas de consulta/fonte/documento/cobertura distintas.
- A7: recuperação do incidente quando a fonte avançar, auditoria seletiva de vazios históricos.
- A8: homologação integrada, documentação, monitorar recuperação real antes de afirmar normalização.

Próxima etapa: A2, seguida de A3/A4. Nenhum resultado de coleta nova é inferido a partir da execução de CI.

## A2 — metadados estruturados da disponibilidade da fonte

Em 02/12/2026, conferência externa da página oficial de origem dos dados confirmou a linha Tesouro Gerencial - Despesas Diárias, atualização até 26/11/2026 e processamento de 27/11. Não confundir a referência de processamento, previsão de próxima atualização ou horário da consulta com o limite informado de disponibilidade. O runner deve confirmar acesso real; ainda não se pressupõe equivalência com o endpoint documental por UG. Novo módulo `src/cgu-source-availability.mjs` lê exclusivamente a linha e a coluna de disponibilidade, valida datas no fuso de Brasília, rejeita duplicidade ou markup não reconhecido e não retorna data se indisponível. Uma requisição HTTPS pública, sem credenciais, sem redirecionamento, limite 1 MiB/15 s, sem HTML bruto, cache, novo cron ou alteração de acervo. Testes sintéticos de processamento, identidade da linha, datas, timeout, falha e limite. Sondagem pontual na CI desta PR será removida antes de integrar. O resultado não confirma cobertura de documentos nem autoriza promover consultas vazias. A3/A4 só após medir e definir regra de persistência/consumidores. Rollback por revert.
