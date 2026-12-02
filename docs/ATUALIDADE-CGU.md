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
