# ARPs PNCP — primeira integracao incremental

O PNCP disponibiliza `GET /v1/orgaos/{cnpj}/compras/{anoCompra}/{sequencialCompra}/atas` para recuperar atas vinculadas a uma contratacao. A consulta usa exclusivamente IDs oficiais de compras marcadas `srp=true` no catalogo de licitacoes da Reitoria. Fonte: [Manual de Integracao PNCP v2.6, secao 12.5](https://pncp.gov.br/manual/pt-br/latest/ata_de_registro_de_preco/consultar_atas_de_registro_de_preco_por_compra.html).

## Modelo e limites

- Uma licitacao SRP pode ter zero ou varias atas. Uma ata pode nao gerar compra, contrato ou empenho.
- O arquivo `data/procurement/atas.json` guarda somente ID PNCP da compra, sequencial da ata, numero, datas de assinatura/vigencia/publicacao, cancelamento e permissao de adesao, quando presentes.
- Nao sao persistidos fornecedores pessoas fisicas, respostas brutas, documentos anexos, valores estimados ou quantidades inventadas.
- A primeira etapa **nao coleta itens, fornecedores, participantes, saldos de quantitativos ou contratações decorrentes**. Estes exigem endpoints e chaves de associacao especificos; nao inferir por processo, valor ou proximidade de datas.
- A UG 158459 **nao e inferida** a partir da publicacao centralizada da Reitoria.
- Consulta vazia completa e diferente de consulta falha; resultados anteriores so sao substituidos por resposta valida. Reconsulta de compras SRP apos 30 dias, ate 12 por execucao; consultas novas tem prioridade.
- Valores registrados em ARP nao sao valores empenhados, liquidados ou pagos. A ausencia de ata ou empenho no acervo nao prova irregularidade.

## Operacao

`npm run pncp-atas:plan` apresenta planejamento sem rede nem gravacao. `npm run collect:pncp-atas` consulta a API publica, limitado por `PNCP_ATA_LIMIT` (1 a 50). O workflow `coletar-atas-pncp.yml` executa em serie com as outras coletas, valida e publica apenas JSON minimizado. A interface lista a quantidade de atas vinculadas por ID PNCP, distinguindo consultas pendentes e vazias.

## Proximas etapas

Verificar amostras reais e eventual diferenca de formatos entre API de integracao e API de consulta; integrar itens, resultados, fornecedores PJ e orgaos participantes sem expor dados pessoais; modelar adesoes e contratações decorrentes com evidencia documental. Antes de criar indicador de saldo de ata, obter quantitativos registrados e efetivamente utilizados por item e unidade participante.

## Diagnóstico de cobertura da coleta

A rotina informa quantos procedimentos SRP estão catalogados, quantos foram consultados, quantos ainda não foram consultados e quantos tiveram consulta completa sem ata retornada. Erros são classificados por categoria HTTP/formato, sem registrar resposta bruta. **Consulta vazia não é irregularidade**; falha de consulta não equivale a resposta vazia. A execução real da API deve ser verificada no workflow antes de ampliar a coleta de itens ou fornecedores.

## Cobertura e respostas vazias (novembro de 2026)

A execução real identificou respostas PNCP sem atas com envelope `data: []`, `totalPaginas: 0`, `totalRegistros: 0`. Essa combinação indica consulta completa sem registros, não erro de paginação. Respostas contraditórias ou páginas parciais continuam rejeitadas. Para impedir que os mesmos procedimentos sem atas ocupem todas as vagas de coleta, a seleção diária aplica rotação determinística entre compras elegíveis; consultas completas, inclusive vazias, são revalidadas após 30 dias. A ausência de ata não é irregularidade nem ausência de empenho.

## Participacao administrativa em ARP — coleta incremental

A API PNCP de integracao (Manual v2.6, secao 12.16) permite consultar partes envolvidas em uma ata por GET em `/v1/orgaos/{cnpj}/compras/{ano}/{sequencial}/atas/{ata}/partesenvolvidas`. Os papeis sao gerenciadora (1), participante (2) e nao participante (3). Esta integracao salva **somente** os papeis em que os dados publicados coincidam simultaneamente com o CNPJ do Campus Araquari (10.635.424/0003-48) e com a unidade 158459. Nao atribui automaticamente ao campus atas publicadas pela Reitoria (CNPJ 10.635.424/0001-86, UG 158125).

O arquivo `data/procurement/ata-participants.json` registra o ID oficial da ata, a data da consulta completa e os papeis institucionais confirmados. Nao armazena nomes, CPFs, dados de fornecedores, documentos ou respostas brutas. A consulta e limitada a 12 atas por execucao, com revalidacao apos 30 dias. **Ausencia de correspondencia nao prova ausencia de participacao**: podem existir divergencias de cadastro, publicacao centralizada ou vinculos nao disponibilizados pela API. Nenhuma participacao significa, por si, compra efetiva, empenho ou pagamento.

O endpoint e o esquema foram documentados, mas a coleta real e a cobertura dependem do workflow automatizado. A publicacao no painel sera feita somente apos verificar os resultados reais e a semantica das unidades retornadas.

Fonte: [Manual PNCP, consultar partes envolvidas em ata](https://pncp.gov.br/manual/pt-br/latest/ata_de_registro_de_preco/consultar_partes_envolvidas_em_ata_de_registro_de_preco.html).

### Cobertura distribuída das partes envolvidas

A primeira execução consultou 12 atas de uma única licitação, sem encontrar correspondência simultânea de CNPJ e UG. Para evitar que uma compra com muitas atas monopolize a verificação, o planejamento agora intercala atas de compras diferentes (uma por compra a cada rodada), sem deixar de revalidar as já consultadas após 30 dias. O agendamento executa até 30 consultas por dia útil, respeitando a serialização das coletas. Resultados sem correspondência são evidência insuficiente para atribuição, **não prova de ausência de participação**. O catálogo de participações permanece separado dos dados públicos do painel até validação semântica da API.

### Auditoria do formato real das partes envolvidas

Como as primeiras consultas completas não identificaram a combinação CNPJ/UG do Campus, a coleta registra **somente contagens agregadas em logs efêmeros**: quantidade de linhas, presença de campos de órgão, unidade e papel, e quantas correspondências ocorreram por CNPJ, por UG e simultaneamente. Não imprime CNPJ, CPF, nomes, registros brutos ou valores de fornecedores. Esses diagnósticos não entram no JSON público. A interpretação de uma correspondência depende da estrutura efetivamente publicada pelo PNCP; ausência de correspondência não comprova ausência de participação. A etapa seguinte é validar a semântica dos campos e, somente depois, publicar vínculos confirmados no painel.

## Correção metodológica: órgão publicador, unidade PNCP e UG SIAFI

A licitação e a ata podem ser publicadas pela Reitoria (CNPJ 10.635.424/0001-86, UG SIAFI 158125), inclusive quando diversos campi sejam destinatários potenciais. O CNPJ do órgão gerenciador e a UG de emissão de empenho são dimensões distintas. O campo `unidade.codigo` da API PNCP identifica uma unidade administrativa no contexto do PNCP; **não se deve pressupor que seja igual à UG SIAFI 158459**. A correspondência só pode ser declarada confirmada após documentar um mapeamento oficial entre identificadores. Quando houver apenas CNPJ do campus com papel válido, a resposta é candidata à verificação, não vínculo confirmado. O diagnóstico preserva as contagens, não os registros brutos.

As quantidades globais da ata, quando publicadas, representam o escopo do registro de preços e **não podem ser atribuídas integralmente ao Campus Araquari**. Quantitativos por participante exigem fonte específica de distribuição por órgão/unidade e item; consumo efetivo exige documentos de contratação e empenho. Não estimar saldo de ata como quantitativo registrado menos empenhos sem reconciliação por item e unidade.

**Evidência observada em 21/11/2026:** em lote de 65 partes envolvidas, 60 continham CNPJ e unidade da Reitoria e 5 pertenciam a outras unidades/órgãos; nenhum apresentava CNPJ ou UG SIAFI de Araquari nos campos então examinados. Isso sustenta predominância de publicação centralizada na amostra, mas não prova inexistência de participações ou atas próprias no histórico completo.

## Auditoria de itens e quantitativos por participante

Antes de coletar valores ou quantitativos, o workflow `auditar-detalhes-arp.yml` consulta amostra pequena de detalhes de atas em compras distintas, sem armazenar nem imprimir respostas brutas. O resultado registra somente presença de campos estruturais, sucesso e falhas. **Presença de quantidade total, itens ou fornecedores no detalhe não comprova distribuição por participante**. Se a API não disponibilizar a distribuição de quantitativos por órgão/unidade e item, ela será tratada como informação indisponível; não atribuir os quantitativos globais ao Campus nem estimar a partir de empenhos. O endpoint de detalhe precisa ser validado na execução real antes de qualquer expansão.

## Decisao de escopo: quantitativos institucionais, nao distribuicao interna

**Decisao metodologica de 21/11/2026.** Suspender a investigacao automatizada da distribuicao interna de quantidades por campus em editais, anexos, imagens e PDFs. A informacao podera existir apenas em documentos administrativos nao estruturados e demandara verificacao humana. Nao automatizar OCR, extracao de tabelas ou interpretacao de imagens nesta fase.

Priorizar fontes estruturadas e dados verificaveis por **item e procedimento**, com origem, data e escopo:
- **Quantidade licitada:** prevista no procedimento; nao implica contratacao.
- **Quantidade registrada:** efetivamente consignada na ata; pode diferir da licitada.
- **Saldo para adesoes:** quando publicado por sistema de gestao de atas, e especifico da adesao; **nao equivale** ao saldo contratavel pela gerenciadora ou por Araquari.
- **Saldo contratavel institucional:** exibir apenas quando a fonte identificar inequivocamente esse saldo, o item, a data e o escopo. Nao calcular por subtracao simples de empenhos.
- **Quantidade reservada a Araquari:** nao apurada automaticamente; indicar 'Verificacao documental necessaria' somente quando a consulta realmente exigir essa informacao.

Os registros quantitativos futuros devem passar por `src/arp-quantity-policy.mjs`, com tipologia, origem e data verificaveis. O modulo nao inventa quantidades e nao coleta dados. O PNCP pode publicar a ata e suas condicoes sem detalhar a distribuicao administrativa interna. Os itens/fornecedores so devem ser incorporados depois de verificar endpoints oficiais e a granularidade efetivamente retornada.

A prioridade de integracao seguinte e cruzar licitacoes e atas institucionais com contratos formais e empenhos de Araquari **somente por vinculos documentais verificaveis**. Uma licitacao SRP pode nao resultar em nenhuma contratacao ou empenho.

## Fonte estruturada de itens das licitacoes PNCP

A consulta oficial de itens da compra PNCP usa `/api/pncp/v1/orgaos/{cnpj}/compras/{ano}/{sequencial}/itens`. Diferentemente do detalhe da **ata**, ela permite investigar itens licitados e seus quantitativos. A auditoria `auditar-itens-pncp.yml` testa ate cinco procedimentos SRP distintos e registra somente contagens de campos, quantidade de linhas e presenca de paginacao. Nao armazena valores, fornecedores ou descricoes. A existencia do campo `quantidade` **nao prova** que a quantidade seja registrada em ata ou esteja disponivel para contratacao; e quantidade do item da licitacao. A coleta completa dependera de validacao de formato, paginacao e regras de atribuicao institucional, sem rateio interno por campus.

### Coleta incremental dos itens licitados

O coletor `collect:pncp-tender-items` consulta ate tres licitacoes SRP por execucao, com paginacao completa, validacao dos numeros de item, descricao sanitizada e quantidade numerica. Os dados sao gravados em `data/procurement/tender-items.json` apenas apos completar todas as paginas do procedimento. Falhas descartam a licitacao inteira; nenhuma pagina parcial e publicada. Cada item conserva o ID PNCP de origem e o escopo `ifc_tendered`: **quantidade licitada institucional**, nunca quantidade registrada na ata, saldo disponivel ou reserva de Araquari. O catalogo e validado contra as licitacoes cadastradas e pode ser ampliado sem OCR ou rateio interno. A integracao visual dos itens fica para etapa posterior de verificacao da cobertura e usabilidade.

### Consulta dos itens licitados no painel

O explorador recolhível em Licitações carrega sob demanda o catálogo de itens PNCP validado no build estático. Permite filtrar por descrição, item ou ID PNCP e por procedimento, com paginação de 25 linhas, quantidade licitada institucional e data da coleta. A cobertura informa quantas licitações SRP possuem itens coletados; ausência de item não equivale a quantidade zero nem a ausência de contratação. Não exibe saldo de ata nem reserva de Araquari.

### Ampliação progressiva e tratamento de falhas (novembro de 2026)

O agendamento coleta até cinco licitações SRP pendentes por execução, em vez de três. A seleção usa rotação diária determinística sobre os procedimentos ainda não coletados, de modo que uma licitação com falha repetida não impeça indefinidamente o avanço para outras. Procedimentos bem-sucedidos são preservados; os que falham continuam elegíveis em rodadas posteriores. A seleção não prova completude histórica: a cobertura depende da abrangência do catálogo de licitações, da disponibilidade do endpoint e do sucesso das consultas. Nenhum quantitativo é somado entre itens de unidades de medida diferentes.

### Vinculos documentais com despesas de Araquari

Na tabela de licitacoes, a coluna de instrumentos decorrentes passa a indicar separadamente: (1) NEs da UG 158459 confrontadas entre documentos CGU carregados e referencias do instrumento PNCP; (2) instrumentos com referencia de NE 158459 declarada no PNCP, ainda sem conferencia com documento CGU carregado; (3) instrumentos com indícios administrativos, como processo SIPAC 23349, sem confirmacao de despesa. A contagem de NEs elimina duplicacoes do mesmo identificador. A ausencia de vinculo nao prova inexistencia de contratacao. Nenhuma das contagens representa quantidade adquirida por item, valor empenhado, saldo de ata ou obrigacao de contratar.

### Consulta das evidencias por instrumento

A tabela de licitacoes apresenta a opcao recolhivel **Ver evidencias documentais** para cada licitacao com instrumentos PNCP vinculados. Exibe o identificador do instrumento, a classificacao da evidencia e, quando conferida contra documento CGU da UG 158459 carregado, a NE integral. A lista nao faz consulta remota adicional e sua cobertura depende dos documentos CGU ja carregados na sessao. Ausencia de evidencia nao significa inexistencia de despesa. A informacao e uma relacao documental, nao uma atribuicao de quantidades de itens.

### Conferencia historica de NEs sob demanda

O botao **Conferir NEs em todas as competencias** consulta, apenas quando acionado, os JSONs mensais publicos listados no manifesto da UG 158459 e ainda nao carregados no navegador. Cada competencia e validada antes de entrar no cache; arquivos indisponiveis sao contabilizados sem inventar resultados. A competencia financeira exibida no dashboard permanece inalterada. Apos a carga, os vinculos de licitacoes e contratos sao recalculados com o conjunto de documentos disponiveis. O carregamento nao acessa APIs autenticadas, nao produz novos dados, nao comprova inexistencia de despesa e pode consumir rede/memoria em acervos historicos grandes. O controle manual evita custo de carregamento inicial.

### Indicadores de cobertura dos vinculos

A secao de licitacoes apresenta totais de publicacoes PNCP, publicacoes com instrumentos vinculados, com NE 158459 conferida na CGU, com referencia de NE no PNCP sem conferencia, somente com indícios e sem evidencia identificada. As quatro ultimas classes sao exclusivas e priorizam o nivel mais forte disponivel. Os indicadores sao recalculados conforme novas competencias mensais sao carregadas. O painel exibe quantas competencias publicadas foram consultadas. **Sem evidencia** nao significa que nao houve contrato, empenho ou aquisicao; **com instrumento** nao equivale a contrato formal. Os totais nao sao taxas de contratacao nem indicadores de execucao financeira.

### Auditoria de referencias de NE

O bloco recolhivel de auditoria examina somente referencias explicitas de NE 158459 em instrumentos PNCP. Classifica cada referencia como conferida com documento CGU, ainda nao conferida por falta de competencias carregadas, ou nao localizada no historico mensal publicado integralmente carregado. A ultima situacao e uma lacuna documental, **nao prova inexistencia de despesa nem irregularidade**. Duplicatas do mesmo instrumento e referencia sao eliminadas; a interface limita a exibicao inicial a 100 linhas e informa o total. O escopo e a qualidade do catalogo PNCP e do historico CGU condicionam todos os resultados.

### Relatorio gerencial de auditoria

O painel de auditoria oferece filtro por situacao documental, busca por numero de NE, instrumento ou licitacao e exportacao local em CSV (UTF-8 com BOM, delimitador ponto e virgula). A tabela limita a visualizacao a 100 linhas, mas o CSV inclui **todos os registros filtrados**. A exportacao usa os dados publicos ja carregados no navegador, sem envio a servidor. Celulas com prefixos de formulas sao neutralizadas para reduzir risco de execucao em planilhas. O resultado depende das competencias carregadas e deve indicar cobertura parcial quando aplicavel.

### Inventario dos campos de consulta ja normalizados (revisao de novembro de 2026)

A revisao dos adaptadores e da interface encontrou campos ja coletados que nao integravam a pesquisa textual. Foram adicionados, sem novas consultas de rede:

| Fonte | Campos adicionais pesquisaveis | Cuidados |
| --- | --- | --- |
| Licitacoes PNCP | data de publicacao, competencia, situacao, indicador SRP, codigo da unidade publicadora, valores estimado e homologado em centavos | Pesquisa textual de numeros brutos, nao filtro monetario por intervalo; codigo PNCP de unidade nao equivale automaticamente a UG SIAFI |
| Instrumentos PNCP/Compras.gov | assinatura, inicio/fim de vigencia, competencia, unidade publicadora, valor em centavos, status da coleta de NE e status do elo licitacao-contrato | Busca textual apenas nos contratos formais; instrumentos substitutivos continuam fora da tabela de contratos |
| Auditoria PNCP-CGU | referencia de NE no numero do instrumento, mesmo quando nao ha array de referencias; NE abreviada apenas com UG 158459 expressa no proprio instrumento | Ausencia de NE na CGU continua lacuna, nao prova de inexistencia |

**Campos ainda nao expostos como filtros especificos:** intervalos monetarios, periodo de vigencia, situacao do procedimento, SRP sim/nao, situacao de conferencia de cada instrumento, e fornecedor estruturado por CNPJ. A pesquisa textual nao substitui filtros tipados. **Dados ainda nao disponiveis com comprovacao suficiente:** quantidade efetivamente registrada por ata/item, saldo contratavel por campus, distribuicao interna de cotas, itens efetivamente adquiridos por NE e vinculo entre todos os instrumentos e cada item licitado. Nao inferir esses campos de valores, fornecedor, objeto ou numero do processo.

A presente revisao cobre o **modelo normalizado existente no repositorio**, nao constitui auditoria exaustiva de todos os campos de todas as APIs oficiais. Novos campos externos so devem ser incorporados apos auditoria de esquema, procedencia, protecao de dados e utilidade gerencial.

### Filtros estruturados de consulta

Licitacoes: indicador SRP (sim/nao/todos) e intervalo de valor total estimado. Contratos formais: intervalo de valor contratual e data de vigencia. Valores digitados em reais sao convertidos para centavos e comparados com o campo correspondente. Quando um filtro de valor ou vigencia e aplicado, registros sem o campo necessario nao sao apresentados. O filtro de vigencia requer datas de inicio e termino presentes, e nao considera aditivos ou prorrogacoes ainda nao refletidos no catalogo. O filtro SRP 'nao' exclui registros em que a informacao nao foi publicada. Filtros atuam sobre o catalogo local ja coletado e nao executam buscas adicionais nas APIs externas.

### Campos adicionais da consulta PNCP de publicacoes

A resposta oficial da consulta de contratacoes pode informar `modoDisputaId`, `amparoLegal.codigo`, `dataAberturaProposta` e `dataEncerramentoProposta`. A coleta agora preserva **codigo do modo de disputa**, **codigo do fundamento legal** e **datas de abertura e encerramento de propostas** quando presentes e validos. Sao campos opcionais: ausencia no registro nao implica valor zero nem inexistencia do prazo. Os codigos sao mantidos sem traducao automatica para evitar rotulos juridicos incorretos; datas sao normalizadas para AAAA-MM-DD. Esses dados ficam pesquisaveis e nao sao indicadores de execucao orcamentaria. O historico anterior so sera enriquecido se a fonte for novamente consultada e a cobertura do lote for validada.

### Auditoria de campos de detalhe dos contratos PNCP

Foi criada a auditoria pontual `src/audit-pncp-contract-detail.mjs`, executavel manualmente (o workflow `Audit PNCP contract detail fields` foi aposentado; usar o script localmente). Examina ate oito contratos PNCP do catalogo e registra somente **nomes de campos, tipos e contagens** (presente/nao vazio); nao publica identificadores de fornecedores, valores, textos, CPF, CNPJ ou respostas brutas. O inventario contempla valor inicial/atualizado/acumulado, aditivos, apostilamentos, alteracoes, vigencias, dados do instrumento e referencia oficial da compra. **Presenca de um campo na amostra nao prova completude ou confiabilidade juridica; ausencia nao prova indisponibilidade da API.** Antes de incorporar valores de aditivos ou historicos, e indispensavel confirmar a semantica, cobertura, versionamento e correspondencia documental nas respostas oficiais. O procedimento nao altera o catalogo de contratos nem os indicadores financeiros.

## Evolução — 26/11/2026

- Documentos oficiais: PNCP v2.6 §§12.9–12.10. Consulta GET da lista `/atas/{sequencialAta}/arquivos`; guarda apenas sequencial, tipo e data (se válidos). Links individuais gerados pela identidade oficial. **Nenhum PDF, binário, resposta bruta, título livre ou URL fornecida por terceiros é armazenado**. Não solicitar o endpoint binário na coleta.
- Consultas repetidas Compras.gov são reutilizadas somente em memória durante uma execução; falhas de formato, identidade, paginação e ausência de evidência anterior são distinguidas no log. Fila gira por janela de quatro horas, prioriza pendências; falha não confirma vazio. Sondagem de saldo permanece opcional, não ocupa janela principal por padrão.
- Cruzamentos reversos nas fichas: somente itens de ata efetivamente identificados e candidatos NE com instrumento único e número de item de compra; CNPJ e controle específico exigidos para ata. Não presumir equivalência de item em adesão de compra diferente, nem alocar pagamentos ou liquidações por item.
- Cobertura derivada no build, por exercício da compra (não exercício da assinatura), incluindo listas vazias completas separadas de documentos existentes. Os relatórios de Actions indicam contagens por categoria, sem payload.

## Limites da comparação documental — R54 a R57 (05/12/2026)

As sondagens de duas atas alternativas confirmaram marcadores textuais de identidade, mas não localizaram descrições discriminantes completas (runs 47570244546 e 47570517537). Não inferir fornecedor de item, quantitativo registrado, preço, saldo ou inexistência por esses resultados. A fila alternativa textual exclui somente as referências específicas inconclusivas; a revisão humana continua disponível. O workflow de sondagem documental passa a ser exclusivamente manual, sem consultas binárias na coleta ordinária. O relatório de prontidão distingue atas de compras e itens únicos no subconjunto de atas pendentes com documento tipo 11, evitando multiplicar o trabalho por atas da mesma compra. O relatório não é evidência de aceite dos itens e não altera a persistência canônica.


## R58 — descrição integral de item licitado PNCP (07/12/2026)

A coleta 47816173108 identificou a barreira focal `description_raw_length`: a descrição da contratação investigada excedia o teto local de 240 caracteres. O [Manual de Integração PNCP v2.6, §11.10, campo 8](https://pncp.gov.br/manual/pt-br/latest/contratacao/inserir_itens_a_uma_contratacao.html) e §11.1, campo 17.5, definem Texto (2048) para a descrição. R58 alinha o limite do catálogo licitado a 2.048 unidades de código JS, sem truncar ou substituir a descrição por texto artificial. Aplica a política pública existente ao texto integral antes de aceitar, preserva a rejeição de caracteres de controle, dados sensíveis e páginas incompletas. A validação/build reavalia a política integral para textos acima do antigo limite; descrições curtas já publicadas conservam o contrato de leitura. Nenhuma mudança no limite das descrições CGU, itens ARP, vínculo de fornecedor, resultados, quantitativos, paginação, schema de chaves ou frequência. A recuperação de uma descrição longa não comprova que seu conteúdo corresponda ao documento da ata.


## R59 — controle de formatação da descrição licitada

A primeira coleta após R58 recuperou três descrições anteriormente impedidas pelo limite local, mas duas compras foram rejeitadas por caracteres de controle. R59 distingue quebras de linha/tabulações de outros controles e verifica, apenas como diagnóstico, a política pública em duas variantes transitórias. As descrições continuam rejeitadas enquanto não houver evidência e validação de uma normalização segura; nenhum texto diagnóstico ou identificador é emitido. Resultado licitado não comprova item de ata.


## R59.3 — revalidação uniforme antes de publicar

A proposta elimina a exceção de comprimento curto no validador de descrições canônicas de itens licitados. Toda descrição deve satisfazer a mesma política integral e ser idêntica à versão normalizada, independentemente de ter até 240 caracteres ou ser mais longa, até o teto de 2.048. A alteração não amplia o ingresso de textos nem representa nova coleta. Integrar somente após a validação completa do catálogo e do build, sem excluir ou reescrever registros anteriores. A investigação de normalização de controles de layout continua pendente de evidência operacional.
