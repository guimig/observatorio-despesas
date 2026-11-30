# Dimensão orçamentária integrada — plano de implementação (30/11/2026)

## Escopo aprovado

Série institucional anual UO 26422 desde 2009, conforme disponibilidade; histórico legado de empenhos UG 158459 de 2014–2023. Exceção apenas para agregados históricos e índices de inflação. FIRST_YEAR=2024 permanece para documentos, classificações detalhadas, contratações, relacionamentos e origens de NE. Emendas, CATMAT/CATSER, pesquisa de preços, Tesouro Gerencial e STA permanecem adiados.

## C1 — fundação sem redundância

- Reutilizar a consulta monetária SIOP já validada experimentalmente: opção histórica explícita apenas para totais anuais UO. Tratar métricas ausentes, revisão de zero de 2009, data-base e exercício em andamento. Valores observados não são homologação contábil.
- Importação única de 120 agregados mensais locais 2014–2023, commit EmailBackupHub 70013fe16a4bc36d7d8689521c5653badfb2cf0b, blob 044b8d8d781b1d60787e8032e58ea8f0f131bb18. Conferidas somas e contagens contra os dez totais anuais do experimento. Arquivo contém somente competência, centavos e contagem, sem dados de 2024+, documentos, totais anuais redundantes ou valores corrigidos. Não baixar CSVs nacionais novamente. Fonte CGU original: https://dadosabertos-download.cgu.gov.br/PortalDaTransparencia/saida/despesas-execucao/AAAAMM_Despesas.zip. Não equiparar movimentos mensais à API documental sem validação.
- SIDRA: índices mensais IPCA (1737/2266) e INPC (1736/2289), Brasil, desde dezembro/2009. Calcular valores reais em memória em camada comum. Para histórico local, corrigir cada mês; para SIOP anual, índice de dezembro/última competência como aproximação explícita.
- Catálogos monetários mínimos em homologação, fora de Pages até validação. Primeira campanha manual/merge, limitada por chamadas, tempo e falhas; preservar última observação válida, sem gravar payload bruto ou novos segredos. Não alterar coletas CGU, PNCP ou Compras.gov.br.

## C2 — validação e primeira interface

Conferir resultados reais e metodologia do SIOP com consulta oficial e o experimento (mesma fonte não equivale a conciliação independente). Revisar zero de 2009 e índices. Publicar apenas dados validados, com origem e data-base, tamanho medido e build/verify. Orçamento: série histórica institucional/local e visão orçamentária, sem repetir tabelas de Despesas. Para 2024+ derivar série local da CGU apenas com cobertura e semântica suficientes; não importar série concorrente nem concatenar valores incompatíveis. Sem saldo local derivado da UO.

## C3 — detalhe institucional a partir de 2024

Sondar agregados por ação, GND e programa, depois função/subfunção, fonte e PO/localizador quando disponíveis. Reutilizar dicionário. Confrontar cada dimensão com total institucional; dimensões são visões alternativas, não parcelas somáveis entre si. Guardar apenas granularidade necessária, sem produtos cartesianos. Carregar sob demanda.

## C4 — cruzamentos e navegação

Reutilizar assets/budget-classification.js, quality.js e integrated-trajectory.js. Chave por exercício e código/contexto. SIOP não preenche classificação ausente por suposição. Comparar UO e UG lado a lado, respeitando exercício de origem, fase, cobertura, RAP e múltiplas classificações sem rateio. Sem participação percentual quando conceitos/períodos incompatíveis. Navegar de Orçamento para Despesas com filtros e daí para Contratações; não duplicar tabelas nem grafo.

## C5 — operação e critérios de aceite

Depois da sondagem, definir frequência e unificar chamadas SIOP/SIDRA quando vantajoso, preservando rotinas existentes. Cada PR exige: fonte canônica única por informação, cálculo compartilhado, sem duplicação documental, sem métricas redundantes, crescimento de JSON e artefato medido, índices derivados só com benefício comprovado, testes de recorte, falhas, privacidade, idempotência e CI/Pages. Reverter o incremento e seus catálogos específicos se necessário, sem apagar acervo original.

## Registro de homologação C1 — 30/11/2026

A [campanha 46485171003](https://github.com/guimig/observatorio-despesas/actions/runs/46485171003) gravou as cinco métricas de todos os 18 exercícios SIOP (2009–2026), 3.777 bytes. Valores empenhados e contagem de itens dos 17 exercícios encerrados coincidem com o experimento EmailBackupHub; 2026 atualizado, 2009 segue review_zero (dois itens). Isto comprova reprodução da mesma fonte, não conciliação independente. O legado local tem 120 competências e 6.159 bytes. IPCA e INPC ficaram indisponíveis; nenhum catálogo de índices foi gravado. A CI e o deploy anteriores passaram, mas a situação parcial não autoriza publicar série real.

Correção C2: diagnosticar as falhas por interface e HTTP/formato/cobertura sem payload; tentar no máximo uma alternativa oficial IBGE Agregados v3 para a mesma tabela/variável Brasil quando aplicável, sem inventar índices nem manter duas séries. As duas interfaces convergem no catálogo canônico; validar identidade, continuidade e regressão. Em push com catálogo SIOP já presente, executar somente recuperação de índices; por acionamento manual pode-se escolher campanha completa. Não criar cron novo. A próxima entrega de UI exige conferir os índices reais, referência e amostras corrigidas; 2009 não apresentar como ausência de despesa.

### Segunda tentativa — precisão dos números-índices

A [campanha 46485864912](https://github.com/guimig/observatorio-despesas/actions/runs/46485864912) preservou o SIOP (zero consultas) e rejeitou IPCA/INPC nas duas interfaces por `invalid_sidra`. A CI e o deploy passaram. Hipótese técnica a verificar com nova resposta real: limite anterior de seis casas decimais incompatível com número-índice publicado com até 13 casas; eventuais marcadores de indisponibilidade também eram rejeitados sem distinção. Esta alteração mantém decimais exatos até 18 casas em forma canônica (zeros finais não alteram o número), BigInt para cálculo e arredondamento apenas do resultado em centavos. Marcadores oficiais no fim não geram zero; lacunas internas impedem a série. Diagnósticos restritos a tipo, competência e escala, sem payload. HTTP 401/403/429 não autoriza fallback. Sem mudança do escopo ou publicação antes de conferência dos dados reais.

### Terceira campanha e entrega C2 — seção Orçamento

A [campanha 46486436752](https://github.com/guimig/observatorio-despesas/actions/runs/46486436752) recuperou 203 competências contínuas por índice, dezembro/2009 a outubro/2026, pela própria interface SIDRA, sem chamadas SIOP. O catálogo tem 14.281 bytes; com os 3.777 bytes SIOP e 6.159 bytes legados, o total é 24.217 bytes. A execução e o deploy do PR 238 passaram. O diagnóstico não isolou a causa anterior entre precisão e marcadores; a combinação de tratamento corrigido resolveu a consulta.

Comparação com EmailBackupHub (mesma fonte, não conciliação independente): todos os 16 exercícios 2010–2025 coincidem nos valores empenhados nominais e corrigidos por IPCA/INPC a centavos. Amostras locais 2014 e 2023 coincidem nos três valores. Referência comum outubro/2026. 2009 permanece review_zero (não plotar; não inferir ausência de despesa); 2026 parcial e referência defasada em relação à data-base SIOP de 29/11.

A nova seção Orçamento carrega sob demanda os três catálogos validados, com seleção de abrangência, indicador e deflator; gráfico nominal/real, tabela de apoio e cinco métricas nominais anuais UO. Histórico local apenas 2014–2023, link para Despesas 2024+, sem duplicar documentos, tabelas de execução, cálculos de classificação ou grafo. O build exige os três catálogos válidos para incluir o conjunto histórico e o verificador Pages compara os arquivos efetivamente servidos. Publicação exclusivamente informativa, sem conciliação contábil independente ou saldo local. A interface diferencia dado indisponível, ano em revisão e ano parcial. Nenhum novo cron, dependência ou coletor documental. Atualização posterior permanece nas rotinas existentes, sem criar reconsultas concorrentes.

C3 permanece pendente: sondar agregados por ação, GND e programa desde 2024 e exigir conciliação com os totais SIOP antes de cruzar com a UG. Antes de concatenar séries locais de 2024+, validar semântica e cobertura CGU. Rollback: reverter PR da interface/allowlist sem remover catálogos ou acervo histórico original.

### C3 — primeira sondagem do detalhamento monetário

PR C3 inicia consulta de uma granularidade única, composta por combinações **observadas** (ação, programa, GND) do item orçamentário SIOP, somente UO 26422 e exercícios 2024–2026. Não cruzar dicionários por produto cartesiano, armazenar rótulos novamente nem gerar três séries monetárias redundantes. As três dimensões compartilharão uma agregação canônica; rótulos serão recuperados do dicionário vigente. Grupos sem código ficam explícitos, sem inventar classificação. Cada consulta usa as mesmas métricas, validações em centavos e transporte da série anual, com limites de 512 grupos, 512 KiB, 25 segundos e no máximo três chamadas. Comparar data-base, contagem total/distinta e soma exata das cinco métricas ao catálogo anual existente. Se houver mudança de data-base, divergência ou truncamento, não atualizar a referência automaticamente nem publicar. Resultados de sondagem são somente contagens, status e tamanho estimado, sem persistência de grupos ou payload. Uma classificação ausente não implica zero financeiro. Confirmação da soma com a mesma fonte não equivale a conciliação contábil independente. Nenhum cron novo; workflow leitura apenas, manual ou uma vez no merge. Próximo incremento, após resultado real: decidir catálogo compacto por exercício, reutilizar totais/dicionário e UI; somente então cruzar com a CGU. Revert do PR não altera acervo.

### Resultado C3 inicial e diagnóstico dirigido

A [sondagem 46489125856](https://github.com/guimig/observatorio-despesas/actions/runs/46489125856) recuperou, respectivamente para 2024/2025/2026, 15/16/18 combinações, 14/15/17 ações, quatro programas e três GNDs por ano. Os 1.081/1.005/1.016 itens coincidiram com o catálogo anual, sem códigos ausentes. Estimativa de armazenamento 2.571/2.719/3.074 bytes. Mesmas datas-base e dotações inicial/atualizada em todos os exercícios, mas divergências em liquidado/pago nos três anos e também empenhado em 2026. Resultado bloqueado, não armazenado. A segunda sondagem acrescenta diferenças monetárias assinadas em centavos e, somente diante de divergência/data-base distinta, uma nova consulta anual sem agrupamento de classificação. Limite seis chamadas; interromper em 401/403/429. Se o total recente coincidir com grupos, investigar desatualização/revisão do catálogo; se confirmar divergência, investigar semântica/precisão da agregação na fonte. Nenhuma tolerância artificial, substituição automática ou publicação; o status principal continua bloqueado até resolver a referência canônica.
