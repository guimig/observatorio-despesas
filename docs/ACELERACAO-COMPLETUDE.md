# Plano diretor de aceleracao e completude — ciclo A01

Decisão de 12/12/2026: executar a recuperação mensurável do passivo antes de ampliar investigações marginais. Complementa PLANO-DIRETOR.md e QUATRO-FRENTES.md. Mantém recorte documental 2024+, UG 158459, dados públicos minimizados, preferencia por fontes oficiais e separação UO/UASG/UG. Não suspende coleta corrente, não autoriza credencial institucional nova, mudança de saldo ou banco permanente.

## Baseline verificada

Main 1a482a430b7e341dfd196e5e4f34cb058ec74e5c; runs 48952449625, 48971679145, 48971688735, 48951690520 e 48948911601.
- 36 competências; 1.060/1.076 dias encerrados com três fases completas; 16 parciais, zero ausentes; não equivale a conciliação.
- 18.150 documentos armazenados (18.149 identidades na auditoria anterior, duplicidade legada); 4.784 enriquecimentos pendentes após a última rodada; fotografia anterior: 4.843 pagamentos e 41 itens, zero liquidações pendentes.
- 906 publicações, 261 catálogos de itens, 4.387 itens, 2.346 resultados consultados; 643 compras elegíveis pendentes antes da última rodada (não confundir com diferença bruta entre totais). 7/10 catálogos aceitos, duas rejeições de layout e uma política pública; 60/60 consultas de resultados concluídas.
- 4.774 instrumentos, 484 contratos formais, 4.274 substitutivos, 16 outros; 1.886 atas. PNCP contratual 503; CGU atualidade unknown/http_405; incremental 12 fases provisórias, zero documentos.
- 6 janelas diárias CGU, 50 pagamentos/lote automático, 2 janelas PNCP e 10 catálogos/lote. Estimativas de produtividade dependem de capacidade, passivo novo e fontes.

## Etapas e gates

| Etapa | Ação | Aceite / decisão |
| --- | --- | --- |
| A01 | Medir recuperação de pagamentos por arquivo oficial diário; reutilizar sonda RAP, sem gravação | Amostra de um ZIP, data com maior passivo elegível ou data explícita; contagens de candidatos, controles previamente consultados, divergências, bytes e duração. Não pressupor data de arquivo = emissão, grupo completo ou cobertura. |
| A02 | Confirmar atualidade por arquivos oficiais recentes | Amostra 26/11–11/12, inicialmente um dia explícito por execução; confrontar data de arquivo, data documental, API e fase. Não promover checkpoint por presença/ausência isolada. |
| A03 | Comparar produtividade e decidir arquitetura híbrida | Repetir amostra em datas/coortes distintas; verificar identidades, componentes e relações com API integral; medir ganhos por byte/segundo/requisição. Só propor importador após evidência suficiente e regras de conservação; ausência não é zero. |
| A04 | Ajustar capacidade operacional CGU/PNCP | Medir últimas rodadas por fonte: sucesso, requisições, duração, 429/5xx, passivo inicial/final, novos documentos e custo. Ampliar um parâmetro por vez com rollback e respeito a limites oficiais, sem paralelizar CGU nem criar cron redundante. |
| A05 | Recuperar descrições PNCP legítimas | Reutilizar diagnóstico R59; somente controles de layout previamente qualificados, validar texto completo e manter política de privacidade, limites e rejeição de controles mistos. Testes de paginação e persistência. |
| A06 | Melhorar vinculação e separar prioridades | Auditar critério estrito de confirmação, distinguir direto/candidato; priorizar lacunas de maior impacto e manter reserva de atualizações históricas. |
| A07 | Consolidar operação e lacunas bloqueadas | Medir redução líquida por dia, falhas internas/externas, cobertura por campo; revisar workflows repetitivos, custos e armazenamento antes de remover rotinas. |

## A01 — implementação inicial

O módulo probe_payment_csv.py reutiliza o transporte e limites de probe_cgu_downloads.py (128 MiB comprimidos, 512 MiB membros descomprimidos), leitores e identidade/valores de probe_rap_csv.py. Compara grupos de pagamento conhecidos, inclusive do mesmo exercício, sem persistir linhas, valores ou identificadores. Um documento candidato exige pares observados não ambíguos e conservação de pares anteriores, mas não fica marcado como consultado: somente uma comparação de grupos com a API pode esclarecer a completude. Controle positivo usa grupos já consultados, comparando pares e centavos integralmente; diferença não autoriza substituir.

Comandos: python3 -m src.probe_payment_csv --dry-run (sem rede); python3 -m src.probe_payment_csv --day AAAA-MM-DD (uma amostra, leitura). Workflow existente Sondar arquivos oficiais diarios CGU oferece modo payment-pilot e documents. Mantido manual para evitar sondagem automática redundante; não altera nenhuma coleta regular. Sem upload, segredo ou permissão de escrita. CI inclui testes sintéticos e planejamento sem rede. Nenhuma expansão de frequência, alteração canônica ou publicação nesta etapa.

Checkpoint: baseline acima; implementação em branch feat/aceleracao-completude-a01; CI e execução real pendentes no momento da criação. Próximo: verificar PR/CI, executar amostra somente após aprovação aplicável, conferir resultado de A01; A02/A04/A05 podem avançar independentemente. Reversão: revert do PR; nenhuma migração de dados.

## Critérios de acompanhamento

Usar auditoria de cobertura e comparador de revisões já existentes, mais logs agregados de cada workflow. Reportar estoque inicial/final e redução líquida separadamente do número de consultas; não apresentar redução líquida como quantidade resolvida quando surgirem novas pendências. Não contar testes, commits ou execuções verdes como dados adquiridos. Se houver bloqueio ou baixo retorno repetido, registrar motivo e interromper novas sondagens automáticas daquela hipótese, sem descartar a lacuna.
