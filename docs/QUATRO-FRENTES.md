# Quatro frentes de desenvolvimento — decisão de 30/11/2026

A estratégia aprovada é desenvolver quatro frentes em paralelo, com entregas pequenas e verificáveis. Este plano complementa e atualiza o plano diretor v0.2, sem suspender coletas existentes. O recorte documental e analítico é 2024 em diante. A exceção de séries históricas agregadas e a estratégia antirredundância estão no [plano orçamentário integrado](ORCAMENTO-INTEGRADO.md).

| Frente | Próxima entrega | Critério de passagem |
| --- | --- | --- |
| Financeira — CGU | Manter backfill, enriquecimento e investigação RAP limitada; identificar parâmetros e acesso à consulta de favorecidos finais e relações licitatórias | Cobertura por dia/fase; consulta pequena com identidade SIAFI integral; campos minimizados e paginação; não confundir favorecido documental com destinatário final |
| Contratual — PNCP/Compras.gov.br | Inventariar módulos de contratações, contratos/itens, ARP/unidades/adesões/empenhos, UASG e OCDS; PNCP atualização/PCA/cobranças | Acesso real em amostra restrita ao IFC; identidade e granularidade oficial; verificar retorno e limites antes de integrar; aditivos e cobrança não provam pagamento |
| Orçamentária — SIOP/SIDRA | Sondar valores anuais de dotação inicial, lei mais créditos, empenhado, liquidado e pago da UO 26422 no SPARQL oficial; depois validar com painel oficial e definir deflator SIDRA | Uma linha agregada por exercício com data-base, contagem de itens única e cobertura das métricas; valores em centavos; UO jamais equivale à UG 158459 |
| Integração — todas | Auditoria reproduzível das relações já existentes no acervo, utilizando o mesmo grafo da interface | Contagens de vínculos confirmados/candidatos, lacunas, documentos de impacto, itens e atas; sem duplicar registros ou publicar inferências financeiras |

## Fora do escopo neste momento

Emendas parlamentares (não remover os campos já recebidos), dimensão de materiais/serviços CATMAT/CATSER e pesquisa comparativa de preços. Não adiar os itens da NE, dos procedimentos, das atas ou dos contratos: fazem parte da rastreabilidade. Tesouro Gerencial, STA e acesso autenticado do Contratos.gov.br seguem suspensos/condicionados. Não criar credenciais novas.

## Primeira entrega: sondagens e baseline

- Expandir a sondagem de metadados OpenAPI da CGU, PNCP e API pública Dados Abertos Compras.gov.br, sem chamar rotas financeiras novas ou logs de payload. A sondagem legada fica disponível por opção manual. Não pressupor autenticação, cobertura ou disponibilidade pela documentação.
- A sondagem SIOP usa uma consulta anual por exercício, somente UO 26422, em memória, sem guardar dados, sem consulta nacional e sem publicar valores no Pages. Verifica contagem total e distinta dos itens, presença de cada métrica, unicidade da data-base e precisão decimal; divergência ou ausência bloqueiam resultado. Valores agregados observados, quando obtidos, são preliminares e ainda exigem confronto com a fonte oficial. A data de atualização do grafo não é necessariamente a data contábil de cada evento.
- Reutilizar o grafo existente para produzir um resumo de cobertura na CI, sem API, payload, identificadores pessoais, cache ou nova base. Os números representam o acervo carregado, não universo institucional completo, e são dependentes da cobertura CGU/PNCP.
- O workflow de sondagem é manual ou acionado uma vez pelo push das mudanças, sem novo cron. Limitar a consulta SIOP a três exercícios (2024 até 2026 nesta fase), timeout de 25 segundos por exercício e corpo de 64 KiB; não reexecutar continuamente falhas.
- Nenhuma alteração de rotina de coleta, indicadores da interface ou schema publicado nesta entrega. A CI valida a sondagem com respostas sintéticas e executa o diagnóstico local. Acesso real precisa ser conferido nos resumos do workflow após merge.

## Próximas entregas (dependentes dos resultados)

1. Compras.gov.br: validar parâmetros reais e executar consultas pontuais por ID PNCP/UASG/contrato ou ata conhecidos; priorizar itens de contratos e adesões por item. OCDS apenas com filtro oficial do comprador e recorte; não coletar universo nacional.
2. CGU: após checagem dos metadados, testar favorecidos finais com amostra de poucos documentos da fase de pagamento da UG 158459, utilizando o segredo existente no runner. Não persistir nomes/CPF/contas; exigir necessidade e modelo minimizado antes de incorporar.
3. SIOP: comparar os totais observados com o painel/consulta oficial. Se forem coerentes, propor catálogo anual pequeno separado por UO e data-base, sem equiparar ao crédito local nem calcular participação indevida. SIDRA em etapa própria.
4. Integração: escolher as lacunas com maior ganho a partir das contagens reais; aumentar vínculos por chaves oficiais e mensurar a cobertura após cada PR. Preservar distinção entre confirmado, candidato e ausente.

## Fontes oficiais

- CGU: https://api.portaldatransparencia.gov.br/swagger-ui/index.html
- Dados Abertos Compras.gov.br: https://dadosabertos.compras.gov.br/swagger-ui/index.html
- PNCP consulta: https://pncp.gov.br/api/consulta/swagger-ui/index.html
- SIOP, exemplos SPARQL: https://orcamento.dados.gov.br/siopdoc/doku.php/acesso_publico:scripts_sparql

Rollback: reverter o PR; nenhum dado, checkpoint de coleta ou indicador é alterado.
