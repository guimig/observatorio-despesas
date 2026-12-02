# Auditoria de evidencias documentais de restos a pagar na CGU

## Resultado autenticado inicial — 22/11/2026 (run 45096228750)

A primeira auditoria da PR #108 foi concluida com sucesso, em quatro documentos UG 158459:

| Perfil de documento | Vinculo a NE anterior | Evidencia no endpoint impactados |
| --- | --- | --- |
| NS / fase 2 | Sim | Todos os cinco campos consultados com valor zero na linha |
| DF / fase 3 | Sim | `valorRestoPago` positivo; demais campos zero |
| NS / fase 2 | Nao (mesmo exercicio) | `valorLiquidado` positivo; demais zero |
| DF / fase 3 | Nao (mesmo exercicio) | `valorPago` positivo; demais zero |

**Interpretacao:** ha evidencia real de que o recurso distingue um pagamento
atribuido ao campo de RP pago de um pagamento do exercicio. Isso nao prova,
isoladamente, inscricao individual ou pagamento integral da NE, nem
homologa RP processado/nao processado. A amostra nao encontrou campo
`valorRestoCancelado` positivo, mas quatro documentos nao bastam
para afirmar ausencia de cancelamentos.

## Proxima etapa — amostragem estratificada e comparacao por exercicio

A consulta permanece **somente leitura** no runner GitHub Actions, usando
`CGU_API_KEY` no ambiente e sem gerar bases, snapshots ou arquivos novos de
dados. O novo limite e **ate 18 documentos** por execucao, **ate quatro paginas
por documento**, com intervalo de 650 ms entre documentos, alem dos retries
ja previstos no adaptador CGU. A agenda continua apenas manual e por push
dos arquivos tecnicos da auditoria; nao ha novo cron.

A escolha e estratificada em NS, OB e DF, priorizando documentos com
relacao publica a NE de exercicio anterior e mantendo controles com NE do
mesmo exercicio. Um ID de documento so entra uma vez no lote.
O vinculo do acervo serve apenas para selecionar a amostra.

Cada linha da resposta de `/despesas/empenhos-impactados` e classificada
segundo o **ano inscrito no codigo SIAFI completo do empenho retornado**:
`prior`, `same`, `future` ou `unknown`. Identificador abreviado,
de outra UG ou ausente permanece `unknown` e nao e atribuido por inferencia.
O ano compara documento amostrado e empenho explicitamente associado na
mesma linha; nao se confunde com ano da consulta ou competencia do JSON.

Para cada perfil sao registradas somente contagens dos campos
`valorLiquidado`, `valorPago`, `valorRestoInscrito`,
`valorRestoCancelado` e `valorRestoPago` em categorias
`missing`, `invalid`, `negative`, `zero`, `positive`.
As categorias sao sinais de valores brutos **da fonte**, nao classificacao
contabil; nenhum montante ou identificador e impresso ou gravado.

Uma pagina terminal vazia conclui a **paginacao daquele documento**,
nao todo o historico da NE. Resposta vazia no inicio e distinta de campo
financeiro zero. Falha, limite de paginacao, duplicidade e formato inesperado
produzem estado indisponivel ou parcial, sem atestar inexistencia de despesa.

## Dependencias e limites para indicadores

- Verificar a semantica dos cinco campos, sinais, estornos e granularidade em
  amostras oficiais SIAFI/Tesouro Gerencial, especialmente RP processado e nao
  processado e cancelamentos efetivos.
- Procurar amostra **real** de cancelamento/estorno de item de NE no historico
  CGU; isto e diferente de `valorRestoCancelado` nos documentos impactados.
- Confirmar inscricao, pagamento e saldo atual por fonte contabil apropriada,
  com competencia, demonstrativo, ano de inscricao e validacao da CEOF.
- Nao somar campos de diferentes linhas/documentos para inferir saldos;
  nao inferir NS paga por DF/OB; nao incluir cards financeiros ate conciliacao.
- A issue #29 permanece aberta. Reverter a PR remove apenas diagnostico,
  workflow e testes, sem apagar historico nem alterar JSONs canonicos.

## Controle de execucao

Verificar em CI: sintaxe, testes unitarios, esquema/privacidade e Pages.
Apos merge conferir o run autenticado e registrar se houve valores positivos
de `valorRestoInscrito` ou `valorRestoCancelado` **por tipo de documento e
coorte**, sempre sem divulgar montantes individuais. O resultado e exploratorio:
aumentar o numero de amostras nao transforma a evidencia em reconciliacao.


## 27/11/2026 — Evidência de inscrição e componentes de impacto

No JSON de 2024-12, a análise encontrou 42 ocorrências do rótulo oficial
`INSCRICAO EM RP` em 35 itens de 34 NEs de 2024, todas com data documental
2025-01-11. Sete itens apresentam duas linhas indistinguíveis de inscrição
e também inclusões originais repetidas. A data da fonte não comprova o
exercício contábil de inscrição; não somar essas ocorrências, nem eliminar
linhas canônicas sem identidade oficial. O classificador derivado reconhece
o rótulo qualificado, preservando `type:other` dos JSONs históricos e o
bloqueio de reconstruções aritméticas ambíguas.

O enriquecimento de liquidações/pagamentos passa a preservar os cinco
campos de impacto em `relations[].impactComponents` por par documento/NE:
`liquidatedCents`, `paidCents`, `rpInscribedCents`, `rpCancelledCents`,
`rpPaidCents`, mais contagens `rowCount` e `repeatedRows`. Somente após
paginação completa; campo omitido/inválido/overflow ou linhas
indistinguíveis tornam o componente indisponível (null), nunca zero.
Mantém `cents` e todos os indicadores legados intactos; as novas evidências
não autorizam calcular saldo, inscrição contábil ou modalidade RPP/RPNP.
A telemetria agrega somente contagens, inclusive duplicidades.
Uma vaga da revisão documental existente por fase/competência prioriza
vínculos interanuais sem componentes completos, respeitando cooldown,
rodízio, cotas e agenda atuais. Não altera dados manualmente, não adiciona
fonte, base, credencial ou rotina de publicação. O código de coleta de
valor documental original continua legado; a fila de enriquecimento
recupera os componentes progressivamente. Saldos seguem indisponíveis.

Validação: testes de componentes, campos ausentes, zero explícito, sinais,
páginas incompletas, duplicidade e compatibilidade mensal. Homologação
contábil e confronto com arquivos oficiais continuam pendentes. Rollback:
reverter o PR após remover apenas o campo opcional impactComponents dos
JSONs que tiverem sido enriquecidos (preservando cents e relações).


## Sondagem dirigida de duplicidades e componentes — 27/11/2026

A investigação da issue #29 passa a reconsultar diretamente os itens com
rótulo de inscrição já identificado, dando prioridade às duplicidades
conhecidas (até 10 itens, com pelo menos um controle se disponível).
Somente NEs desde 2024, de proprietário único e sequenciais inequívocos.
A mesma rodada seleciona até seis documentos NS/OB/DF com relações
interanuais explícitas, priorizando os associados às inscrições repetidas,
depois às demais inscrições, com alternância entre fases.

A rotina compara multiconjuntos de movimentos armazenados e respostas
novas normalizadas, distinguindo repetição idêntica no conteúdo bruto,
diferença entre linhas normalizadas iguais e presença de campos adicionais
de identidade. Os campos adicionais são pistas, não chaves homologadas.
Somente paginação terminal completa permite a análise. Não deduz
duplicidade contábil por igualdade de valores, nem apaga registros.
Nos impactos compara pares conhecidos, valor legado, cobertura dos
cinco campos, sinais e possíveis linhas repetidas, separados por fase.
Consultas vazias, falhas e pares ausentes não são interpretados como saldo
zero. Logs e sumários contêm exclusivamente contagens agregadas.

Workflow sem cron, disparo manual ou alteração do código de diagnóstico
integrada à main. Usa grupo de concorrência da coleta CGU, sem gravar
JSON, com teto de 48 requisições inclusive tentativas, 4 minutos, intervalo
mínimo de 1,5 segundo e quatro páginas por consulta. Não amplia cotas das
coletas regulares. A simulação `node src/audit-rap-targeted.mjs --dry-run`
não consulta API. Testes reproduzem repetição literal, linhas com identidade
adicional, alterações de multiplicidade, página repetida e campos ausentes.
Confronto com arquivos oficiais e validação contábil continuam pendentes.
Rollback por revert, sem migração ou alteração de dados.


## Recuperação priorizada e rodízio — 27/11/2026

O diagnóstico pós-merge da PR #198 (run 46094349948) encontrou 54 NEs
de 2024, 55 itens com 72 ocorrências de inscrição, 17 repetições em 17
itens e 349 pares documentais interanuais, ainda sem componentes novos.
A primeira sondagem dirigida e a coleta estavam enfileiradas, portanto
não há conclusão sobre a origem da duplicidade.

Reserva global de até 20% (mínimo uma vaga quando a fase possui vagas)
dos lugares não protegidos de liquidação/pagamento, sem aumentar o total.
Preserva prioridades de vínculos relacionados/contratos e alternância com
catálogos e históricos. Prioriza primeira coleta dos componentes, com
reserva de origem 2025 quando houver pelo menos duas vagas; componentes
parciais seguem revisão normal e cooldown. Reconsulta dirigida que omita
ou altere valor de vínculo anterior é isolada para investigação, não
publicada como correção do saldo. Telemetria distingue pares sem campos
de pares parciais por exercício da NE.

A auditoria usa janela determinística por número de execução, mantendo
o limite de dez itens e seis documentos, com até dois itens de NEs de
2025 ainda sem inscrição identificada e preferência por vínculo posterior
explícito. Preserva controle e rodízio das duplicidades. Não há novo cron,
orçamento HTTP, banco ou publicação de saldo. Rollback por revert.


## Resultado autenticado e trajetória documental — 27/11/2026

Run 46094349965: 32/32 HTTP 200; dez históricos completos com o mesmo
multiconjunto armazenado. Sete grupos de inscrições repetidas já eram
literalmente idênticos na resposta bruta da API; não foram encontrados
campos adicionais de identidade distintos. Dois itens de origem 2025
não apresentaram inscrição nesta amostra. Seis documentos financeiros
completos, seis pares anteriores conferidos e valores legados coincidentes.
Três pares de pagamento com valorRestoPago positivo; os seis tiveram
valorRestoInscrito e valorRestoCancelado explicitamente zero. A amostra
não estabelece identidade contábil nem ausência de outras inscrições.
Run 46094097382: 111 consultas concluídas sem falha, 240 HTTP 200;
67 NEs de 2024, 68 itens, 87 ocorrências, 19 repetições; 365 pares
interanuais, dez com os cinco componentes disponíveis. Continuar rodízio.

A trajetória documental derivada em assets/rap-trajectory.js não altera
JSONs nem cria base. Agrupa ocorrências idênticas por NE integral e
sequencial, conserva multiplicidade e valor por ocorrência, sem totalizar.
Bloqueia componentes quando identidade, par, consulta ou aritmética não
sustentam a evidência. Vínculos interanuais são candidatos; evidência
explícita requer rótulo qualificado ou campo RP não zero confirmado.
Não presume exercício de inscrição pela data, modalidade RPP/RPNP,
saldo ou ligação NS-OB. Ausência de campo não é zero. A interface
reutiliza a aba Trajetória, filtro por origem/evidência e ficha da NE
com componentes por documento e cobertura das competências carregadas.
Não cria cron, chamadas autenticadas, importação nem dados paralelos.
Rollback por revert. Confronto com CSV oficial diário permanece pendente;
a fonte é atualizável, não um razão contábil ou sequência imutável.


## Confronto efêmero com arquivos diários oficiais — 27/11/2026

Fonte oficial: https://portaldatransparencia.gov.br/download-de-dados/despesas/
e dicionário https://portaldatransparencia.gov.br/dicionario-de-dados/empenhos .
O Portal identifica ItemEmpenhoHistorico, Liquidacao_EmpenhosImpactados e
Pagamento_EmpenhosImpactados. O dicionário informa que a planilha de
empenho corresponde à última alteração, não a uma sequência imutável de
eventos; ausência em determinada data não demonstra inexistência de RAP.

A rotina `python3 -m src.probe_rap_csv` reutiliza o download limitado
existente (128 MiB comprimido, 512 MiB dos membros selecionados por
arquivo; processamento sequencial temporário, sem extração persistente).
No máximo duas datas por execução: data mais frequente de inscrição
observada no acervo e data mais recente de pagamento de RAP com
componente conhecido; entrada manual opcional para uma única data.
Sem cron ou credencial. Respeita bloqueios HTTP e não cria artefato.

Cabeçalhos candidatos são uma lista fechada a confirmar na fonte real,
não equivalências homologadas: ambiguidade ou falta de campos resulta
em status explícito. Não imprime cabeçalhos desconhecidos. Identidade
integral da UG 158459 desde 2024 ou junção pelo ID interno oficial
inequívoco do mesmo pacote com documento pai. Nunca usa NE abreviada.
Histórico compara multiconjuntos do rótulo qualificado, sequência,
data, quantidade, valor unitário e centavos, sem somar inscrições.
Impactos comparam cada campo disponível por par interanual; linhas
indistinguíveis e campos inválidos bloqueiam agregação, zero explícito
é distinto de ausência. Diferenças são somente pistas de investigação,
não retificação do dado canônico. O resultado não confirma modalidade
RPP/RPNP, cancelamento ou saldo contábil.

Run 46095256027: 74 NEs, 75 itens, 97 ocorrências de inscrição, 22
repetições; 365 pares interanuais, 32 com os cinco componentes e 333
ainda sem componentes. 240 HTTP 200, 108/109 consultas processadas.
Nenhum valor positivo de RP inscrito/cancelado no conjunto de 116
pares com componentes. Não confundir ausência de valores positivos
no acervo enriquecido com ausência de operações na fonte.

Testes sintéticos de equivalência de multiplicidade, junção interna,
ambiguidade, campos ausentes e divergência. Sondagem real e confirmação
do layout CSV ainda pendentes; rollback por revert sem migração.


## Confronto real e nova seleção de arquivos — 27/11/2026

Run 46096315794: ambos ZIPs HTTP 200, inspecionados. Em 11/01/2025,
arquivo de 8.403 bytes, nenhum dos 75 itens-alvo encontrado com inscrição.
Em 16/11/2026, nove pares interanuais conhecidos com campo RAP pago
positivo, dos quais dois com componentes API; seis comparações de
campos (pago, RAP inscrito, RAP pago) coincidentes. Sete pares conhecidos
ainda sem componentes API. Nenhuma linha ambígua nos nove pares.
Campo de cancelamento não reconhecido nos dois CSVs; isto não comprova
zero ou inexistência de cancelamentos. Dicionário oficial de empenho
confirma que o documento permanece na planilha da última alteração.
A modalidade e o saldo contábil permanecem não homologados.

A seleção deixa de insistir na data da operação: usa datas da listagem
e observações da NE como pistas, alternando coorte com inscrição
conhecida e NEs de 2025 ligadas a execução posterior, por número da
execução. Segunda vaga: datas com pares pendentes, privilegiando em
rodízio os que também possuem pagamentos RP conhecidos. Mantém teto
de dois ZIPs, mesma política temporária e nenhum cron adicional.
Contadores novos distinguem presença da NE/item no histórico do
arquivo, inscrição qualificada, e rótulos de cancelamento/estorno
como pistas não classificadas. Contagem de cabeçalhos candidatos a
cancelamento não mapeia campos por aproximação. Sem importação de
valores ou alteração canônica. Testes cobrem rodízio e diferenciação
de presença/inscrição. Reversão por revert.


## Confronto das inscrições e ponte efêmera para a API — 27/11/2026

Run 46096723143: dois ZIPs HTTP 200, 2024-11-28 e 2026-11-16.
Dez de dez itens-alvo da primeira data localizados com inscrições:
13 ocorrências coincidentes em dez multiconjuntos, nenhuma divergência
de conteúdo ou multiplicidade; três ocorrências adicionais em itens
sem histórico canônico comparável. Quatro repetições observadas no CSV.
Não implica deduplicação contábil. A segunda data revalidou os mesmos
nove pagamentos de RP, dois pares com componentes API e seis campos
coincidentes; sete pares aguardando componentes. Não contar a mesma
amostra duas vezes. A consulta de 2025 permanece em rodízio.

O CSV passa a fornecer alvos efêmeros para consulta API imediatamente
na mesma execução, priorizando inscrições de 2025 e lacunas/divergências
em itens e pares conhecidos. Máximo quatro históricos e seis documentos
financeiros (até 16 pares), 48 requisições incluindo tentativas, 4 minutos,
intervalo de 1,5s e quatro páginas por consulta; mesmo grupo de
concorrência das coletas CGU, sem cron adicional. Identidades integrais,
campos estruturados, multiplicidade preservada, snapshots divergentes
não mesclados. Plano em diretório temporário com permissões restritas,
removido no fim, sem artefato e sem logs de identidades ou valores.
A API consulta novamente e compara multiconjuntos de inscrições e
campos de impacto disponíveis; campos faltantes, divergências e
respostas vazias são distintos. Não altera JSON canônico nem valores.
Inclui variante exata "valor de restos a pagar cancelados", expressão
usada na apresentação oficial da CGU; cabeçalho real deve ser confirmado,
ambiguidade continua bloqueando. Não classifica "valor anulado"
genericamente como RAP. Fonte: página de documentos de liquidação
do Portal da Transparência, https://portaldatransparencia.gov.br/despesas/liquidacao/170394000012022NS001928 .
Reversão por revert. Homologação contábil e saldo permanecem pendentes.


## Recuperação aditiva de lacunas confirmadas — 27/11/2026

Run 46097275780: seis NEs-alvo de 2025 localizadas no arquivo
2025-12-18, nenhuma inscrição qualificada observada nessa amostra.
No ZIP 2026-03-12, dez pares interanuais de liquidação, doze linhas,
todos já conhecidos e sem componentes canônicos; quatro campos
reconhecidos, todos explicitamente zero. O campo de cancelamento
foi reconhecido em ambos os CSVs. O lote selecionou seis documentos
e oito pares, todos confirmados na API: 32 comparações de campos
coincidentes (liquidado, RP inscrito, RP cancelado e RP pago).
12 requisições HTTP 200. Ausência de valor positivo de cancelamento
não prova ausência de baixa, e zero de valorLiquidado não comprova
que a NS não tenha finalidade contábil distinta.

A rotina anterior era somente leitura; agora o modo explícito
--apply-confirmed, usado no workflow existente, recupera somente
lacunas aditivas, sem importar valores do CSV. Históricos: igualdade
do multiconjunto qualificado CSV/API, resposta API completa,
proprietário único, catálogo v2 e sequencial já existente ainda
não consultado. Preserva todas as ocorrências normalizadas da API,
inclusive multiplicidade; não altera histórico já consultado.
Impactos: quatro campos pertinentes CSV e cinco campos API
verificáveis, nenhuma repetição ambígua, par canônico sem componentes,
documento único com consulta de vínculos concluída, e conjunto
integral de vínculos API idêntico aos legados em identidade/centavos.
Não retifica componentes, não altera valor documental, não inclui
ou remove pares. A validação da fase e privacidade reutiliza
applyDocumentEnrichment/persistEnrichment/validatePublishedData.
Conflito, falha ou restrição preserva o dado. Mudanças somente em
data/months, push validado sem força e publicação reutilizável
apenas se houve commit. Mantidos limite de 48 HTTP, grupo CGU,
até dois ZIPs, sem novo cron e sem arquivo bruto. O workflow recebe
permissão de escrita somente no job de coleta confirmado.
Teste e merge exigidos; reverter código não apaga dados válidos já
recuperados. Saldo contábil e RPP/RPNP continuam bloqueados.


## Recuperação de pares ausentes de pagamento — 27/11/2026

A execução 46098062917 publicou três históricos e seis componentes,
18/18 HTTP 200, nove operações em dois JSONs (433514c). No CSV de
2025-02-11, 13 pares com valorRestoPago positivo, quatro reconhecidos
e nove não correspondentes aos pares elegíveis canônicos. A ausência
pode ser do documento, da relação ou da elegibilidade; não representa
pagamento não contabilizado pelo SIAFI.

O seletor anterior ignorava pares sem correspondência. Agora separa
documento presente, ausente, ambíguo e par armazenado porém inelegível.
Somente OB/DF da UG 158459, NE integral desde 2024, origem anterior ao
pagamento, valorRestoPago positivo e quatro campos pertinentes
disponíveis no CSV sem ambiguidade entram na descoberta adicional.
Prioriza e roda grupos completos de alvos por documento, dentro de
6 documentos/16 pares, 4 históricos e 48 HTTP totais. A data
2025-02-11 ocupa uma das duas vagas no disparo por alteração de código
deste fluxo como coorte de regressão; execução manual sem data mantém
rodízio normal (retirar o foco após investigar a coorte). Sem novo cron.

Cada novo par exige cinco componentes API completos, quatro campos
CSV coincidentes, resposta API completa, sem duplicidade, todos os
pares novos individualmente confrontados e todos os legados mantidos
com os mesmos centavos e componentes previamente conhecidos. Se a
resposta tiver outro par não confrontado, não se grava o documento.
NE referenciada pode ainda não estar coletada; isso não altera a
cobertura da NE. Para pagamento ausente exige consulta de detalhe
autenticada no mesmo orçamento, normalizador existente de identidade,
UG, fase, data e valor, competência já publicada e ausência de conflito
com cobertura diária completa. Gravação conjunta documento+vínculos
em um JSON, sem modificar manifesto, preservando cobertura parcial.
A consulta de arquivo não define data de emissão. Bloqueios e
divergências ficam em contagens, nunca IDs ou valores. Sem importação
CSV, novos saldos, dedução de RPP/RPNP ou retificação de valores.
Reversão por revert; dados já recuperados permanecem sujeitos às
validações canônicas. Testes sintéticos e conferência real após merge.


## Resultado da recuperação de pagamentos ausentes e conjunto integral

Run 46099363924: no arquivo 2025-02-11, 13 pares interanuais com RP
pago positivo, 4 reconhecidos e 9 ausentes; todos os 9 documentos
de pagamento já estavam no acervo. Seis documentos selecionados,
24 campos CSV/API coincidentes, 12 HTTP 200. Cinco pares recuperados,
um documento bloqueado pela exigência de conjunto integral e três
não consultados na rodada. Cinco operações persistidas em uma
competência; publicação verificada, 26 arquivos, 698 testes.
Não está comprovada a causa específica do bloqueio anterior.

Diagnóstico discriminado de conjunto inválido, pares legados ausentes,
valores/componentes divergentes, novos pares fora do recorte, ausência
de alvo RAP positivo, complementos não confrontados ou incompletos.
Para um pagamento com par RAP positivo ausente, incluem-se na amostra
os complementos ausentes do próprio documento, inclusive do mesmo
exercício, exclusivamente se no escopo UG 158459 desde 2024, quatro
campos CSV pertinentes disponíveis, sem ambiguidade. Cada novo par
deve ter os cinco componentes autenticados e confirmação cruzada;
todo o conjunto API e os legados devem ser preservados. Um complemento
não vira RAP por associação, nem é consultado/gravado isoladamente.
Mantêm-se limites (16 pares, 6 documentos, 48 HTTP, 2 ZIPs), contadores
interanuais separados, data de regressão 2025-02-11 e sem cron adicional.
Os novos diagnósticos são contagens sem IDs ou valores. Sem retificação,
importação CSV, dedução de modalidade ou saldo. Reversão por revert.


## Encerramento da amostra de pagamentos e prioridade documental — 28/11/2026

Run 46100860166 confirmou os quatro pares RAP restantes da amostra
2025-02-11 e dois complementos do mesmo conjunto de pagamentos:
seis pares persistidos em quatro documentos, 24 campos coincidentes,
16/16 HTTP 200, sem bloqueio do conjunto integral. Um histórico
adicional recuperado, três confirmados sem catálogo elegível.
Total dos nove pares inicialmente ausentes: nove recuperados.
Não extrapolar a completude da amostra para todo o universo.

Run 46136869920: 84 NEs com inscrições, 86 itens, 117 ocorrências,
31 repetições, 428 pares interanuais conhecidos, 97 com componentes
completos (45 de origem 2024, 52 de 2025), 331 pendentes. 110/111
consultas processadas, 240 HTTP 200; limite de requisições atingido.
Contagens são fotografias do acervo; mudanças de listagem podem
alterar denominadores e disponibilidade, não uma série de saldos.
Nenhum componente positivo de inscrição/cancelamento nos 264 pares
com campos recuperados nessa rodada. Isso não comprova inexistência.

Dentro da reserva RAP já existente (20% das vagas não protegidas por
fase), até metade das vagas é dirigida às NEs identificadas com
evidência explícita. Em reserva unitária alterna com o rodízio.
Prioridade aos documentos que podem sanar a última lacuna de impacto
conhecida de uma NE, descontados os bloqueios globais de cobertura;
isso não equivale a prontidão ou homologação. Mantém vaga de 2025,
rodízio geral, cooldowns, prioridade contratual protegida e cotas.
A telemetria agrega prontidão e potencial de recuperação sem IDs.
Reconsulta RAP dirigida não pode apagar nem alterar componentes
já conhecidos mesmo com valor legado idêntico; preencher campos
antes indisponíveis continua permitido. Divergência segue revisão.
Não se presume a causa de oscilações em componentes já recuperados;
a proteção incide nas reconsultas dirigidas, não substitui auditoria
de atualização de listagens. Sem novo cron, base ou saldo.
Reversão por revert, três regressões adicionais.


## Recuperação dirigida de catálogos — 28/11/2026

Run 46141589359 (PR #208): 430 pares interanuais, 128 completos, 302
pendentes, 91 NEs com inscrição, 93 itens, 126 ocorrências, 33
repetições. 18 documentos priorizados, 13 com evidência explícita
e potencial de fechar a última lacuna de impacto em 5 casos.
Nenhuma NE homologada; cobertura diária parcial em todos os 218
candidatos no planejamento da rodada. 240 HTTP 200; sem ampliar cotas.

No run 46100860166, quatro históricos tiveram multiconjunto CSV/API
coincidente; um foi incorporado e três bloqueados por origem/catalogo
inelegível. O motivo antigo não discrimina falta da NE de falta
de catálogo. A nova rotina distingue origem ausente/ambígua,
catálogo/sequencial ausente, resposta incompleta e conflito.
Após confronto do histórico, consulta lista integral de itens da
NE já localizada de forma única, fase 1, quando falta catálogo v2
ou sequencial. Até quatro NEs, quatro páginas por consulta,
no mesmo orçamento de 48 requisições/4 minutos. Não recupera NE
ausente nesta etapa. Preserva todos os sequenciais e campos antigos
(conflito ou omissão bloqueia), históricos previamente consultados,
valor/documento/cobertura. Exige todos os sequenciais confirmados
no catálogo retornado; grava catálogo integral e históricos inéditos
em uma única operação atômica do JSON mensal. Itens complementares
sem histórico consultado permanecem pendentes. Nunca importa valores
ou descrições do CSV nem cria sequencial a partir de inscrição.
Foco de regressão em 2024-12-19 ocupa uma das duas vagas de ZIP no
push, substituindo amostra de pagamentos já resolvida; manual sem
data mantém rodízio. Telemetria final inclui consultas adicionais.
Sem novo cron, saldo ou base; rollback por revert.


## Busca de inscrições de 2025 e ajustes documentais — 28/11/2026

Run 46158640332: arquivo 2024-12-19, 12 itens e 15 ocorrências
coincidentes com o acervo, zero linhas de inscrição sem catálogo/histórico
correspondente; os três bloqueios anteriores não reapareceram. Não houve
alvo novo para consulta ou gravação; portanto o novo caminho de recuperação
de catálogo não foi exercitado contra API real nessa rodada (testes
sintéticos aprovados). Arquivo 2025-12-19: cinco NEs da coorte vistas,
nenhuma inscrição identificada. Ausência no ZIP não comprova ausência
de inscrição. A fonte pode particionar pela última alteração.

A sondagem autenticada somente leitura existente ganha modo --discovery:
até seis das dez vagas de histórico para origem 2025, com preferência
por NEs vinculadas a execução de 2026 (prioridade adicional a RP pago
explícito), itens já conhecidos do catálogo v2 com histórico não consultado
e itens já consultados sem inscrição. Preserva amostra de controle,
duplicidades e, quando identificados, rótulos de ajustes. Seleção de
notas distintas antes de repetir sequenciais, rodízio e sem recuperar
NE anterior a 2024. Impactos priorizam sinais de cancelamento explícitos
e origem 2025 dentro de seis documentos. Sem aumento de 48 HTTP/4 min
ou 4 páginas, sem cron, escrita ou importação de dados. A saída agregada
distingue inscrições qualificadas/genéricas, cancelamentos/anulações
explicitamente de RP, estornos explicitamente de RP, anulação ordinária,
cancelamento/estorno genéricos, outros e ausência. Classificação apenas
de rótulos; sinais e ano relativo em contagens, nunca baixa, evento SIAFI,
saldo, modalidade ou exercício de inscrição presumidos. Histórico
ainda não consultado não entra em comparação de multiplicidade.
Sem textos livres, valores ou identificadores. Reversão por revert.


## Sondagem estrutural da modalidade RAP — 28/11/2026

Run 46164540478: 10/10 históricos (seis NEs de 2025), 6/6 documentos
financeiros; 32 HTTP 200. Nenhuma inscrição nova de 2025, um rótulo
genérico de cancelamento no mesmo exercício, nenhum cancelamento
explicitamente RAP ou estorno qualificado, três pares com RP pago
positivo. Duas duplicidades com linhas brutas idênticas. Na fotografia
da rodada: 433 pares interanuais, 128 completos, 305 pendentes, 91 NEs
com inscrições observadas. Não extrapolar a amostra.

A sondagem autenticada passa a examinar estrutura das respostas completas
de histórico e impactos (sem novas requisições nesses endpoints). No
orçamento remanescente, até quatro detalhes de dois pares com RP pago
positivo, origem única e pagamento único, exercícios distintos quando
possível. Identidade, UG, fase e data validadas pelo normalizador existente.
Mesma janela total de 48 HTTP/4 min e limite de páginas. Contagens
fechadas de presença e preenchimento de campos candidatos a modalidade,
flag processado, exercício de inscrição, evento, conta e identidade de
lançamento. Rótulos exatos em campos de modalidade recebem apenas
categorias documentais; valores não reconhecidos e conflitos separados.
Não interpreta códigos, flags genéricas, datas, textos ou campos
monetários como modalidade. Examina objeto e objeto empenho imediato,
não todos os níveis de um esquema desconhecido; ausência na amostra
não exclui existência em outras fontes ou endpoints. Nunca logs de
nomes arbitrários, valores, documentos, descrições ou respostas brutas.
Somente leitura, sem alteração de saldos, cron ou base. Testes de
regressão e verificação por run após merge; reversão por revert.


## Ampliação da sondagem estrutural — 29/11/2026

Run [46221817725](https://github.com/guimig/observatorio-despesas/actions/runs/46221817725):
36 HTTP 200, 10 históricos, seis documentos de impacto, quatro
detalhes verificados. Nas 30 linhas de histórico, três de liquidação,
três de pagamento e quatro detalhes, não apareceram os campos
candidatos examinados. Seis históricos de origem 2025 sem inscrição
identificada; um rótulo de cancelamento genérico no mesmo exercício;
três impactos RP pago positivos. Fotografia: 102 NEs com inscrição
observada, 104 itens, 143 ocorrências, 39 repetições; 536 pares
interanuais, 194 com componentes completos e 342 pendentes.
Não extrapolar a amostra nem interpretar ausência como zero.
 
Próximo incremento: examinar objetos e listas aninhados até seis níveis
e 2.048 entradas por resposta/linha, com contagem explícita de truncamentos,
sem imprimir nomes, caminhos, textos ou valores arbitrários. Campos
genéricos de modalidade só no contexto explicitamente denominado RAP;
rótulos estruturados apenas em atributos descritivos conhecidos, sem
interpretar códigos ou flags. Evidências conflitantes continuam separadas.
Amostra adicional de até duas NS interanuais com identidade única,
relação conhecida não repetida e NE corroborada por RP pago positivo
em outro vínculo, preferindo NEs já selecionadas e exercícios distintos.
Nenhuma aresta NS-OB é criada. Aumenta o teto de detalhes de quatro para
seis dentro do mesmo orçamento de 48 HTTP/4 min, sem novos cron,
dados versionados, indicadores monetários ou classificação contábil.
Resultado real pendente de novo run; testes de regressão e revert
da PR como reversão. O workflow também passa a ser acionado por mudanças
diretas no módulo de sondagem.


## Componentes de cancelamento observados — 29/11/2026

Run [46266068991](https://github.com/guimig/observatorio-despesas/actions/runs/46266068991):
38 HTTP 200; 10 históricos, seis impactos, seis detalhes verificados,
incluindo duas NS. Nenhum campo estrutural candidato nos 33 registros
de histórico, seis linhas de impacto e seis detalhes; sem truncamentos.
A fotografia canônica passou a 106 NEs com inscrição, 149 observações,
41 repetições, 566 pares interanuais, 222 completos e 344 pendentes.
Nos 595 pares com componentes (incluindo mesmo exercício), dois
valores positivos de valorRestoCancelado, e um par interanual com
esse componente positivo na reconsulta de fase 2. Coincidência
anterior de valor legado não prova coincidência do cancelamento.

Incremento: até duas vagas de impacto por fase para documentos com
campo de cancelamento não nulo e não zero sem linhas repetidas;
até duas histórias das NEs correspondentes (catálogo v2 ou histórico
previamente consultado), preferindo notas distintas e rótulos de
ajuste, mantendo a busca 2025 e controles no limite existente.
Inclui pares do mesmo exercício explicitamente sinalizados, sem
contabilizá-los como interanuais. Compara valorRestoCancelado antigo
e novo somente após paginação completa: confirmação exata, novo
valor não zero divergente, zero explícito, indisponibilidade,
par ausente, surgimento a partir de zero ou campo desconhecido.
Falha da fonte não se torna zero; nenhuma soma, documento, ID,
valor ou texto livre é registrado. Sem modificar dados canônicos,
cron ou orçamento 48 HTTP/4 min. Não comprova baixa, modalidade,
sinal jurídico ou saldo. Reversão por revert.


## Confronto dos cancelamentos com arquivos diários — 29/11/2026

Run [46268566230](https://github.com/guimig/observatorio-despesas/actions/runs/46268566230):
38 HTTP 200, 10 históricos, seis documentos de impacto e seis detalhes
verificados. Os dois pares com valorRestoCancelado positivo foram
reconfirmados com igualdade exata de centavos, ambos em fase 2
interanual; nenhuma divergência. Dois históricos de itens das NEs
correspondentes exibiram inscrição qualificada no exercício seguinte
e nenhuma operação de cancelamento explícita. A ausência no histórico
não desfaz a evidência de impacto nem comprova o evento contábil.

Incremento: usar a data documental de um par interanual com componente
de cancelamento conhecido não zero e não repetido, a partir de documento
único, vínculos consultados e fase validada, como uma das duas vagas
do confronto ZIP existente. A outra permanece no rodízio de inscrições.
Data manual prevalece; rodízio por execução entre datas candidatas.
Comparar o campo de cancelamento do mesmo par integral, em memória,
com contagens de coincidência, divergência não zero, zero explícito,
indisponibilidade e não localização naquela partição. Arquivo ausente,
esquema insuficiente ou linha inválida não permite concluir ausência;
nem partição válida prova ausência contábil. As regras de recuperação
CSV/API já existentes não mudam. Nenhum ID, valor ou resposta bruta
é registrado. Dois testes adicionais; reversão por revert.


## Recuperação ampliada de lacunas em pagamentos existentes — 29/11/2026

Run [46278379310](https://github.com/guimig/observatorio-despesas/actions/runs/46278379310):
ZIP de 18/03/2025 corroborou os dois cancelamentos e os quatro
componentes pertinentes de três pares de fase 2, sem divergência.
Identificou 24 pares de pagamento RAP positivos ausentes em documentos
já cadastrados; seis pares selecionados foram integralmente confrontados
e recuperados, reduzindo o passivo imediato a 18 pares observados ainda
não tratados nessa rodada. Doze HTTP 200, sem atingir teto de 48;
nenhum documento novo necessário. ZIP de 04/12/2024: 11 itens e 17
ocorrências de inscrição coincidentes, inclusive seis repetições.
A fonte CSV/API é a mesma CGU, não conciliação contábil independente.

Aproveitar a capacidade ociosa da janela existente: modo opt-in para
até 18 documentos/48 pares, mantendo até quatro históricos, priorizando
pagamentos com RP pago positivo interanual ausente em documentos
já localizados de forma única. Preferir a data documental dirigida
pelos cancelamentos e manter rodízio dentro da coorte. As demais vagas
permanecem limitadas ao lote normal de seis documentos/16 pares;
não dividir conjunto de pares de documento nem ampliar recuperação
de documentos ausentes. Validador JS exige semente positiva nas vagas
adicionais e rejeita tamanho excessivo. API continua com 48 requisições
em quatro minutos, 1,5 s de espaçamento, quatro páginas por documento,
dois ZIPs temporários, sem cron novo ou valores importados do CSV.
A confirmação por API e preservação integral do conjunto legado continuam
obrigatórias; orçamento esgotado, discrepância ou resposta parcial
não autoriza completar artificialmente. Quatro testes adicionais.
Reversão: revert da PR. Recuperação efetiva dos 18 pares depende de
novo run e confirmação individual, não é garantida pelo tamanho do lote.


## Rodízio de descoberta após recuperação de 18/03/2025 — 29/11/2026

Run [46293922179](https://github.com/guimig/observatorio-despesas/actions/runs/46293922179):
ZIP de 18/03/2025 exibiu os 18 pares positivos restantes e dois
complementares. Todos os 20 foram confrontados e adicionados em
18 documentos já existentes, 36 HTTP 200, nenhuma divergência
ou razão de bloqueio. Os 24 pares positivos inicialmente localizados
estão recuperados; não equivale à conciliação de toda a data.
Dois cancelamentos novamente iguais. ZIP de 18/12/2025 localizou
sete NEs-alvo de 2025 sem inscrição qualificada no arquivo consultado.
Passivo de consultas complementares 6.882 -> 6.864; commit d338d7f.

Próximo incremento: evitar que a única data de cancelamento conhecida
ocupe indefinidamente uma vaga ZIP. Modo opt-in preserva a primeira
vaga de histórico e alterna a segunda em quatro execuções:
cancelamentos, componentes pendentes, descoberta em pagamentos
sem vínculo/checkpoint e componentes pendentes. Rodízio independente
dentro de cada coorte, sem duplicar a data da primeira vaga; fallback
para outras coortes. A data manual permanece soberana.
A descoberta usa apenas documentos OB/DF únicos de 2025 em diante,
fase 3, data válida e ausência de vínculo no recorte ou checkpoint
não concluído. Isso é pista de localização, não evidência de RAP.
Sem novo cron, base persistente, download adicional, ampliação
do orçamento HTTP ou mudança de critérios de confirmação.
Dois testes de regressão; reversão por revert.


## Lotes adaptativos de históricos de itens — 29/11/2026

Run [46294270090](https://github.com/guimig/observatorio-despesas/actions/runs/46294270090):
rodízio selecionou 20/12/2024 e 19/08/2025. O primeiro ZIP
trouxe 24 ocorrências qualificadas de inscrição, 14 linhas sem
histórico comparável no índice; linhas não equivalem a itens únicos.
Quatro históricos confrontados, quatro recuperados, um catálogo
completo recuperado, dez HTTP 200; sem alvos de impacto.
Commit 1dcb96e, publicação confirmada.

Incremento opt-in: em lotes sem alvos de impacto, ampliar de quatro
para até doze históricos, reservando vagas extras exclusivamente a
itens ainda não comparáveis em NEs únicas, fase 1, presentes no acervo.
Priorizar origens 2025 e rodiziar dentro de cada coorte. Consultas
diagnósticas restantes não ampliam o teto normal; em lote misto,
manter quatro históricos. Catálogos completos passam de quatro
para até oito somente sem alvos de impacto. API e CSV validam
os mesmos multiconjuntos; preservar registros legados e bloquear
divergências. Teto compartilhado permanece 48 HTTP/4 min, 1,5 s
entre chamadas, máximo quatro páginas por consulta; dois ZIPs
efêmeros, nenhuma agenda nova ou resposta bruta armazenada.
Quatro testes adicionados; recuperação depende de novo run.
Reversão: revert da PR.


## API principal e CSV como descoberta — 29/11/2026

Run [46295360655](https://github.com/guimig/observatorio-despesas/actions/runs/46295360655):
arquivos de 27/11/2025 e 14/03/2025; seis NEs-alvo de 2025
sem inscricao qualificada na particao consultada. Nove pares de
liquidacao conhecidos, seis consultados e componentes recuperados,
12 HTTP 200. Nenhum par novo. Commit 8f555d6 e publicacao confirmada.
A recuperacao anterior de 18/03/2025 demonstrou a utilidade do CSV
para localizar pares ausentes, nao uma obrigatoriedade de dupla consulta.

A rotina regular enriquecer-cgu.yml ja roda seis vezes por dia, com
reserva para componentes RAP em prioritizeRapComponentRecovery,
consulta integral de impactos pela API e consistentRapRecovery para
preservar identidades, valores e componentes previamente conhecidos.
Assim, o confronto automatico CSV/API passa a encaminhar documentos
com pares ausentes ou divergencia de campos anteriormente preenchidos.
Componentes apenas ausentes/parciais de pares ja conhecidos ficam
na fila normal da API. Se houver par novo ou divergencia, o grupo
inteiro de alvos do documento permanece elegivel. Historicos de
inscricao qualificados continuam pistas de descoberta. A inspecao
CSV e as contagens de auditoria permanecem; datas explicitamente
solicitadas preservam o modo de confronto anterior. Novo contador
mede linhas de impacto reservadas a API direta. Sem nova agenda,
aumento de cotas ou relaxamento de validadores. Dois testes adicionais.
Reversao: revert da PR ou desativar CGU_RAP_DISCOVERY_FIRST.


## Prioridade API para históricos de RAP — 29/11/2026

Run [46296315238](https://github.com/guimig/observatorio-despesas/actions/runs/46296315238):
modo descoberta ativo, dois históricos recuperados, quatro HTTP 200,
sem novos impactos encaminhados. Acervo publicado no commit f64c6b7.
Na fotografia anterior à rodada havia 627 pares interanuais, 274 com
componentes armazenados (não confundir presença com completude).
A fila normal de enriquecimento continua responsável pelos componentes
conhecidos e pela atualização dos históricos, sem dependência de CSV.

Incremento na rotina principal: reutilizar o índice derivado de
trajetórias RAP para reservar até quatro vagas de históricos (uma
por seis vagas regulares, limitada ao espaço disponível), depois
dos grupos de fechamento e reparos já protegidos. Uma consulta por
NE candidata, com rodízio dentro da prioridade e entre sequenciais.
Primeiro origens 2025 sem inscrição observada, distinguindo evidência
explícita de simples referência interanual; depois demais NEs com
evidência explícita e histórico ainda incompleto. Somente origem única,
catálogo válido e trabalho pendente elegível, respeitando cooldown.
Não reclassifica registros, não presume inscrição ou saldo e não
retira vagas de NS/OB, catálogos ou grupos prioritários existentes.
Telemetria agregada das vagas, origens 2025 e evidência explícita.
Mantém teto, frequência, cache, regras de persistência e privacidade;
sem novo cron ou nova base. O workflow reage também a mudanças na
trajetória usada pelo planejador. Dois testes de regressão.
Reversão por revert; efetividade depende da próxima execução API.


## Medição da efetividade da reserva API — 29/11/2026

PR #219 aprovada (725 JS, 22 Python) e publicada. A primeira execução
autenticada 46296779116 ainda estava em andamento na revisão.
As duas rodadas anteriores da rotina regular (46247686438 e
46280577920) planejaram 144 tarefas, concluíram 108 cada, todas
bem-sucedidas, com 240 HTTP 200 em cada execução; a quota foi
integralmente utilizada (24 chamadas da sondagem de divergências,
216 para as consultas regulares). A última dessas rodadas passou
de 377 a 359 pares interanuais sem componentes, apesar de descobrir
seis novos pares. Não há evidência de folga de requisições.

Aprimorar telemetria sem modificar a seleção: separar históricos
reservados para RAP dos demais, por exercício de origem, contando
planejados, tentados, concluídos, falhas, itens não localizados,
não tentados, checkpoints novos, itens com inscrição qualificada
e primeira observação qualificada naquele item. Resultado positivo
somente após persistência e releitura do item canônico; uma primeira
observação não é uma nova inscrição contábil, tampouco implica
saldo. Contagens por item, não por evento ou NE. A fila final
considera promoções de catálogo. Nenhum ID, valor, evento ou
registro adicional persistido, nenhuma requisição ou cota nova.
Dois testes de regressão. Reversão por revert.


## Redirecionamento da capacidade API para recuperação canônica — 29/11/2026

PR #220 integrada e publicada (727 JS, 22 Python). Na execução
46296779116, 240 HTTP 200, 108 tarefas tentadas, 107 concluídas,
uma consulta de pagamento indisponível; componentes interanuais
completos 274 -> 296 de 631 pares, passivo 353 -> 335; consultas
complementares 6863 -> 6804. Vinte catálogos e 28 históricos novos.
Ainda nenhuma inscrição qualificada de origem 2025. A primeira
execução com telemetria específica (46298061036) estava em andamento
na revisão, portanto não se atribui resultado à reserva sem log final.

As últimas rodadas regulares esgotaram o orçamento de 240 HTTP;
a sondagem efêmera de divergências disputa até 24 chamadas com
a recuperação canônica. Em vez de elevar cotas, limitar a sondagem
automática com cache a uma janela tentada por dia UTC. Preservar
a sondagem manual (cadência anterior, inclusive cooldown de cada NE),
o diagnóstico agregado do acervo, o suborçamento original, a
cadência das chamadas e todas as proteções de persistência.
Dia marcado apenas quando houve chamada sem bloqueio geral da
fonte; ausência de alvos não consome a janela. Marcador hash no
cache operacional existente, descartável; perda de cache pode
repetir a janela, mas nunca ampliar o teto global. As chamadas não
consumidas permanecem disponíveis à fila normal, sem garantia de
quantidade exata de tarefas concluídas. Dois testes de regressão.
Sem novo cron ou base de dados. Reversão por revert ou política always.


## Publicação após enriquecimento automático — 29/11/2026

Execução 46298061036 concluída com 109/110 tarefas e 240 HTTP 200.
A telemetria da PR #220 confirmou quatro históricos prioritários de
2025 concluídos (todos novos), sem inscrição qualificada; outros 26
históricos concluídos, três primeiras observações de inscrição de 2024.
Pares interanuais completos 296 -> 321 de 633; pendentes 335 -> 312.
Catálogos ausentes 290 -> 270, consultas complementares 6804 -> 6747.
Commit 0e666f3. A publicação 46298493269 confirmou o build anterior,
com 6804 pendências, antes do commit dos novos enriquecimentos.

O enriquecimento automático gravava na main com GITHUB_TOKEN e
dependia da próxima publicação periódica (ou outra publicação
eventual), pois pushes do token não disparam on:push. A publicação
manual já usa workflow_call, e o backfill automático já dispõe de
gatilho workflow_run. Estender o mesmo gatilho de conclusão
bem-sucedida ao enriquecimento automático (schedule/push, branch
main, mesmo repositório). Checkout da main, validação integral,
comparação prévia do conteúdo servido e grupo independente de
concorrência Pages preservados. Se o conteúdo já estiver publicado,
não gerar artefato/deploy repetido. Pode haver verificações extras
do Pages, sem chamadas novas à CGU, sem novo cron e sem ocupar a
fila da coleta durante o deploy. Fallback periódico e manual
preservados. Teste de configuração adiciona proteção contra
duplicação manual. Reversão: revert da PR.


## Revisão de divergências com medidas alternativas compatíveis — 29/11/2026

PR #222 publicada com 730 testes JS e 22 Python. Antes da rodada
46298493306, 112 catálogos divergiam do valor documental; 50
permitiam reconstrução interna, 38 coincidiam exclusivamente com
a medida inicial e 12 não coincidiam com nenhuma medida examinada.
Outros 62 não eram comparáveis (28 parciais, 34 sem reconstrução
conciliada). Na sondagem autenticada, dois casos de 2025/2026
confirmaram valor de listagem e detalhe igual ao inicial, catálogo
distinto porém internamente reconstruído. Após recuperação de novos
catálogos, total de divergências passou a 121. Isto é evidência
de medidas diferentes, não autorização para substituir valores.

A revisão regular do catálogo permanece de sete dias quando
inexplicado ou sem evidência estável. Apenas após reconsulta API
bem-sucedida, persistida e relida sem mudança na evidência, com
identidade única, histórico integral, reconstrução interna válida,
atualidade e valor documental coincidente com medida alternativa
(inicial, líquido do exercício ou antes de cancelamentos),
registrar marcador hash no cache existente por 30 dias, seguindo
o intervalo da revisão regular de detalhes. Nova observação,
valor, movimento, checkpoint ou catálogo invalida o marcador.
Ausência de cache, divergência sem hipótese, tentativa falha ou
histórico incompleto não recebe o prazo estendido. A fila base
também respeita o cooldown. Continuam a sinalização de divergência,
a recuperação de históricos, as sondagens e a revisão periódica;
nenhum valor, total ou regra contábil alterado. Contagens de
revisões postergadas e confirmadas sem mudança; dois testes
adicionais. Sem cota, agenda ou base nova. Reversão por revert.


## Catálogos de origem 2025 e efetividade da recuperação API — 29/11/2026

Execução [46299955431](https://github.com/guimig/observatorio-despesas/actions/runs/46299955431)
confirmou a janela diária da PR #221: sondagem dispensada, 240 HTTP
200 dedicados à fila canônica, 120/120 tarefas concluídas (20
catálogos, 30 históricos, 35 liquidações, 35 pagamentos). Passivo
6678 -> 6600, catálogos ausentes 250 -> 230 (79 de origem 2025),
pares interanuais completos 338 -> 351 de 642. Quatro históricos
prioritários de 2025 concluídos sem inscrição observada; três
primeiras observações em itens de 2024. A PR #223 não registrou
revisões compatíveis confirmadas nem postergadas nessa rodada.
Commit 80567ce; a publicação automática 46300570961 confirmou
26 arquivos do build, com 6600 pendências, em uma tentativa.

Próximo incremento: até duas vagas de catálogo (uma por seis vagas
existentes), após a reserva contratual, para NEs únicas de 2025
ainda sem catálogo válido e sem inscrição observada, com evidência
RAP explícita na trajetória canônica. Preservar a representação
mínima dos exercícios ativos quando a cota comportar, rodízio,
cooldown e as demais fases. Referências interanuais isoladas não
ganham a reserva. A seleção de catálogo não presume existência de
inscrição nem permite classificar RPP/RPNP. Contar elegíveis e
selecionados, inclusive os que entrariam pela fila normal.
A simulação sem credencial também constrói o índice efêmero da
trajetória para exercitar essa priorização com o acervo real,
sem simular o cache operacional da produção. Dois testes, nenhum
cron, cota, base ou regra financeira nova. Reversão por revert.


## Retomada de dias históricos quase completos — 29/11/2026

Execução [46306105400](https://github.com/guimig/observatorio-despesas/actions/runs/46306105400):
120/121 tarefas concluídas, 240 HTTP 200, uma consulta de
liquidação indisponível. Passivo 6600 -> 6522, catálogos 230 -> 210
(72 ainda ausentes em 2025), pares interanuais completos 351 -> 364
de 647. Dois catálogos RAP 2025 selecionados, todos os 20 catálogos
do lote recuperados. Quatro históricos RAP prioritários de 2025
concluídos, sem inscrição qualificada; uma primeira observação em
item de 2024. A publicação 46306691410 confirmou 26 arquivos.

O último backfill observado, 46271676063, consumiu 360 HTTP 200,
com 18 dias tentados de 63 planejados, 15 completos e três
parciais. O planejamento reservava apenas uma retomada de dia
parcial antes da fila geral, apesar de lacunas em vários meses.
A cobertura diária das três fases continua impedindo a revisão
integral das trajetórias RAP; isso não equivale a saldo contábil.

Aprimoramento: após prioridades já existentes (mês corrente,
retomada original, abertura de competências e datas dirigidas),
reservar até três datas adicionais com duas fases completas e
sem valores inválidos nessas fases, uma por competência distinta
entre as retomadas. Uma vaga adicional por doze vagas de dias,
limitada a três; lotes pequenos preservam comportamento.
Rodízio mensal e de datas mantido, sem repetir dias ou excluir
lacunas da fila geral. Uma fase pendente é pista, não garantia
de menor custo HTTP. Contar competências elegíveis e vagas
adicionais no log. Sem novo cron, aumento de orçamento de
360 HTTP, redução de espaçamento, mudança de regra de valores
ou base persistente. Dois testes de regressão; reversão por revert.


## Validação do planejamento intensivo e cobertura histórica — 29/11/2026

PR #225 integrada (736 JS, 22 Python), pós-merge e publicação
46312868097 confirmados; recuperação autenticada 46312868086
ainda em execução nesta revisão. Acervo 13.322 documentos,
6.522 enriquecimentos pendentes, 358 licitações, 1.302 atas.
O CI validava a simulação convencional, mas não o caminho
adaptativo intensivo usado pela automação. Acrescentar a segunda
simulação, sem token e sem persistência, preservando a convencional.
Exibir o resumo agregado do calendário encerrado nos logs da
coleta e o resumo Markdown já calculado pelo CI também no stdout,
além do Job Summary. Distinguir dias completos, parciais e
sem consulta, inclusive competências sem arquivo; nenhum ID
documental ou valor novo no log. A cobertura não é conciliação
contábil. Teste de configuração protege ambos os caminhos.
Não alterar algoritmo de coleta, cron, limites ou armazenamento.
O novo CI não replica o cache nem as consultas reais autenticadas.
Reversão por revert.


## Retomada orientada pelo passivo monetário conhecido — 29/11/2026

A execução [46312868086](https://github.com/guimig/observatorio-despesas/actions/runs/46312868086)
concluiu nove dias, com cinco parcialmente recuperados de 14
tentados, 32 fases consultadas, nenhuma falha, 146 valores recuperados
de 147 tentativas e 360 HTTP 200. Dados publicados no commit
ffb9105 (execução 46313747794): 13.693 documentos (+371), 6.747
enriquecimentos pendentes (+225), 33 origens referenciadas ausentes.
Cobertura 716 -> 725 de 1.063 dias encerrados (68,20%); 64 dias
parciais e 274 não consultados. A rodada anterior concluiu 15 dias
com igual orçamento, mas o custo e conteúdo dos lotes são distintos.
Entre as retomadas priorizadas, houve passivos de 57, 157 e 19
liquidações; somente o último cabia no teto de 24 valores por data.

Consulta local dos JSONs canônicos de nove competências encontrou
passivos retomáveis de 2, 3, 21 e 22 valores em quatro competências,
além de outros com 33 a 133. Uma das três vagas extras passa a
priorizar o menor passivo conhecido (1 a MAX_VALUES_PER_DATE),
exigindo as outras duas fases completas, listagem de liquidações
completa e quantidade de valores ausentes exatamente confirmada
pelos documentos via canResumeLiquidations. Empates preservam ordem
mensal rotacionada. Não duplica mês já reservado, não aumenta vagas
e mantém as outras retomadas e fila geral, inclusive casos caros.
Telemetria agregada distingue competências elegíveis e vaga
efetivamente reservada. O custo HTTP e o sucesso continuam
dependentes da fonte; não marcar dia completo sem valores validados.
Dois testes de regressão, sem mudança de teto, frequência, base,
critério monetário ou CSV. Reversão por revert.


## Reaproveitamento de componentes RAP na recuperação monetária — 29/11/2026

A execução [46315147331](https://github.com/guimig/observatorio-despesas/actions/runs/46315147331)
concluiu nove de 15 dias tentados, seis parcialmente recuperados,
26 fases consultadas, 161/161 valores recuperados e 360 HTTP 200.
A reserva de menor passivo selecionou uma data com dois valores,
ambos recuperados. Cobertura 725 -> 734 de 1063 dias (69,05%);
60 parciais, 269 ausentes; 13.792 documentos (+99), 6.687
enriquecimentos pendentes (-60), 35 origens referenciadas ausentes.
Commit e7b8c33 e publicação 46316064782 confirmados.

A retomada de valores usava resolveLiquidation, que já lê todas
as páginas de empenhos impactados, mas não preservava os campos
RAP da mesma resposta. Passar opcionalmente o agregador existente
aggregateImpactComponents nessa retomada, agrupado pelo mesmo
identificador validado do vínculo, inclusive formas alternativas
já aceitas. Manter comportamento padrão de resolveLiquidation,
valores legados, limites, proteção contra páginas repetidas e
interrupções, e validação do total. Não inferir campos ausentes,
zerar lacunas, deduplicar impactos indistinguíveis ou classificar
RPP/RPNP. Conflito com vínculo ou componente conhecido impede
a recuperação daquela liquidação; não sobrescrever evidência.
Contar pares com componentes e pares interanuais completos após
persistência; não confundir contagem com novas inscrições ou saldo.
Três testes de regressão. Sem chamadas HTTP adicionais, cron,
cota ou base nova; somente campos normalizados já autorizados
no esquema canônico, nenhuma resposta bruta. Reversão por revert
do código, preservando dados validados já recuperados.


## Diagnóstico de inscrição por exercício e cobertura de histórico — 30/11/2026

A rodada 46416025334 obteve 240 HTTP 200, 120 tarefas concluídas, 720 pares interanuais, dos quais 454 com componentes; 143 pares de origem 2025 ainda sem componentes. Foram consultados 12 históricos de itens de 2025 (quatro prioritários e oito gerais), sem observação qualificada de inscrição. Isso não prova ausência de RP.

O diagnóstico de cobertura usa a trajetória canônica, por NE única e exercício, antes e depois do enriquecimento e na simulação CI. Coortes sobrepostas: todos os candidatos, referências interanuais e componente RAP não zero validado. Distingue origem ausente/ambígua, catálogo ausente/ambíguo/vazio, histórico parcial e catálogo com todos os históricos consultados. Entre os últimos sem inscrição qualificada, conta históricos sem movimentos, rótulos não qualificados e presença ou não de movimento com data válida posterior ao exercício. As subcontagens podem coexistir. Consulta completa dos itens conhecidos não prova que a fonte expôs todas as operações. Não amplia reconhecimento de rótulos nem infere inscrição, modalidade, valor ou saldo.

Somente contagens nos logs, sem nova chamada HTTP, cache, arquivo de dados, agenda, limites ou regra financeira. Testes de cobertura, ambiguidades, zero e data inválida. A próxima seleção de consultas deve considerar as categorias encontradas no acervo real. Reversão: revert do PR.


## Comparação autenticada de inscrições por exercício — 30/11/2026

O PR #229 identificou 68 NEs de 2025 com todos os históricos conhecidos consultados sem inscrição qualificada, das quais 43 com componente RAP explícito. A sondagem comparativa seleciona até seis NEs distintas de 2025 desse perfil com impacto interanual não zero validado, e até quatro controles de 2024 com inscrição qualificada e impacto interanual explícito. Um item consultado por NE, rodízio por execução; no controle, preferir item sem repetição quando disponível. Revalidar até quatro documentos de impacto do grupo 2025 e dois do controle, sem repetir documento; cada consulta compara o par da NE amostrada. Coortes alternadas, somente origens e catálogos inequívocos. O número elegível pode ser menor que 43 por exigir componente interanual e sequencial válido.

Usa a mesma API, normalizador, paginação e orçamento compartilhado da auditoria existente (48 chamadas, quatro minutos, 1,5 s, até quatro páginas por consulta); nenhuma rotina paralela ou novo cron. O modo comparativo substitui a sondagem geral neste disparo por push, mantém opção manual discovery e não consulta detalhes adicionais. CI simula sem API. Resumo por coorte: planejados, tentados, completos, vazios, falhas, multiconjunto inalterado, rótulo qualificado bruto e normalizado, diferença de classificação, movimento posterior e impacto não zero reobservado. Apenas contagens; sem persistência, mudança de rótulo ou cálculo de saldo. Amostra dirigida de itens conhecidos, não prova ausência de inscrição nem completude da NE. Reversão por revert.


## Via alternativa: NS de encerramento e documentos relacionados — 30/11/2026

A execução [46419335331](https://github.com/guimig/observatorio-despesas/actions/runs/46419335331) concluiu 32 HTTP 200, dez históricos idênticos ao acervo e seis impactos de pagamento RAP positivos. Nos seis itens de 2025 não houve inscrição nem movimento posterior ao ano de origem; nos quatro controles de 2024, houve inscrição no ano seguinte. A classificação bruta e normalizada coincidiu em todos. Isso evidencia uma lacuna do endpoint de histórico nos itens amostrados, não ausência contábil nem generalização para toda a API.

A página oficial https://portaldatransparencia.gov.br/despesas/documento/liquidacao/257001000012016NS087619 demonstra que uma NS pode trazer na observação uma inscrição de RAP no encerramento. Trata-se apenas de exemplo documental histórico externo ao recorte (nenhum registro anterior a 2024 é recuperado). No acervo local, a listagem de fase 2 de 31/12/2024 retornou zero documentos e a de 31/12/2025 quatro, sem evidência textual de inscrição no JSON. O novo modo year-end da auditoria existente examina até quatro NS do fechamento 2025 e duas de 2024, priorizando 31/12 e janela de 27/12 a 15/01; consulta também documentos relacionados de até duas NEs por coorte comparativa, e até uma NS adicional por origem, sem repetir documento. Identidade integral, UG, fase e data do detalhe verificadas; texto livre examinado somente em memória. A menção de inscrição não comprova evento ou modalidade contábil. Após consulta completa de impactos, contar sinais dos componentes RAP para NEs do ano de origem e correspondências com a amostra, nunca publicar valores. Falhas não são zero. A janela não garante cobertura de todos os documentos de encerramento. Reutiliza teto de 48 HTTP/4 minutos e quatro páginas por impacto, sem cron novo, persistência, CSV, mudança de indicador, nova fonte de dados ou credencial. Modo anterior permanece disponível manualmente. Resultado autenticado pendente. Reversão por revert.


## Encerramento da investigação por cobertura e orçamento — 30/11/2026

Run [46424455205](https://github.com/guimig/observatorio-despesas/actions/runs/46424455205): 23 HTTP 200, seis NS de calendário com detalhe/impacto validados, nenhuma menção de inscrição nem componente RAP diferente de zero para as seis NEs de origem. Quatro consultas de documentos relacionados, oito referências elegíveis, uma examinada fora da janela. Cobertura da fase 2: 16/20 datas da virada de 2024 e 14/20 da de 2025. Pendentes: 02, 04, 05 e 14/01/2025; 01, 02, 03, 09, 13 e 15/01/2026. Não é evidência de inexistência de inscrição.

O backfill adaptativo reserva até quatro datas (uma por 12 vagas do lote), alternando origens, rotacionando as lacunas dentro de cada grupo e preservando as prioridades existentes. A prioridade desaparece quando a listagem fase 2 estiver completa, mesmo se restarem valores inválidos; a fila normal continua tratando os valores e demais fases. Sem alteração de teto de 360 HTTP no modo intensivo, cron, modo manual, coleta ou validação monetária.

A auditoria year-end aguarda 40/40 datas com listagem fase 2 completa; se incompleta, o disparo não consome HTTP. Após completar, executar manualmente no workflow existente. Até quatro NEs de 2025 e duas de 2024, oito NS de calendário (cinco e três) e até oito referências adicionais (seis e duas), intercalando coortes e fontes e priorizando referências com data conhecida na janela. O teto compartilhado permanece 48 requisições/4 min, quatro páginas e 1,5 s. Não garantir que todas as vagas serão tentadas. Cache operacional descartável, separado, somente hashes e datas, reaproveita a infraestrutura existente; seis NS anteriormente verificadas excluídas por hashes reproduzidos no snapshot e7e35852. A NS fora da janela do run anterior não tem ID registrado, então pode reaparecer uma vez. Respostas completas (inclusive vazias) ou detalhes confirmados fora da janela recebem checkpoint; falhas/impacto indisponível não recebem. Até três novas rodadas autenticadas, parar diante de menção qualificada ou componente de inscrição não zero para revisão, ou ao alcançar limite. Cache expira em 90 dias e perda pode reiniciar contagem; não há cron novo nem auto-disparo sucessivo, e após a campanha não repetir indefinidamente. Resultado negativo é limitado à janela, amostra e fonte, não saldo ou inexistência de inscrição. Sem base pública nova nem mudança de regra financeira; reversão por revert. Aguardam CI e validação real.


## Recuperação das datas finais e transição da auditoria — 30/11/2026

Run [46439950949](https://github.com/guimig/observatorio-despesas/actions/runs/46439950949): 360 HTTP 200, 28 datas tentadas, 25 dias completos e três parciais, 125 valores de liquidação recuperados, 132 pares com componentes e dez pares interanuais completos recuperados na mesma consulta. Acervo 14.662 documentos, 7.827 vínculos, 6.723 enriquecimentos pendentes (a fila cresce ao descobrir novos documentos). Cobertura geral 815/1.064 dias, 76,60%; commit 380642bb publicado em [46441762497](https://github.com/guimig/observatorio-despesas/actions/runs/46441762497). Cobertura de listagem fase 2 nas viradas 18/20 e 16/20: faltam 02 e 14/01/2025; 01, 02, 03 e 15/01/2026. Uma NS adicional de 2025 no acervo. A auditoria [46439950919](https://github.com/guimig/observatorio-despesas/actions/runs/46439950919) aguardou corretamente, sem HTTP nem rodada consumida.

Somente na reta final (até seis lacunas elegíveis), o lote intensivo de 63 dias pode reservar todas as datas pendentes. Acima de seis permanece o limite de quatro; lotes pequenos não mudam. Preservar prioridades anteriores, rodízio e o teto de 360 HTTP. A auditoria existente também recebe a conclusão bem-sucedida do backfill da main do mesmo repositório, somente para execuções concluídas de 30/11 a 03/12/2026 UTC. Sem novo cron, com a mesma fila CGU e checkout confiável da main, sem artefato externo nem permissões de escrita. Se a listagem não estiver completa, houver evidência ou três rodadas utilizadas, não chama a API. Pode haver execuções de verificação sem HTTP durante a janela. O modo manual continua depois da janela. Cache de hashes/datas salvo apenas se mudou, para evitar entradas redundantes. Perda do cache ainda pode reiniciar a contagem; a janela temporal limita a transição automática, não prova limite vitalício. Nenhuma mudança de fonte, esquema financeiro, cotas por execução ou classificação. A coleta pode não completar todas as datas num lote; auditoria não é homologação de saldo. Reversão por revert.


## Primeira rodada após cobertura integral e foco das duas restantes — 30/11/2026

Run [46442321040](https://github.com/guimig/observatorio-despesas/actions/runs/46442321040): 360 HTTP 200, 26 dias completos e dois parcialmente recuperados, 131 valores recuperados, 146 pares com componentes, 18 pares interanuais completos. Cobertura 841/1.064 (79,04%), 14.915 documentos, 7.971 vínculos e 6.846 enriquecimentos pendentes. As seis datas finais foram recuperadas; as duas janelas atingiram 20/20 datas com listagem da fase 2 completa. Commit e5f28ce publicado no run 46444087244.

A transição automática [46444087277](https://github.com/guimig/observatorio-despesas/actions/runs/46444087277) consumiu a primeira das três rodadas, 32 HTTP 200, seis consultas de relacionados com 116 referências elegíveis, seis referências examinadas fora da janela, seis NS do calendário verificadas e duas sem detalhe validado. Todos os seis pares de origem consultados tinham valorRestoInscrito explicitamente zero; nenhum texto de inscrição. Cache salvo. As duas rodadas restantes preservam as chaves e limites anteriores. No acervo e5f28ce, 31 NS na janela 2024 e 14 na de 2025; os componentes de inscrição de todos os pares conhecidos de origem estão disponíveis e zerados em cinco NS de 2025, e não nas outras nove. A fotografia não prova inexistência de inscrição.

Aumentar a seleção de NS de calendário de oito para até doze: até oito da origem 2025 e vagas restantes para 2024. Manter a prioridade de 31/12 e de menções explícitas, depois componentes não zero conhecidos e lacunas dos pares de origem, com rodízio. Par duplicado, vínculo não consultado, ausência de par ou componente indisponível não equivale a zero. As referências adicionais com data já conhecida permanecem elegíveis (até duas por coorte); as não localizadas são limitadas a duas no total e consultadas por último. Categorias fechadas de falhas do detalhe, incluindo identidade, fase e datas conflitantes, sem divulgar mensagens, IDs ou textos; nenhuma flexibilização de validação. Contagem de NS pendentes após os checkpoints. Teto de 48 HTTP, 4 min, três rodadas totais e janela de disparo preservados. Não é auditoria exaustiva nem saldo homologado. Sem novos cron, dados persistentes ou mudança financeira. Três testes de regressão; reverter a PR não altera cache nem dados. Resultado autenticado pendente.

## Encerramento operacional da campanha year-end — 02/12/2026

A terceira rodada efetiva [46545242280](https://github.com/guimig/observatorio-despesas/actions/runs/46545242280) terminou com 34 HTTP 200, seis consultas de documentos relacionados, 12 NS examinadas (oito detalhes verificados, quatro indisponíveis), nenhuma menção de inscrição nas oito verificadas nem componente de inscrição não zero observado. O cache registra 18 de 31 candidatas de origem 2024 e 10 de 14 de 2025 revisadas, restando 13 e quatro. Ambas as janelas têm 20/20 dias com listagem de fase 2 completa. As sete execuções seguintes verificadas (46572663076, 46775053700, 46783438960, 46905273042, 46909855989, 46912171385 e 46922387522) retornaram round_limit e zero HTTP. Os resultados são amostrais, não provam inexistência de inscrição ou saldo. O dry-run da CI usa somente acervo canônico e hashes iniciais, sem cache operacional; suas contagens de revisão não representam o avanço real da campanha.

Retirar o gatilho temporário workflow_run e o gatilho push dessa auditoria dirigida, deixando apenas workflow_dispatch com os três modos existentes. Assim a alteração do workflow não dispara nova consulta e a perda/expiração do cache não reinicia automaticamente a campanha. A rotina manual continua disponível para uma nova investigação expressamente decidida, sem aumentar limites. Preservar a fila CGU, o teto por execução, o limite de três rodadas no código, cache minimizado e permissões read-only. Nenhuma alteração de dados, schema, indicador, agenda de outras coletas ou decisão contábil. Rollback por revert, somente se houver necessidade explícita de reabrir a automação; a janela original era temporária. Manter #29 aberta pela semântica RAP.
