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

## Checkpoint A01/A04/A05 — 12/12/2026

A01 integrado via PR #381, merge 6145c6ab0d09953e61933307fe3d782d2b8886cc. CI 48980618474: 1197/1197 Node, 7/7 novos testes Python; CI main 48981667173 e Pages 48981667059 concluídas com sucesso. Dry-run real: 4721 pagamentos elegíveis (espécies suportadas, proprietário único) em 245 datas; primeira 2025-11-11, 211 pendentes, 83 controles. Nenhum ensaio payment-pilot identificado na listagem de 30 execuções recentes após o merge. Não contabilizar recuperação CSV. A02/A03 continuam dependentes de amostra real do arquivo, confronto com API e avaliação de completude; não existe ação de dispatch no conector atual. Usar exclusivamente o workflow manual existente, sem automações novas.

### A04 — calibração conservadora de tarefas CGU

Passivo geral observado 5284 → 4784 (redução líquida, não inferência de cobertura da fonte). Evidências de seis rodadas de enriquecimento:

| Job | Requisições HTTP200 | Tempo (ms) | Redução líquida da fila pagamentos |
| --- | ---: | ---: | ---: |
| 149875794322 | 114 | 169981 | 50 |
| 150100889364 | 116 | 172731 | 50 |
| 150319357181 | 113 | 168532 | 50 |
| 150454348805 | 128 | 190861 | 50 |
| 150562768269 | 115 | 171661 | 50 |
| 150623717773 | 116 | 172725 | 50 |

Todos com 100% de respostas HTTP200 e sem stopReason; 47,1–53,3% do limite de 240 chamadas, 35,1–39,8% do limite de 480s. Última rodada: 50 novos pagamentos vinculados, 50 novos pares com NE conhecida, zero pares perdidos. Limites internos não equivalem a quota oficial; não foi possível confirmar a quota atual do token na página oficial. Mantidos intervalo 1500ms, orçamento HTTP e duração, agenda de seis janelas, concorrência, cooldown, reservas de NE/NS/históricos e parada em restrição. Alteração exclusivamente de teto de tarefas comuns 50→60, +20% planejado, sem novo agendamento, nova infraestrutura ou ampliação de orçamento máximo. A hipótese de rendimento 60/rodada precisa ser medida; não é resultado. Manual padrão continua 15. Rollback operacional: variável de repositório CGU_AUTO_PAYMENT_LIMIT=50; escolha manual 50 ou revert deste PR. Não alterar frequência; avaliar franquia de Actions antes de ampliar novamente.

### A05 — normalização conservadora de layout PNCP

Quatro execuções 48515957552, 48601813747, 48849668720, 48971688735: 6/10, 10/10, 10/10, 7/10 (33/40); falhas de layout e política. Mantidos limites de 10 catálogos e 60 resultados, cooldown, restrições HTTP e validação integral de páginas. A05 habilita no workflow existente apenas o candidato R59 (até seis grupos TAB/CR/LF, todas as combinações de junção/separação passam a política original). Publica somente a versão que substitui layout por espaço, validada integralmente de novo. Controles mistos, inclusive bordas, textos sensíveis, excesso de comprimento ou diagnóstico inconclusivo continuam recusados. Biblioteca conserva comportamento antigo por padrão; variável PNCP_NORMALIZE_LAYOUT=false desabilita o novo ingresso. Contagem de normalizações de consultas integrais, não equivale a novos catálogos persistidos. Sem texto original, IDs, valores, logs brutos ou artefatos. Reversão de configuração não apaga catálogos já validados; revisar eventual dado problemático individualmente, não excluir automaticamente.

Estado: branch feat/aceleracao-a04-a05, alterações propostas para CI; nenhuma rodada externa nova foi disparada manualmente. Verificar CI, avaliar os primeiros resultados das rotinas existentes e comparar novas aquisições (não revisões), falhas, perda de vínculos, orçamento e custo. Só considerar ampliação PNCP após telemetria de requisições e duração adequada; não mudar dois parâmetros de capacidade da mesma fonte simultaneamente.

## Checkpoint operacional A04/A05 e implementação A06/A07 — 12/12/2026

PR #382 integrado em ceac43828fe1ba0e7d0ab5ef1f1bb5c9d40c1307; CI 48983057614 e CI main 48983675898 aprovadas com 1202/1202 testes Node; planejamento real selecionou 60 pagamentos, 2 revisões de históricos e 2 revisões de itens em 25 competências. Validação 18150 documentos, 4784 enriquecimentos pendentes, 1060/1076 dias completos e nenhum CPF integral. Pages 48983675871 e 48983695966 concluídas com sucesso.

- CGU 48983675927/job 150662124626: janela 10:17–14:17 UTC, tentativa anterior 12:00:55, razão window_already_attempted. Nenhuma consulta nova, nenhum ganho ou perda atribuível ao novo lote. Esperar próxima janela regular, sem dispatch adicional.
- PNCP 48983675882/job 150662122593: 9 novos catálogos, zero revisões, 1 rejeição description_public_policy, 60/60 resultados concluídos, 48 mudanças, 2 itens em 2 catálogos integralmente consultados com layout normalizado. Catálogos 261→270, itens 4387→4478, resultados consultados 2346→2394. Comparação direta dos dois JSONs canônicos ceac438→b864384: zero catálogos, itens e sequências de resultados perdidos; zero descrições anteriores alteradas; 47 resultados inicialmente ausentes em itens existentes e 1 em item novo. Não confundir contagem de normalizações com novas arestas financeiras. Commit de dados b864384cf923a104a1704da7482641178a920eb1.
- A01: nenhum payment-pilot na listagem das 60 execuções mais recentes. A02: página oficial https://portaldatransparencia.gov.br/download-de-dados/despesas/ confirma arquivos CSV de documentos e empenhos impactados, e https://portaldatransparencia.gov.br/download-de-dados/ informa periodicidade diária. As páginas renderizadas não confirmam data disponível nem conteúdo da partição recente. Sem ensaio do ZIP ou confronto autenticado, não alterar atualidade CGU, cobertura ou dados. A03 continua condicionada ao ensaio manual do workflow existente, sem contornar restrição do conector.

### A06 — priorização relacional dentro das cotas existentes

Auditoria de quatro frentes da CI main: 915 NEs com itens explícitos, 2171 itens, 1001 qualificados, 1169 sem instrumento qualificado e 1 ambíguo. Dos 1169 bloqueados, 797 itens sem alvo administrativo, 192 sem contexto local, 97 em 55 NEs com alvo único (26 instrumentos: 14 nunca consultados, 12 indisponíveis), 20 concorrentes, 63 fora do escopo/compra ausente. Última consulta de empenhos PNCP 48940201426: 6 completas, 14 indisponíveis, 6 referências abreviadas, zero referências integrais/novo contexto; 2 alvos de itens selecionados, zero na reserva dirigida. Não repetir falha nem transformar NE curta ou CNPJ coincidente em confirmação.

A06 preserva reserva de assinaturas CGU, revisões, exploração e cooldown. Quando nenhuma vaga dirigida abrange alvo de itens, usa no máximo uma vaga ordinária existente para o alvo único nunca consultado de maior impacto, sem aumentar lote. Nos resultados PNCP, eleva reserva relacional máxima 4→8 (sempre <= 1/4 das vagas pendentes), conservando 60 chamadas lógicas de resultados planejadas, 10 catálogos, revisão e rodízio. A última rodada reduziu resultados relacionais não coletados 107→102 e alvos distintos 97→92; 509 itens acima do maior número de seus catálogos continuam sem prova de equivalência. Confirmações de instrumentos permanecem zero. Não inferir vínculo, valor, fornecedor atual ou saldo de ata. Reversão: revert deste PR.

### A07 — telemetria reutilizando coleta e auditoria existentes

O coletor de itens PNCP passa a medir por fase as consultas lógicas, tentativas HTTP reais (incluindo retries), códigos e falhas de transporte, duração, estoque antes/depois, variação de catálogos/itens/resultados e seleção relacional. Não alterar requestPublicJSON, sua política de retries, timeout, escopo ou limite. Não persistir URLs, IDs, valores, corpos ou mensagens externas. Estoque de resultado consultado vazio não equivale a pendência. Preserva os demais logs e o grafo existente. Comparador de revisões já existente continua sendo a evidência de conservação entre commits. Nenhum novo workflow, agendamento, cache ou upload. Não afirmar que o limite de resultados corresponde ao número total de tentativas HTTP; a medição serve para decidir aumento posterior, não para autorizar aumento.

Checkpoint: branch feat/aceleracao-a06-a07 a partir de b864384; código e quatro testes adicionais para CI, ainda sem resultado real das novas reservas/telemetria. Próximo: verificar PR/CI e merge se aprovado; conferir primeira rodada CGU realmente elegível, comparar execução PNCP pós-A06/A07, A01/A02/A03 se houver amostra oficial. Avaliar custo e restrições sem aumentar frequência.

## Checkpoint A06/A07 operacional e decomposição administrativa — 12/12/2026

PR #383 integrado em a5e067feb6e08e2af1c011d87986b907cd41dbac; CI 48985351312 e CI main 49002277542 com 1206/1206 Node, Pages 49002277560 aprovada. Main de referência 01a85ba7a33c3b5612dd5f76fa2ca1dd096fddd0 (novos dados PNCP).

| Execução | Catálogos novos | Itens novos | Resultados consultados adicionais | Estoque de resultados pendentes | Tentativas HTTP |
| --- | ---: | ---: | ---: | --- | ---: |
| 49002277539 / 150721584751 | 10 | 279 | 48 | 2084→2315 | 70 (10+60) |
| 49002895256 / 150723585172 | 9 | 21 | 48 | 2315→2288 | 71 (10+61) |

Primeira rodada: 10 HTTP200 catálogo; 43 HTTP200 e 17 HTTP204 resultados; 13,810s; 1 item em 1 catálogo normalizado. Segunda: 10 HTTP200 catálogo; 35 HTTP200, 25 HTTP204 e 1 falha de transporte recuperada resultados; 35,368s; 2 itens em 2 catálogos normalizados; 1 rejeição description_layout_control_policy_blocked preservada. Ambas sem stopReason. 19 catálogos novos, 300 itens, 96 novos checkpoints de resultados; +204 pendências líquidas por ingresso de itens novos. Comparação direta de tender-items.json a5e067→01a85ba: zero catálogo/item/sequência de resultado perdido e zero alteração de descrição anterior, 86 itens existentes passaram a consultados. Resultados relacionais não coletados 102→90→82, alvos distintos 92→83→75. Não ampliar cotas até medir rodadas adicionais e limites; HTTP204 concluído não equivale a resultado positivo.

Empenhos 49002277551/job 150721853170: 14 consultas completas, 6 indisponíveis, 14 referências abreviadas, 7 contextos candidatos, zero NE integral da UG; reserva ordinária A06 selecionou um alvo nunca consultado. Não afirmar sete vínculos confirmados. CGU: nenhuma rodada efetiva do lote 60 identificada na listagem das 60 execuções recentes; A01 sem payment-pilot identificado. Status canônico unknown/http_405, verificado 2026-12-12T03:37:04.910Z. Consulta pública em 12/12/2026 à página https://portaldatransparencia.gov.br/origem-dos-dados, tabela Despesas públicas, linha Tesouro Gerencial - Despesas Diárias: fonte declara dados até 30/11/2026, carga até 01/12/2026 em atualização, previsão 02/12/2026. É evidência externa da atualidade declarada, não de disponibilidade autenticada integral da UG; não promover checkpoint nem alterar dados com base na página renderizada. A02 priorizar dias 26–30/11 quando fonte validada; A03 continua dependente do ensaio CSV manual já previsto.

### A06.2 — decomposição e recuperação de contexto administrativo

Relatório existente de contract-relation-recovery passa a separar contexto local por formato do processo (formatado, ausente, somente dígitos, outro formato) e credor (CNPJ, ausente, pessoa física mascarada, outro formato). Decompor ausência de alvo por processo não observado, fornecedor não observado/divergente, espécie ou número incompatível. Pista de consulta suplementar exige NE curta exata, substitutivo PNCP único no catálogo, compra no escopo, processo ou CNPJ coincidente e outro campo ausente, nunca conflitante. Usar no máximo a reserva ordinária já existente, somente se não houver alvo completo novo para essa reserva; não cria arestas no grafo.

Para campos locais, aproveitar uma data já selecionada ou substituir uma vaga geral do lote existente de reconsulta classificatória (8 no workflow recuperar-descricoes), preservando reservas ND/densidade e pelo menos uma vaga geral. Hash por documento/contexto e 30 dias após tentativa integral, cooldown de falha existente, proprietários únicos sem observação conflitante e dia nominalmente completo. Conferir listagem integral, ausência de omissão, identidade, data, fase, valor exatamente igual e ausência de conflito de processo/credor. Preencher só processo ausente, formato de dígitos equivalente quando a fonte fornece formato oficial, e CNPJ ausente diretamente observado. Nunca inferir por outra nota, contrato ou coincidência; não converter CPF mascarado em CNPJ. Nome não importado (entrada vazia quando ainda não existe no catálogo de beneficiários). Cobertura, itens, valores, identidades e relações preservados. Gravação atômica existente, checkpoint de contexto após persistência. Sem novo arquivo canônico, dependência, workflow, frequência ou ampliação de lote. CI deve medir decomposição e plano real; recuperação empírica exige execução e comparação de revisões.

Checkpoint de implementação: branch feat/aceleracao-contexto-administrativo, base 01a85ba7. Seis testes adicionais; CI e homologação empírica pendentes no momento do commit. Reversão por revert, sem apagar dados observados já validados. Próximo: conferir CI, registrar contagens reais das novas categorias e da reserva, comparar execução existente de descrições e empenhos; acompanhar primeiro lote CGU de 60 e piloto CSV.

## Checkpoint empirico A06.2 — 12/12/2026

Fonte: PR #384 integrado no merge dfe74b12; CI 49004140299 (1212/1212 Node) e CI main 49004297933 aprovadas; recuperacao 49004297987 (PNCP job 150728100570 e CGU job 150728100719) concluida; comparacao do catalogo contratual entre dfe74b12, c56f41b5 e 810f89d7. As contagens abaixo sao extraidas de logs e comparacoes efetivas, nao estimadas.

### Decomposicao R6 no acervo

915 NEs possuem 2.171 itens explicitos: 1.001 itens qualificados, 1.169 sem instrumento qualificado e um item com identidade de NE ambigua/ausente. Os 1.169 bloqueados distribuem-se em 533 NEs: sem alvo administrativo 321 NEs/797 itens; contexto local insuficiente 105/192; alvo unico sujeito a consulta 55/97; concorrentes 20/20; compra ausente/fora do escopo 32/63. Os 26 alvos unicos se distribuem entre 13 nunca consultados e 13 indisponiveis. Zero instrumentos confirmados por esta classificacao.

| Lacuna de contexto local | NEs | Itens | Tratamento |
| --- | ---: | ---: | --- |
| Processo em outro formato e CNPJ | 45 | 114 | Nao converter em processo formatado sem observacao oficial |
| Processo formatado e pessoa fisica mascarada | 40 | 40 | Nao converter CPF em CNPJ |
| Processo em digitos e CNPJ | 15 | 31 | Confirmar equivalencia na propria nota |
| Outro formato e pessoa fisica mascarada | 2 | 2 | Sem enriquecimento por CNPJ |
| Processo ausente e pessoa fisica mascarada | 1 | 1 | Sem enriquecimento por CNPJ |
| Processo ausente e CNPJ | 2 | 4 | Consulta direta sujeita aos gates |
| Total | 105 | 192 | 17 NEs/35 itens elegiveis a reconsulta |

| Sem alvo administrativo no catalogo PNCP | NEs | Itens |
| --- | ---: | ---: |
| Processo local nao observado no catalogo de instrumentos | 209 | 485 |
| Credor ausente ou divergente para processo observado | 65 | 183 |
| Numero do substitutivo ausente ou diferente | 47 | 129 |
| Total | 321 | 797 |

Pistas por NE curta nos 797 itens: 185 NEs/442 itens com instrumentos concorrentes, 80/191 com contexto incompativel e 56/164 sem referencia curta observada. Zero pistas parciais que atendam ao gate de reserva. Processo nao observado significa apenas ausencia de correspondencia no catalogo coletado; nao prova ausencia juridica ou irregularidade.

Dry-run canonico A06.2: 10 datas, 17 NEs, 35 itens elegiveis; uma data, cinco NEs e 14 itens selecionados para reconsulta, substituindo uma vaga geral das oito datas classificatorias; preservadas quatro reservas ND e duas de densidade. Selecao nao equivale a recuperacao.

### Resultado observado da execucao 49004297987

- PNCP: 20 instrumentos selecionados, 14 consultas completas e 6 indisponiveis; 14 linhas de NE curta, todas com PI, nenhuma referencia integral explicita da UG 158459. O confronto com documentos locais encontrou 11 correspondencias por numero e oito contextos candidatos com numero, credor, data, processo e valor compativeis. Nenhum foi promovido a vinculo.
- Comparacao por identidade no arquivo de contratos entre dfe74b12 e c56f41b5: 4.774 registros preservados, 27 para 35 linhas de contexto (+8), zero linha de contexto perdida, zero referencia integral adicionada ou perdida, status completo de 137 para 145 (+8), indisponivel de 263 para 267 (+4), 12 registros contratuais alterados. A main 810f89d7 preservava as 35 linhas e 4.774 registros. Esta comparacao nao equivale a auditoria contabil ou a validacao de novas arestas financeiras.
- CGU: cinco datas de NE consultadas para narrativa, nenhuma data de documentos financeiros e nenhuma data classificatoria concluida, uma falha registrada. Telemetria: 120 requisicoes HTTP, todas com resposta 200, duracao 181624 ms, parada request_budget. Apesar da selecao planejada, a A06.2 efetivamente revisou zero datas e recuperou zero documentos, processos ou credores; zero conflitos administrativos observados. Os 120 HTTP200 demonstram resposta, nao completude ou sucesso administrativo. Job aprovado nao comprova ganho da etapa.
- A comparacao B5 do job CGU aprovou tres arquivos modificados, preservando os 964 documentos e 683 pares financeiros da fatia analisada e sete referencias relacionadas, sem perda detectada. Isso nao demonstra preservacao de todos os indicadores de todo o acervo.
- CI main 49004297933 e Pages 49004297975 aprovadas no merge; Pages conferiu os arquivos servidos daquela revisao. Os commits de dados posteriores nao sao automaticamente homologados pela implantacao anterior. O job publicar da execucao 49004297987 foi skipped por nao ser disparo manual.

### Gargalo PNCP: 2084 para 2288

Nas duas rodadas 49002277539 e 49002895256, 19 novos catalogos trouxeram 300 novos itens, 96 novas consultas completas de resultados e aumento liquido de 204 pendencias (2084 para 2315, depois 2288). Houve 70+71 tentativas HTTP de catalogos e resultados, incluindo um retry recuperado, sem stopReason. O crescimento de estoque se explica aritmeticamente pela entrada de novas demandas potencialmente consultaveis superior ao trabalho concluido: +300 -96 = +204. A equivalencia numerica nao prova mapeamento um-para-um entre item e consulta, nem que HTTP204 represente resultado positivo. Comparacao canonica anterior ja comprovou zero itens, catalogos, sequencias de resultado ou descricoes preexistentes perdidos. Sem justificativa para ampliar cotas antes de medir novas rodadas e ritmo de descoberta.

### A01/A02/A03/A04 e atualidade da fonte

- A01: sem execucao payment-pilot identificada na amostra das 200 execucoes recentes consultadas do repositorio. Dry-run anterior de 4.721 pagamentos e 245 datas e apenas plano. Nenhum CSV real confrontado. Nao executar dispatch adicional por conector que nao o oferece.
- A02: checkpoint anterior da pagina de origem dos dados do Portal da Transparencia declara Tesouro Gerencial - Despesas Diarias atualizado ate 30/11/2026, carga ate 01/12 e previsao 02/12. Declaracao publica da fonte nao confirma disponibilidade de particionamento recente pela API nem dados completos da UG. Estado canonico CGU segue unknown/http_405. Datas 26 a 30/11 sao candidatas, nao cobertura homologada.
- A03: arquitetura hibrida continua dependente de amostras reais e confronto de grupos e campos; nao importar por suposicao.
- A04: planejamento com limite automatico de 60 pagamentos confirmado na CI anterior; nao identificada execucao efetiva do lote 60 apos integracao nas rodadas recentes. Permanecem seis janelas e demais limites. Nao extrapolar produtividade do lote de 50.

### Correcao focal de prioridade A06.2 neste PR

Constatado gargalo real: as narrativas consumiram todo o limite compartilhado de 120 HTTP antes da etapa classificatoria, anulando a oportunidade da unica data administrativa prevista. O codigo passa a tentar exatamente uma data administrativa ja selecionada pelo plano antes das narrativas; as demais datas classificatorias seguem na sua ordem apos narrativas. Mantidos planejamento de oito datas, controles de identidade/valor/fase, limites existentes, cooldown, privacidade, ausencia de novos workflows, jobs, quotas e frequencias. Teste sintetico de esgotamento de orcamento foi adicionado para verificar precedencia e conservacao. A CI e a proxima execucao ordinaria ainda precisam comprovar ausencia de regressao e efeito operacional; a mudanca nao garante recuperacao. Em caso de regressao, revert do PR sem apagar evidencias ja observadas.

Proximo: comparar logs CGU da proxima execucao ordinaria, exigir ao menos uma data administrativa revisada antes de declarar A06.2 operacional, medir campos recuperados versus conflitos e verificar diffs canonicos sem perdas; seguir com as pistas de processo em formato alternativo e ausencia de catalogo sem inferir vinculos. Nao aumentar orcamento, frequencia ou recursos externos e nao disparar sondagens manuais desnecessarias.

### Homologacao empirica pos-merge — PR #385 e primeira rodada A06.2

PR #385 integrado em 4bac67b84aa846ad073653291a8918c5f95c5498. CI do PR 49005275904: **1.213/1.213 testes Node aprovados, zero falhas e zero ignorados**, incluindo regressao de prioridade sob orcamento de uma requisicao; CI main 49005424545 aprovada. Pages 49005424652 concluida com sucesso. Esta homologacao valida precedencia e integridade local, nao recuperacao efetiva de novos campos.

Recuperacao automatica 49005424844, disparada pelo merge, concluiu com sucesso nos jobs CGU 150731752168 e PNCP 150731752541:
- CGU: o mesmo plano previa uma data administrativa com cinco NEs e 14 itens (universo elegivel de 10 datas/17 NEs/35 itens). **Uma data de contexto efetivamente revisada**, cinco documentos-alvo confrontados e cinco correspondencias, **zero conflitos**. Nao houve recuperacao de processo, CNPJ ou documento; os cinco alvos seguem elegiveis. Houve cinco datas de narrativas NE concluidas, zero datas financeiras e uma data classificatoria administrativa. Uma falha geral; zero novas classificacoes ND. **120 HTTP200, 180.290 ms, stopReason request_budget**, sem ampliacao de teto. Comprovada a chance de consulta antecipada; nao comprovado ganho de preenchimento na amostra.
- Validacao de conservacao B5 do job CGU aprovada para quatro arquivos alterados: 1.163 documentos antes/depois, 807 pares financeiros antes/depois e 65 referencias relacionadas antes/depois, nenhum removido/adicionado nessas categorias; nenhuma duplicidade ou bloqueio na fatia comparada. Nao equivale a conciliacao integral do acervo.
- PNCP narrativas: 15 contratos revisados, uma falha individual, zero avisos revisados, sem ampliacao de cotas. Nova rodada de narrativas nao e evidencia de ligacao financeira.

Consequencia: a etapa A06.2 teve **execucao real de sua reconsulta priorizada**, mas **eficacia de enriquecimento ainda nula** nessa data. Manter a reserva estrita e checkpoints/cooldown ja definidos; nao insistir na mesma data no mesmo intervalo, nao ampliar lote ou inventar processo. Para avaliar efetividade, confrontar outras datas elegiveis apos cooldown e, separadamente, investigar as 45 NEs/114 itens de processo em outro formato e 209 NEs/485 itens sem alvo PNCP, mantendo classificacoes de bloqueio e sem criar arestas. A01 sem ensaio CSV verificado, A04 sem rodada de 60 pagamentos identificada, e declaracao de atualidade CGU ate 30/11 sem confirmacao autenticada integral continuam pendencias distintas.

Checkpoint de codigo: main observada apos a rodada em 82fede37e014b32368a0da88655f7df2c5dfcad4. Confirmar HEAD, CI e Pages da revisao efetiva na proxima retomada; nunca tomar o estado desta nota por descricao garantida de producao.

## A06.3 — resultado empirico confirmado (12/12/2026)

PR #387 integrado em 0bbc3d43d099ae199b9d969178db2001bae16eab; CI 49008915130, job 150743045738: 1214/1214 testes Node, zero falhas e ignorados. CI main 49009407750 e Pages 49009407724 aprovadas. A auditoria canonica processDiagnostics conserva os grupos:
- Outro formato com CNPJ: 26 NEs/56 itens numericos com separadores; 15/53 somente digitos de comprimento diferente de 15; 4/5 quinze digitos com separadores alternativos. Total 45/114, nenhuma coincidencia literal de processo com instrumento PNCP.
- Processo nao observado no catalogo de instrumentos: 206 NEs/482 itens sem publicacao correspondente observada; 3/3 com publicacao unica e nenhum instrumento associado por identidade de compra. Total 209/485; nenhuma publicacao concorrente nessa amostra.
- Teste de conservacao, concorrencia, privacidade e invariancia das prioridades aprovado. Nenhum vinculo inferido. Ausencia no acervo nao prova inexistencia da contratacao.

A06.4: comparar exclusivamente a representacao sintatica dos cinco itens, sem alterar processo, e investigar referencias oficiais de atas/instrumentos nas tres publicacoes unicas. Recuperacao direta exige identificador oficial de instrumento; nao fabricar a partir da identidade da compra. Manter limites, cooldown e rotinas atuais. Resultados empiricos A06.4 ainda pendentes.

## A06.2 — segunda rodada observada (12/12/2026)

Execucao [49012674308](https://github.com/guimig/observatorio-despesas/actions/runs/49012674308), jobs CGU 150755441310 e PNCP 150755441073, ambos concluidos com sucesso; job publicar skipped. Logs reconsultados no conector GitHub.

- CGU: universo elegivel apos cooldown de 9 datas, 12 NEs e 21 itens (antes: 10 datas, 17 NEs e 35 itens). Uma data, 3 NEs/6 itens selecionados, tres documentos confrontados e tres correspondencias; zero conflitos, processos, credores e documentos recuperados. Os tres alvos permanecem materialmente elegiveis; nao confundir exclusao temporaria pelo cooldown com recuperacao. 120 requisicoes HTTP, 120 respostas 200, 180045 ms, parada request_budget. O lote de oito datas, quatro reservas ND e duas de densidade permanece; uma vaga ordinaria substituida, cinco datas de narrativa NE concluidas, nenhuma data financeira concluida, uma data classificatoria concluida.
- B5 CGU: tres arquivos modificados, 995 documentos, 640 pares financeiros e 65 referencias relacionadas antes/depois, zero adicoes/remocoes nessas categorias e nenhum bloqueio. B5 PNCP: 4.774 instrumentos antes/depois, nenhum adicionado/removido; 15 contratos revisados, zero avisos revisados, uma falha individual. A revisao textual nao demonstra resultado de item licitado nem identidade financeira.
- Acumulado das duas rodadas efetivas de contexto: oito documentos-alvo confrontados, zero novos campos recuperados e zero conflitos. Prioridade operacional comprovada, enriquecimento nao comprovado. Nao ampliar cotas nem repetir consultas em cooldown.

## A06.4 — correcao estrutural do PR #388

CI 49014260383 do HEAD 5d6a73ec6bf4161f9d4f418419f96d438b0bfb9d: 1214/1215 testes; falha no teste focal de equivalencia sintatica. O numero de processo nos formatos previstos por PROC tem 17 digitos (5+6+4+2), nao 15. Revisao explicita da taxonomia A06.3: a categoria historica separated_15_digits fica preservada; a nova separated_17_digits subdivide a antiga numeric_with_separators. Para comparacao historica, somar as duas ultimas categorias (inclusive suas subdivisoes por cardinalidade de instrumento literal). Os 4 casos/5 itens de 15 digitos registrados em A06.3 nao sao variantes de separadores de um processo de 17 e nao serao completados por inferencia. A06.4a contabiliza separadamente 15 digitos como invalid_digit_length e 17 digitos com ano fora do padrao como invalid_year_structure; os 17 validos podem ser confrontados apenas por igualdade de sequencia, preservando zeros iniciais. Isso nao valida digito verificador nem identidade juridica. Conservacao de NEs e itens de ambas as classes, sem alterar os grupos superiores, dados locais, prioridades ou arestas. A06.4b permanece restrita a referencias oficiais explicitas do acervo de atas, deduplicadas; nenhuma consulta, workflow, frequencia ou quota nova. Dois testes adicionais para comprimentos, zeros iniciais, concorrencia e privacidade; teste focal original mantido. Rollback por revert do commit corretivo, sem alterar acervo. Contagens empiricas da nova taxonomia e referencias oficiais pendentes da CI integral e auditoria do acervo versionado.

### Validacao empirica A06.4 — 29/12/2026

CI [52440409674](https://github.com/guimig/observatorio-despesas/actions/runs/52440409674), job 162221786834, HEAD da20a946898a627a2e071ba421d748d7d4c37364. 1217/1217 testes Node aprovados, zero falhas/ignorados/cancelados. Sintaxe, testes Python, check:data, build, planejamento e auditoria integrada aprovados. Checkout de merge de teste c486359 contra main 280e414afc6c568d87e19035fa5467ccd39bffd7; acervo auditado: 18.691 documentos, 5.450 instrumentos, 1.008 licitacoes/contratacoes e 2.015 atas. Os totais da fotografia anterior nao descrevem a versao atual.

A06.4a: 45 NEs/114 itens de outro formato e CNPJ conservados: 18/46 numericos com separadores de outros comprimentos; 8/10 separados com 17 digitos; 15/53 apenas digitos de comprimento diferente de 15; 4/5 separados com 15 digitos. Os dois primeiros grupos recompõem os 26/56 historicos. Diagnostico focal: 12 NEs/15 itens, dos quais 4/5 invalid_digit_length, 6/8 com 17 digitos sem aviso nem instrumento sintaticamente correspondente, 2/2 com 17 digitos sem aviso e com instrumentos concorrentes e credor observado. Zero candidato unico por esta comparacao; zero alteracao de prioridades, arestas ou dados. Nao confundir ausencia de aviso observado com inexistencia de compra.

A06.4b: 200 NEs/464 itens sem processo observado no catalogo de instrumentos (195/459 sem aviso correspondente e 5/5 com aviso unico e nenhum instrumento pela identidade da compra). Os cinco casos com aviso unico nao apresentam ata observada no catalogo: no_ata_observed 5/5, nenhum identificador oficial de instrumento recuperavel por esta rota. O universo de 200/464 nao e a coorte fixa de 209/485 da A06.3; nenhuma recuperacao pode ser deduzida por subtracao. Preservar concorrencia e bloqueios. Proximo: confrontar as novas rodadas ordinarias e diagnosticar cobertura de atas das cinco NEs sem novo GET manual, sem inferir instrumento pela compra ou fornecedor. Nenhum aumento de cotas ou mudanca de dados/workflows neste PR.

## Retomada A06.5/A06.6, A06.2 e A04 — 29/12/2026

Checkpoint de partida fdce7bd4f10659d7d4c5b7decf4f7ff256b47cf4, PR #388 integrado, CI main 52440741844 e Pages 52440741749 aprovados, 1217/1217 Node, 37 arquivos servidos conferidos.

- A04: execucao ordinaria [52385180451](https://github.com/guimig/observatorio-despesas/actions/runs/52385180451), job 162035488425, ENRICH_PAYMENTS=60 efetivo. 62 pagamentos tentados/concluidos, 61 alterados, 60 primeiras conferencias (59 com origem observada, uma sem), 123 requisicoes da fase; passivo 937 -> 877. Total 70/70 tarefas, zero erros, 139 HTTP200, 207289ms, sem stopReason; 11974 documentos e 8058 referencias relacionadas conservados na fatia B5, pares financeiros 10733 -> 10795, zero removidos. Nao equivale a conciliacao. Nao aumentar lote/frequencia.
- A06.2: execucao [52415561757](https://github.com/guimig/observatorio-despesas/actions/runs/52415561757), job CGU 162138094714 falhou na recuperacao textual: zero datas/NEs/itens de contexto elegiveis no plano, zero confrontos/recuperacoes/conflitos, seis falhas gerais, 120 HTTP200 em 180936ms, request_budget. Nao atribuir a ausencia de alvos a recuperacao ou concluir sucesso pelo HTTP200. Job PNCP 162138095172: 15 contratos e quatro avisos revisados, uma falha, sucesso operacional.
- Atas [52403965759](https://github.com/guimig/observatorio-despesas/actions/runs/52403965759), job 162099226866: 15/15 compras consultadas sem falhas, 194 SRP/194 verificadas, 15 sem atas observadas, 2015 atas; B5 1961 -> 2015, +54, zero exclusoes. Nenhum alvo de ata especificamente referenciada no plano. Nao atribuir essa recuperacao as cinco NEs focais.
- A07: execucao [52412587749](https://github.com/guimig/observatorio-despesas/actions/runs/52412587749): 518 -> 522 catalogos, 6214 -> 6269 itens, 3834 -> 3882 resultados consultados, pendencias 2380 -> 2387 (+55 itens -48 consultas); 40 novas linhas de resultados, 60 requisicoes de resultado (43 HTTP200/17 HTTP204), dez de catalogo, zero stopReason; B5 sem perdas. Nao equiparar resposta 204 a resultado positivo.
- A01: nenhuma execucao com modo payment-pilot identificada na amostra de 200 runs recentes ate 25/12/2026; endpoint de listagem por workflow recusado pelo conector, portanto nao prova ausencia historica. Sem novo dispatch, nem amostra CSV real verificada.

A06.5: no subconjunto no_ata_observed, separar publicacao fora da rota oficial de atas, SRP falso, SRP nao informado, checkpoints nao fornecidos, SRP sem consulta observada, consulta canonica sem ata recente ou elegivel a revalidacao pelo mesmo planAtas. Usar apenas a simulacao canonica, sem cache operacional; nao tornar vazio em inexistencia juridica. A06.6: no subconjunto com instrumentos concorrentes sintaticamente, medir cardinalidade distinta de credor exato, substitutivo com NE curta exata, referencia integral observada e compra no escopo entre os instrumentos com credor exato. Nenhum desempate, nova aresta, solicitacao externa, prioridade ou alteracao de acervo. Dois novos testes, conservacao dos subgrupos e privacidade; CI integral e resultado real pendentes. Reversao por revert do PR. A06.2 manter limites, investigar falhas sem reconsulta forcada; A01 continua dependente de amostra previamente autorizada e verificavel.

### A06.5/A06.6 — resultado empirico PR #390

CI [52441237364](https://github.com/guimig/observatorio-despesas/actions/runs/52441237364), job 162224554361, HEAD d9487eee253fd1879afa5f2377cbf967da79b8b9 contra main fdce7bd4: 1219/1219 Node, zero falhas/ignorados/cancelados; CI integral aprovada. Acervo: 18691 documentos, 5450 instrumentos, 1008 contratacoes, 2015 atas. A06.5: as cinco NEs/cinco itens sem ata observada e com publicacao unica sem instrumento pela identidade da compra aparecem integralmente em non_srp (SRP explicitamente falso no catalogo), nenhuma em fila SRP. Ausencia de ata nao e nesta fotografia uma lacuna da rota ordinaria de atas. Nao forcar consulta de atas, nao inferir instrumento a partir de aviso. A06.6: duas NEs/dois itens com concorrencia sintatica; ambos com um instrumento de credor exato, nenhum com referencia curta substitutiva nem integral da NE observada; um com compra qualificada no escopo, outro sem compra qualificada no escopo. Nenhuma prioridade/aresta produzida por essa decomposicao. Nao afirmar identidade pelo processo sintatico e credor. Proximo: no conjunto non_srp, verificar cobertura da publicacao e instrumentos por identificadores oficiais disponiveis nos coletores existentes (sem nova rota de atas); para concorrentes, confronto documental explicito por fonte autorizada, nunca desempate automatico. A06.2: investigar falhas de processamento a partir dos logs e dos checkpoints existentes; A04: acompanhar produtividade do lote atual; A01 continua condicionado ao ensaio real. Nenhuma ampliacao de quota, novo workflow ou consulta manual.

## A06.7/A06.8 e decomposicao de falhas A06.2 — 29/12/2026

Checkpoint e72590f12143ead078e78ca4d92a34bd5d3f5170 (PR #390), CI main 52441629183 e Pages 52441629338 informadas como aprovadas. A06.7 confronta os itens explicitos das NEs non_srp com o catalogo publicado da compra e o numero exato de item, discriminando catalogo nao fornecido/nao observado, item ausente/concorrente, resultados nao consultados, vazio consultado e CNPJ observado ou nao. Resultado da compra e contexto comercial, nao identificador oficial de instrumento; nenhum novo alvo ou consulta. A06.8 subdivide concorrentes com credor unico e sem NE curta/integral por tipo do instrumento, compra qualificada e outras referencias integrais observadas. Nao desempata nem altera identidade. Conservacao focal e privacidade verificadas por regressao.

A06.2: seis falhas da execucao 52415561757 nao podem ser retrospectivamente atribuidas a causa especifica pelos logs anteriores. Acrescenta taxonomia fechada por etapa e motivo (HTTP, parada orcamentaria, pagina repetida, limite de paginas, cobertura incompleta, valores invalidos, excecao de coleta/classificacao/persistencia), sem mensagem bruta, identificador ou data. O total permanece conservado; sem mudanca de consultas, cooldown, criterio de sucesso, prioridades ou cotas. A rotina ordinaria existente pode produzir as primeiras contagens reais; nenhuma execucao manual. A01, A04 e A07: manter gates e investigar execucoes novas, sem repetir coleta. Reversao por revert, sem alteracao do acervo. Validacao empirica pendente.

### Validacao empirica PR #391

CI [52442232032](https://github.com/guimig/observatorio-despesas/actions/runs/52442232032), job 162227841539, HEAD 36b0f0f50d2b963956d0409a9fe3b311f9f9e2b4: 1221/1221 Node, zero falhas/cancelados/ignorados, CI integral aprovada. Auditoria de quatro frentes com catalogos fornecidos: A06.7 conserva 5/5 itens non_srp: 3 com CNPJ do credor observado em resultado do item exato; 2 sem catalogo de itens observado. Nenhum dos cinco tem instrumento oficial identificado por essa analise. A06.8 conserva 2/2 NEs/itens: um contrato formal sem compra qualificada, um substitutivo com compra qualificada, ambos sem referencias integrais observadas e sem NE curta correspondente. Nao promover nenhum a vinculo nem afirmar identidade do objeto ou atribuicao a fornecedor. Proxima verificacao: acompanhar a cobertura dos dois catalogos ausentes na coleta ordinaria A07 e buscar identificadores oficiais de instrumentos nos acervos ja autorizados, sem novas rotas ou quotas.

A06.2: regressao de tres falhas sinteticas aprovada (pagina repetida, valores invalidos, parada de orcamento; arquivo preservado). Causas das seis falhas historicas seguem desconhecidas; primeiras contagens operacionais dependem de execucao da rotina ordinaria ja existente (gatilho push do coletor em main e agenda mantidos). A04: planejamento sem rede confirma 877 pagamentos pendentes, zero liquidacoes pendentes, 60 vagas de pagamento no prefixo, sem ajuste extraordinario elegivel. A07: 6269 itens, 3304 com resultado nao vazio; 2387 pendentes na ultima execucao observada 52412587749; nao confundir resultado vazio consultado com pendencia. Nenhuma rodada A04/A07 posterior a registrada foi observada na listagem de 60 runs, portanto sem novos resultados operacionais atribuiveis.

A01: dry-run do mesmo CI, sete testes Python aprovados, 872 pagamentos elegiveis pendentes em 105 datas; data prioritária 2025-12-02, 84 pendentes e 157 controles consultados. Nao houve leitura de ZIP. Correcao da documentacao anterior: o workflow .github/workflows/sondar-arquivos-cgu.yml (payment-pilot introduzido no PR #381) foi removido expressamente pelo commit [27edc2a](https://github.com/guimig/observatorio-despesas/commit/27edc2ade024d15c153d7993b3affab9b0587072) de 21/12/2026, consolidacao de workflows; ausencia verificada no HEAD atual. O modulo src/probe_payment_csv.py e o dry-run permanecem. Nao reintroduzir workflow ou acionar alternativa de rede sem avaliar a decisao superveniente e o teto autorizado. Ensaio real A01 e consequentes A02/A03 seguem bloqueados pela falta de rota operacional elegivel; conector nao oferece dispatch. Nenhuma coleta forcada.
