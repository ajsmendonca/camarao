# Sistema de controle da produção de camarão — contexto do projeto

Este arquivo resume tudo o que foi decidido nas conversas com o Antônio (dono) até 24/11/2026.
Leia antes de mexer no código. Idioma do projeto e da interface: **português do Brasil**.

## Quem e o quê
- Dono: Antônio (engenheiro civil, Aracaju/SE). Fazenda de camarão (carcinicultura) em **Itaporanga D'Ajuda/SE**,
  empresa **Barra Maricultura**, 8 viveiros escavados (V01–V08, ~3 ha cada; V08 3,8 ha).
- Hoje usam o app **Meu Pescado** (app.meupescado.com.br, feito em Bubble). Objetivo: substituí-lo por sistema próprio.
- **Financeiro fica no Apresenta.me** (ERP que ele já usa nas outras empresas). Este sistema controla **só a produção**.
- Stack preferida: **Supabase + Vercel + GitHub** (ele sobe arquivos no GitHub pelo navegador, sem git local).

## Arquitetura
**Duas partes no mesmo endereço e login (feito em 25/11/2026, a pedido do Antônio):**
- **Coletor de campo** (`src/App.jsx`, celular, offline): Ração (trato/bandejas), Biometria, Água, Ocorrência, Insumos,
  Estoque (só saldo) e os cartões dos viveiros. Perfil campo só vê o coletor.
- **Escritório** (`src/Escritorio.jsx`, gestor/admin; menu lateral; no celular < 900 px vira botão **☰ Menu** no topo que abre a lista completa com os grupos; tabelas largas rolam para o lado com a 1ª coluna fixa):
  Menu em 3 grupos — **Produção**, **Acompanhamento do campo**, **Gestão** (25/11/2026).
  **Lançar pelo escritório (01/12/2026)**: nas páginas de Acompanhamento o formulário fica à direita (fixo ao rolar) no computador; em tela
  < 1100 px vira o botão laranja **"＋ Lançar …"** no topo, que abre o formulário. Painel tem a faixa **"Lançar:"** com atalhos
  (trato/bandejas, pesagem, biometria, água, ocorrência, insumo). **Pesar ração** também está no menu do escritório.
  **Acompanhamento do campo** (`src/Acompanhamento.jsx`; lê do banco, filtro por viveiro e período 7/15/30/90 dias/ciclo; formulário de
  lançamento ao lado): **Ração** (resumo por viveiro: plano, hoje, % do plano, tratos, ontem, média 7 d, bandejas, consumida, FCA;
  matriz dia × viveiro do colocado com letra Z/P/M das bandejas; por viveiro: gráfico colocado × consumido, bandejas e tratos),
  **Biometria** (resumo, ganho g/sem, curva de crescimento de todos, lista; **📋 Copiar texto para WhatsApp** (03/12/2026, pedido do Antônio):
  no **modelo do Antônio**: `Biometria 03/12/2026` e uma linha por viveiro `Ve-01: 15,08g (92dias)+1,28 - 2.833 kg` (peso, dias de cultivo,
  ganho desde a biometria anterior pelos pesos arredondados, biomassa esperada); viveiro sem biometria (só o peso do povoamento) não entra;
  `TextoWhatsApp` em Acompanhamento.jsx), **Água** (última leitura, OD mínimo, gráfico por parâmetro,
  lista com fora da faixa em vermelho), **Ocorrências** (mortalidade e % das PL, por tipo, lista), **Insumos** (matriz produto × viveiro, lista).
  Painel · Viveiros e ciclos (tabela de todos + formulário do escolhido) · Plano de ração (**todos os viveiros lado a lado,
  editável**: sobrevivência, ração, kg/dia, ±%, tratos, vale a partir de, recado; salva só as linhas alteradas; mesmo nº
  de tratos → reparte na proporção do plano atual; "detalhar" abre o formulário com divisão manual; **📋 Copiar texto para WhatsApp** (10/12/2026, pedido do Antônio, para operador sem o app: `PlanoWhatsApp` em Escritorio.jsx — plano salvo que vale hoje, por viveiro: ração, kg/dia, cada trato com lanço + bandejas da checagem, recado, plano de amanhã se houver, e total por ração; escolha **Hoje / Amanhã** — amanhã usa `v.planoAmanha`/`v.pesagemAmanha` de App.jsx: plano lançado que vale amanhã ou o padrão do dia de cultivo seguinte)) · Despescas
  (previsões e lançamento + tabela **Despescas realizadas** (03/12/2026, pedido do Antônio; `DespescasRealizadas` em App.jsx): viveiro, data, tipo,
  dias, biomassa, peso, camarões, sobrevivência, FCA, cliente, NF, valor (NF-e autorizada; antigas = faturamento do Meu Pescado; sem nota = previsão),
  R$/kg, quem lançou, total; filtro 90 dias/6 meses/1 ano/tudo; no coletor (gestor) é a aba "Realizadas") · Estoque (tabela com saldo, mínimo, dias pelo plano, **preço médio** e valor + Entrada/Contagem/
  Produto) · Financeiro (custo dos ciclos abertos + notas do Apresenta.me) · Lançamentos (Histórico/Registros) ·
  Cadastros (clientes, fornecedores, sincronizar) · Configurações (preço de tabela, impostos, **preço da PL sem nota**,
  Equipe (admin), minha senha). Endereço `…/#e-<página>` (ex.: `#e-plano`; o antigo `#painel` vale) sobrevive ao recarregar.
- Gestor/admin alternam: botão **"Escritório"** no coletor e **"Coletor de campo"** no menu. A escolha fica guardada no
  aparelho (localStorage `modo`); sem escolha, abre o escritório em tela ≥ 900 px e o coletor no celular.
  No escritório, salvar mantém a página (remonta com os dados novos); lançamentos também vão pela fila offline.
1. **App de campo** (este repositório) — PWA React/Vite, funciona offline. Pronto (protótipo).
2. **Painel do escritório** — v1 feito em 24/11/2026 (`src/Painel.jsx`; página Painel do escritório). Precisa de sinal (busca o histórico no Supabase via
   `carregarPainel` em `data.js`; na demonstração usa séries de exemplo). Mostra: indicadores (viveiros em cultivo,
   biomassa estimada, **valor de venda estimado**, ração hoje × previsto, despesca prevista em 30 dias em kg e R$, ração em estoque e dias pelo plano);
   alertas (≥110 dias crítico, >90 atenção, OD<3, muita sobra/zerou, sem biometria ou >10 dias, sem plano, sem
   sobrevivência estimada, previsão atrasada, estoque abaixo do mínimo, ração <7 dias); tabela dos viveiros (dias, PL,
   PL/m², peso, ganho g/semana, sobrev. est., biomassa est., **R$/kg e valor de venda** (biomassa est. × preço: da previsão
   de despesca do viveiro, senão **preço de tabela** pelo último peso), ração consumida, linha de total, **FCA parcial** = consumida ÷ (biomassa est.
   + despescada), ração hoje/plano, bandejas, OD; impostos est., resultado est. e **resultado/dia** = resultado est. ÷ dias
   do ciclo desde o início da preparação, e **resultado/dia cultivo** = ÷ dias de cultivo; colunas **Dias parado / Dias cultivo / Dias total** (24/12/2026, pedido do Antônio); no total, a soma dos viveiros); por viveiro: curva de crescimento (peso × dias, linha de referência
   em 90 dias) e ração colocada por dia nos últimos 30 dias com o previsto tracejado; previsões de despesca; estoque;
   **histórico de ciclos encerrados**: quadro por faixa de dias de cultivo (até 89, 90–109, ≥110: ciclos, sobrevivência,
   FCA, peso, R$/kg vendido, custo/kg, resultado, ciclos positivos) e tabela ciclo a ciclo com faturamento, custo,
   resultado e cliente (view `vw_ciclo_financeiro_historico`, só gestor). Gráficos em SVG próprio, com dica ao passar o mouse.
   Falta: custos/resultado (Apresenta.me), plano de ração lado a lado editável no painel.
3. **Integração Apresenta.me** — sincronização **funcionando desde 24/11/2026**. **Só leitura**.
   - **Edge Function `apresentame`** (`supabase/functions/apresentame/index.ts`; gestor/admin chamam pelo botão "Sincronizar
     agora" em Cadastros): busca `GET {APRESENTAME_URL}/transactions?filter[business_id]=1754&sort=-date&include[]=plan&
     include[]=person` paginado (para quando a página inteira é anterior ao "desde": 60 dias antes do último copiado, ou
     01/01/2026), ignora transferências internas, grava em `financeiro_lancamentos` (upsert por `apresentame_id`) e liga
     pessoas: despesas → `fornecedores`, receitas → `clientes` (por `apresentame_person_id`; se já houver o mesmo nome sem
     ligação, liga). Log em `integracao_execucoes`. Publicar como a função `usuarios` (slug `apresentame`).
   - **Segredos no Supabase** (projeto camarao › Edge Functions › Secrets; nunca no app nem no chat): `APRESENTAME_URL`
     (endereço base da API), `APRESENTAME_TOKEN` (chave) e, se a chave não for `Authorization: Bearer`, `APRESENTAME_HEADER`
     (nome do cabeçalho). **Configurados em 24/11/2026**: o Antônio cadastrou `APRESENTAME_TOKEN` no painel do Supabase;
     `APRESENTAME_URL` = `https://api.apresenta.me` (descoberto testando endereços do Apresenta.me; formato Bearer).
     1ª sincronização (desde 01/01/2025): 43 despesas, R$ 115.634,45, de 15/10/2026 a 15/12/2026 (vencimentos), 26
     fornecedores criados; nenhuma receita (as vendas ainda não são lançadas no Apresenta.me).
   - **Custos por ciclo (feito em 25/11/2026)** — views `vw_preco_medio` (preço médio ponderado: `produtos.custo_inicial` =
     preço do Meu Pescado × saldo inicial + entradas com `valor`), `vw_consumo_ciclo` (racao incl. histórico, bandejas,
     insumos, consumo_anterior, povoamentos com produto), `vw_notas_rateio`, `vw_custo_rateio` (por nota: valor × área do
     viveiro ÷ área dos ciclos abertos na data `competencia`/`data`; inclui perdas = ajustes negativos × preço médio) e
     `vw_custo_ciclo` (ração, insumos, pós-larva — PL sem produto × `configuracoes.preco_pl_milheiro` (R$ 14) —, comum,
     comum_provisorio, direto). Tabela `financeiro_destino` (por nota: estoque | ja_no_estoque | ciclo | rateio | ignorar).
     Entrada via nota: `estoque_movimentos.apresentame_id` + `valor` (nota com vários produtos: valor dividido pela
     quantidade ou informado). Centro 1829 (Investimento) fica fora.
   - **Painel** (`src/Financeiro.jsx`): tabela de viveiros com **Custo até hoje** e **Resultado est.** (valor de venda −
     custo); quadro "Custo dos ciclos abertos" (ração, insumos, PL, comum, provisório, direto, total, custo/kg est.);
     quadro **"Notas do Apresenta.me"** (filtro "A classificar" = Ração/Larva/Insumos sem destino; Classificar: entrada no
     estoque (produto + quantidade), já contabilizada, direto de um ciclo, comum, não é custo; Desfazer — entrada de
     estoque só o admin desfaz). Em 25/11/2026: 9 notas a classificar (7 de ração/aditivo, 2 de larva = PL do V02/V07,
     já contadas pelo povoamento). **Classificadas em 25/11/2026 a pedido do Antônio**: 4 notas de ração da Guaraves
     (R$ 70.152 ≈ consumo desde 14/10 + estoque de 24/11) e 2 de larva (PL do V02/V07) → `ja_no_estoque`; aditivos e
     probiótico INNUTRI (R$ 1.840, não controlados no estoque) → `rateio`. Custo dos ciclos abertos caiu de ≈ R$ 230 mil
     para ≈ R$ 158,5 mil, sem provisório. Notas novas de ração (depois de 24/11) → "Entrada no estoque".
   - **Custo médio MÓVEL por data (02/12/2026, decidido com o Antônio)** — substituiu o preço médio único (que era retroativo: uma nota nova
     mudava o custo até de ciclos já fechados). Função `custo_estoque_movel()` (plpgsql, security invoker): por produto, em ordem de data,
     entrada com valor recalcula a média; consumo sai à média do dia; recebimento sem nota entra à média do dia (não muda a média) e, ao ligar a
     nota, vale pelo valor dela **na data da chegada** — só o consumo posterior é recalculado; saldo inicial = `custo_inicial` (consumos anteriores,
     histórico e `consumo_anterior` usam esse preço e não baixam o saldo); perda de contagem sai à média do dia (rateio). `vw_preco_medio` (mesmas
     colunas) = média atual; `vw_custo_rateio` e `vw_custo_ciclo` usam a função. `vw_custo_ciclo` ganhou `custo_provisorio`/`aguardando_nota`
     (há entrada sem valor de produto que o ciclo consumiu depois da chegada) e `sem_preco_produtos`. Financeiro mostra o selo **provisório** e
     avisos (aguardando nota; consumo sem preço). Aplicado em produção em 02/12/2026: custos dos ciclos abertos idênticos aos de antes (nenhuma
     nota ligada ao estoque ainda). Por isso **não** se congela o custo na despesca: o ciclo fica "provisório" até as notas chegarem.
   - **Ciclos encerrados — resultado (02/12/2026, pedido do Antônio)**: quadro no Financeiro (`CiclosEncerrados` em Financeiro.jsx) com os ciclos
     encerrados desde 24/11/2026: dias, despescado, sobrevivência, FCA, **venda** (NF-e autorizada em produção ligada às despescas; sem nota,
     preço da previsão × kg), custo por grupo (`vw_custo_ciclo`), custo/kg, impostos est. (% configurado), ICMS destacado na NF, resultado e
     resultado/kg. 1º ciclo: **V05** (14/07–02/12, 113 d de cultivo, 2.786 kg, FCA 1,25, NF 49 R$ 71.043, custo R$ 26.644 = R$ 9,56/kg,
     resultado est. ≈ R$ 35,2 mil; após as despesas do Meu Pescado em 03/12: custo R$ 36.391, resultado ≈ R$ 25,4 mil); ICMS da NF 19% > 13% configurado
     (confirmar carga real com o contador). **NF 49 (1ª em produção) autorizada em 02/12/2026**, após corrigir bug que multiplicava por 10 as
     alíquotas IBS/CBS ao salvar a configuração (leitura de "0.1").
   - **Painel › histórico de ciclos encerrados (03/12/2026)**: `vw_ciclo_financeiro_historico` agora junta, além do Meu Pescado
     (`vendas_historico`), os ciclos encerrados no sistema (origem 'Sistema'): faturamento = NF-e autorizadas das despescas (sem nota: previsão),
     custo = `vw_custo_ciclo`, resultado = faturamento − impostos (%) − custo. O V05 aparece com R$ 71.043 / R$ 26.644 / R$ 35.163.
   - **Despesas do Meu Pescado (03/12/2026, pedido do Antônio)**: o Apresenta.me só tem despesas a partir de out/2026. Do "Fluxo de caixa" do
     Meu Pescado (01/07–03/12/2026, 159 despesas pagas) entraram **71 lançamentos, R$ 89.839,73** em `financeiro_lancamentos` com
     `apresentame_id` **negativo** (−1…−71), `origem = 'Meu Pescado'`, centro 765, descrição "[Meu Pescado] …", data = competência = pagamento;
     vão ao rateio como as notas. Ficaram de fora: ração/larva/insumos (já no custo pelo consumo), retroescavadeira + frete (investimento),
     gado/vacinas, impostos das NFs de venda e 21 lançamentos que já vieram do Apresenta.me (cruzados por valor/fornecedor/data).
     Decidido pelo Antônio: entram **salários de jul a nov** (o Apresenta.me não tem a folha, só INSS/FGTS — o escritório deve passar a lançá-la),
     seguros Geely/Ranger, peças do Gator, ITR e perícia judicial. No Apresenta.me, PIS/COFINS/ICMS/FECOEP de out/2026 e 2 notas de rebanho
     → `financeiro_destino` = ignorar (o resultado já desconta os impostos estimados). V05: custo R$ 26.644 → R$ 36.391; resultado est.
     R$ 35.163 → ≈ R$ 25.417. Energia: só há a conta de set/2026 no Meu Pescado e out–nov no Apresenta.me (jul/ago faltam nos dois).
   - **Rateio por período (10/12/2026, pedido do Antônio)** — antes o rateio era só na data de competência (dividido pela área dos ciclos abertos
     naquele dia). Agora cada despesa comum tem um **período** (padrão: o mês da competência; tabela `financeiro_periodo` guarda o período editado)
     e é dividida por **hectare × dia** entre os ciclos abertos dentro dele (ciclo aberto conta até o fim do período). `vw_notas_rateio` ganhou
     `periodo_ini/periodo_fim/periodo_editado`; `vw_custo_rateio` reescrita; `vw_rateio_por_nota` (quanto de cada despesa foi para cada ciclo).
     Perdas de estoque continuam na data da contagem. Tela: Financeiro › Notas do Apresenta.me, coluna **"Período do rateio"** → abre a divisão
     por ciclo, atalhos (mês da competência, mês anterior, trimestre, ano, 12 meses) e datas livres; "Voltar ao mês da competência".
     Efeito da troca: V05 rateio R$ 14.325 → R$ 14.216; V08 R$ 18.146 → R$ 18.007; ciclos que fecharam no meio do mês ganharam a parte do mês.
     Atenção: no Apresenta.me a competência dos impostos/salários costuma ser a data de pagamento (ex.: PIS/COFINS "mês 10/2026" com competência 09/11).
   - **Impostos reais de out/2026** (conferido em 10/12/2026): vendas de out R$ 92.181 (despesca 23/10 R$ 18.144 + NF 48 R$ 74.037) →
     COFINS R$ 2.765,43 (3,00%), PIS R$ 599,18 (0,65%), ICMS R$ 1.270,86 (1,38%, após créditos), FECOEP R$ 181,44 (0,20%) = **5,23%**, sem IRPJ/CSLL
     (trimestrais) — bem abaixo dos 13% configurados. A NF sai com PIS/COFINS CST 01 alíquota zero, mas a empresa paga 3,65% (regime cumulativo):
     conferir com o contador.
   - **Impostos da venda por nota (10/12/2026, pedido do Antônio; "tem que incluir o INSS sobre faturamento")**: guias do Apresenta.me
     classificadas como destino **`imposto`** (`financeiro_destino.imposto_tipo` pis|cofins|icms|fecoep|irpj|csll|inss|outro e `valor_imposto` =
     parte da guia que é da venda; o resto — ex.: INSS da folha — continua no rateio pela `vw_notas_rateio`). Período da guia = mês das vendas
     (padrão: mês anterior à competência; editável como no rateio). Views: `vw_vendas` (NF-e autorizadas em produção + `vendas_historico` +
     despescas sem nota pela previsão), `vw_imposto_guias`, `vw_imposto_venda` (por venda e tipo: guia real dividida pelas vendas do período,
     proporcional ao valor; sem guia do tipo → estimativa `configuracoes.imposto_venda.componentes`), `vw_imposto_ciclo`; `vw_ciclo_financeiro_historico`
     (origem Sistema) usa o imposto por nota. Estimativa (Configurações › Impostos, por imposto; `pct` = soma, usado no Painel para os ciclos abertos):
     PIS 0,65 · COFINS 3,00 · ICMS efetivo 1,38 · FECOEP 0,20 · IRPJ 1,20 · CSLL 1,08 · **INSS sobre faturamento 2,05** (PJ rural: 1,7 + 0,1 RAT + 0,25 SENAR
     — conferir com o contador) = **9,56%** (antes 13%). Classificadas em 10/12/2026: PIS/COFINS/ICMS/FECOEP 10/2026 (antes "ignorar") e INSS 10/2026
     (guia R$ 3.016,82 = 3,27% das vendas de out; o INSS da venda é 2,05%, mas **o Antônio preferiu (10/12/2026) a guia inteira na venda**, nada no rateio; estimativa segue 2,05%).
     Resultado com impostos estimados (guias de dez ainda não pagas): V05 R$ 28.200, V08 R$ 26.259. Ciclos encerrados (Financeiro) e Fechamento (PDF)
     mostram imposto real/estimado; Classificar › **Imposto da venda** (tipo + parte da venda).
   - **Financeiro › Atualizar busca no Apresenta.me (10/12/2026, pedido do Antônio)**: o botão roda a sincronização (`apresentameFn('sincronizar')`) antes de
     reler; mostra a última busca. Antes só relia o banco — a última sincronização tinha sido em 26/11.
   - Falta: receitas (vendas lançadas no Apresenta.me ligadas à despesca) → resultado real dos novos ciclos.
   Decidido em 24/11/2026:
   - Empresa: **Barra Maricultura LTDA (business_id 1754)**; hoje todas as despesas vão no centro de custo
     **Fazenda Santo Antonio (id 765)**, separadas por plano de contas (Ração 15368 — inclui probiótico —, Energia 40,
     ITR 15336, Manutenção máquinas 15337, Combustível 39, Vale alimentação 9180 etc.).
   - **Regra de custo (decidida em 24/11/2026)** — o sistema puxa **todas** as despesas da Barra Maricultura, exceto o centro
     **Fazenda Santo Antonio – Investimento (1829)**, que nunca entra no lote. Para cada nota:
     1. ligada a uma **entrada de estoque** → vai aos viveiros pelo consumo (ração/insumo) ou povoamento (PL), a preço médio;
     2. **atribuída a um ciclo** pelo gestor → custo direto daquele ciclo;
     3. **todo o resto é rateado automaticamente** por hectare × dia entre os ciclos abertos (preparação + cultivo)
        na data do lançamento (`vw_ciclo_resumo.hectare_dia`).
     Notas com plano **Ração (15368)**, **Larva do Camarão (16636)** ou **Insumos de viveiro (16938)** não ligadas ao estoque
     aparecem no painel como *"provável estoque não lançado"* e contam no rateio como **provisórias**; ao serem ligadas,
     saem do rateio e o custo é recalculado. Perdas de estoque (ajuste negativo de contagem) também vão para o rateio.
   - O escritório continua lançando tudo em Fazenda Santo Antonio (765); só investimento vai no 1829. Sem centro por viveiro.
     (O centro "Fazenda Santo Antonio – Viveiros" (1830) foi criado e depois **inativado** — não é usado.)
   - Plano de contas CAMARÃO (15367): Ração 15368, Larva do Camarão 16636, Análise de Água – ITPS 16637,
     Insumos de viveiro 16938 (criado em 24/11/2026 para calcário, fertilizante, probiótico).
   - **O Apresenta.me não tem itens** (só valor, fornecedor, plano, descrição). Quantidade vem do sistema de produção
     (entrada de estoque); valor vem do lançamento financeiro → preço médio = Σ valor / Σ quantidade por produto.
     As notas lançadas pelo **Sistema de Vistos** trazem nas observações a **chave da NF-e** (`[chave=44 dígitos]`), o que
     permitiria ler os itens do XML — **não usado por ora**.
   - Entrada de estoque deve poder escolher a nota do Apresenta.me (fornecedor/valor/NF → preço médio); se a nota
     tiver vários produtos, o gestor divide o valor (sugestão proporcional à quantidade).
   - O Antônio prefere controlar pelo Apresenta.me (não depender do XML do Sistema de Vistos).
   - **Receita / venda** (decidido em 24/11/2026): a **despesca é lançada no sistema do camarão**; a venda é lançada no
     Apresenta.me pelo escritório como receita da Barra Maricultura, plano **RECEITAS › RECEITA › Venda de camarão (16939)**
     (criado em 24/11/2026), com o cliente. O gestor liga a(s) receita(s) à despesca (uma despesca pode ter várias vendas)
     → preço médio/kg, receita e resultado do ciclo. Em 24/11/2026 **não havia nenhuma receita** da Barra Maricultura no
     Apresenta.me (as vendas estavam só no Meu Pescado).
   - **Cadastros** (botão 🤝; gestor/admin; precisa de sinal; `src/Cadastros.jsx`): abas Clientes e Fornecedores com busca,
  novo, correção (nome, CPF/CNPJ, telefone, cidade, observação, ativo) e marca "Apresenta.me #id" nos ligados; quadro da
  última sincronização e botão "Sincronizar agora". Tabela `fornecedores` (gestor lê/grava).
- **Fornecedores e clientes** (decisão anterior): sem cadastro próprio completo. Vêm do Apresenta.me, **só as pessoas com lançamentos da
     Barra Maricultura** (o cadastro de pessoas é compartilhado com as outras empresas do Antônio). Fornecedor vem da nota
     ligada à entrada de estoque. Exceção: tabela `clientes` local (para previsões de despesca), alimentada pela integração
     (`apresentame_person_id`) e por **pré-cadastro** do gestor para comprador novo (nome, telefone).
   - O Antônio já tem a chave de API; vai como segredo no Supabase (Edge Function), nunca no app nem no chat.
   - API: `financial.transactions.index` com filtros `business_id`, `cost_center_id`, `type` (debit/credit), include `plan`.

4. **Nota fiscal de produto (NF-e modelo 55)** — feito em 01/12/2026. Decidido pelo Antônio: **emissão direta com a SEFAZ, dentro do
   sistema** (sem emissor contratado). **Série 2, próximo nº 49 em produção** (decidido pelo Antônio em 01/12/2026: continua a série do
   Meu Pescado/Focus NFe, cuja última nota foi a NF 48 de 27/10/2026) — **o Meu Pescado não pode mais emitir na série 2**. Homologação
   tem numeração própria (`proximo_numero_homolog`). Conexão testada em 01/12/2026: SVRS homologação respondeu 107 em 300 ms.
   Cliente W F DOS SANTOS COMERCIO E SERVICOS com cadastro fiscal preenchido pelo XML da NF 48 (a pedido dele).
   NFS-e de aluguéis: esperar (ele vai mandar as notas; aluguel em geral não tem ISS — confirmar com o contador).
   - **Servidor** `api/nfe.js` (função do Vercel, região **gru1** São Paulo; `api/_nfe/`: `xml.js` monta NF-e 4.00 / eventos / inutilização,
     `certificado.js` lê o .pfx com node-forge, assina XMLDSig RSA-SHA1/C14N com xml-crypto e cifra AES-256-GCM, `sefaz.js` SOAP 1.2 com TLS
     mútuo na **SVRS** (autoriza Sergipe; cUF 28), `danfe.js` DANFE retrato com pdfkit + código de barras bwip-js). Ações: info, certificado
     (só admin), status, emitir (síncrono indSinc=1; 103 → consulta recibo; rejeitada pode ser **reenviada com o mesmo número**), consultar,
     cancelar (110111, justificativa ≥ 15), cce (110110, até 20), inutilizar, xml, danfe, **evento** (PDF da carta de correção — DACCe — ou do
     cancelamento, e XML do procEventoNFe; na lista, ao abrir a nota aparece "Eventos da nota" com 🖨️ Imprimir e XML).
     Homologação em 01/12/2026 — tudo testado: NF-e nº 1 série 2 autorizada (prot. 328260000029229), CC-e nº 1 (prot. 328260000029230),
     cancelamento (prot. 328260000029234), DANFE, PDF/XML dos eventos. Falta: Antônio virar para produção (série 2, próximo 49).
   - **Segurança**: o servidor age **com o login de quem chama** (token do Supabase + anon key; RLS: gestor/admin gravam notas e eventos, só admin o
     certificado; `nfe_reserva_numero` confere eh_gestor). **Não usa a chave de service role** (a cópia para o Vercel foi bloqueada e o desenho
     mudou). Único segredo no Vercel: `NFE_CHAVE` (32 bytes aleatórios, "sensitive", só produção) que decifra o certificado em `nfe_certificado`.
     TLS com a SEFAZ: tenta verificação completa; se a cadeia ICP-Brasil não for reconhecida, confere o nome do servidor **antes** de enviar
     e loga o emissor (`[nfe] TLS sem cadeia reconhecida`) — depois dá para fixar a cadeia.
   - **Banco**: `nfe_config` (ambiente 2=homologação/1=produção, série, `proximo_numero` e `proximo_numero_homolog` separados, emitente,
     padrões, resp_tecnico), `produtos_fiscais` (I0119 Camarão Médio in Natura com cabeça, NCM 03061710, CST 000, CFOP 5101/6101, ICMS 19%
     SE / 12% outros estados, PIS/COFINS **CST 01 alíquota zero** e IBS/CBS CST 000 cClassTrib 000001 — como no XML da NF 48), `notas_fiscais` (status processando|autorizada|rejeitada|
     cancelada|denegada|inutilizada; xml = nfeProc), `nfe_eventos`, `nfe_certificado`; clientes ganharam ie, ind_ie, logradouro, numero,
     complemento, bairro, cep, cod_municipio, uf, email. Emitente pela NF 48: CNPJ 07.330.729/0001-75, IE 271115513, CRT 3 (Lucro
     Presumido), Itaporanga D'Ajuda IBGE 2803203 (conferir na 1ª nota de teste).
   - **Telas**: escritório › **Notas fiscais** (faixa do ambiente; emitir a partir de uma despesca dos últimos 60 dias — cliente e preço da
     previsão — ou avulsa; cadastro fiscal do cliente com "buscar pelo CNPJ" na BrasilAPI pelo navegador; lista com DANFE, XML, consultar,
     reenviar, inutilizar, carta de correção, cancelar) e Configurações › **Nota fiscal** (certificado A1, testar conexão, emitente, ambiente,
     série/próximo número, padrões, responsável técnico, produtos — **＋ Novo produto** (01/12/2026: vem com a tributação do produto atual;
     código único, NCM 8 dígitos, CFOP 4) e desativar/reativar; a emissão só lista os ativos). Passar para produção pede confirmação.
   - **IBS/CBS (reforma tributária)**: incluído como na NF 48 — grupo `IBSCBS` por item (vBC, IBS UF 0,1%, IBS mun 0%, CBS 0,9%) e
     `IBSCBSTot`; alíquotas em `nfe_config.padroes` (p_ibs_uf, p_ibs_mun, p_cbs; `ibscbs:false` desliga). Padrões pelo XML: pagamento 01, indPres 0.
   - **IBS/CBS no DANFE e na emissão (17/12/2026, pergunta do Antônio: "não vi a questão do IBS e CBS")**: o XML sempre levou (NF 52: base 49.476, IBS UF
     0,1% R$ 49,48, CBS 0,9% R$ 445,28), mas o DANFE não mostrava: agora "Cálculo do imposto" tem a 3ª linha (base IBS/CBS, IBS estadual, municipal, total,
     CBS, PIS/COFINS), lida do XML autorizado; a tela de emissão mostra os valores abaixo dos itens. Fatura/duplicata no DANFE só quando o XML tem `<dVenc>`.
     NF 52 saiu com pagamento **"Sem pagamento" (tPag 90, vPag 0, sem duplicata)** — a emissão agora não aceita 90 em venda; formas novas 16 Depósito e
     18 Transferência (Apresenta.me: deposit/ted).
   - `nfe_config.ultimo_teste` guarda o resultado do último "Testar conexão" (para conferir de fora).
   - Certificado A1 enviado pelo Antônio em 01/12/2026: **vence em 22/12/2026** — renovar.
   - **Vencimento e contas a receber no Apresenta.me (09/12/2026, pedido do Antônio: "vencimento já na emissão, vindo da previsão; ao gerar o
     contas a receber, anexar PDF e XML")**: `previsoes_despesca.vencimento` (FormPrevisao: à vista / 7 / 15 / 30 dias da data prevista) → vem na
     emissão a partir da despesca (editável) → XML ganha `cobr` (fat + dup 001 com dVenc) e `indPag` (0 à vista / 1 a prazo) e o DANFE o quadro
     "Fatura / Duplicata". Nota autorizada em produção: botão **💰 Lançar no Apresenta.me** (detalhe da nota e tela de sucesso; coluna
     "Apresenta.me" na lista) → Edge Function `apresentame` ações `contas` (lista fixa 5219 Sicredi / 5220 Bradesco / 5192 Caixa Geral: a chave
     não tem permissão FINANCEIRO_CONFIG_CONTA; confere a gravação com `/transactions/simulate`), `receita` (procura/cria a pessoa pelo CNPJ,
     cria receita não paga: plano 16939, centro 765, vencimento, competência = emissão, forma; grava `notas_fiscais.apresentame_id/_em/_por`,
     conta/forma padrão em `configuracoes.apresentame_receita` e a linha em `financeiro_lancamentos`; anexa o DANFE pelo bucket privado
     `notas` com link temporário — **o XML não vai**: o Apresenta.me recusa XML em qualquer extensão (.xml, .zip, .txt) e por qualquer caminho, inclusive o
     upload do aplicativo (`a.apresenta.me/upload` + PUT files, que é o que o Sistema de Vistos usa e que a função também usa agora); a chave vai nas
     observações. Os lançamentos do Vistos com chave de NF-e também só têm o PDF) e `anexos` (reenviar). Uma nota só é lançada uma vez (409).
     **NF 49 e NF 50 lançadas em 10/12/2026** (pedido do Antônio: 15 dias, Sicredi, forma depósito): #81249297 (R$ 71.043, venc. 17/12) e
     #81249298 (R$ 88.004, venc. 24/12); W F DOS SANTOS cadastrada no Apresenta.me (pessoa 11256654).
   - **Notas recebidas (22/12/2026, pedido do Antônio: "consulta das notas fiscais emitidas em nome da minha empresa")**: escritório › **📥 Notas
     recebidas** (`src/NotasRecebidas.jsx`). Servidor `api/nfe.js` ações `recebidas_consultar` (Distribuição DF-e do Ambiente Nacional,
     `www1.nfe.fazenda.gov.br/NFeDistribuicaoDFe`, distNSU a partir de `nfe_dist.ult_nsu`, lotes de 50, até 20 lotes/40 s; 137 com ult < max segue lendo (trechos antigos já expirados: na 1ª consulta, 22/12, ult 0→50 com max 1.279); só quando ult = max →
     `proxima_em` = +1 h — a tela bloqueia o botão até lá, porque consultar antes dá 656 "consumo indevido" e bloqueia o certificado), `recebidas_manifestar`
     (evento no AN `www.nfe.fazenda.gov.br/NFeRecepcaoEvento4`, cOrgao 91: ciência 210210 em lotes de até 20 — libera o XML completo, que chega na próxima
     consulta —, confirmação 210200, desconhecimento 210220, operação não realizada 210240 com motivo; 573 = já registrada), `recebidas_baixar`
     (consChNFe de uma chave), `recebidas_xml`, `recebidas_danfe` (DANFE montado do XML do fornecedor, `danfeDeXml`). Leitura em `api/_nfe/recebidas.js`
     (docZip gzip/base64; resNFe, procNFe, resEvento/procEventoNFe: cancelamento 110111 marca a nota cancelada; manifestações da empresa feitas em outro
     sistema também são lidas). Notas em que a empresa é a emitente não entram. Sempre ambiente de produção. Banco: `nfe_recebidas` (chave, emitente,
     nº/série tirados da chave, emissão, valor, situação, xml, itens jsonb, manifestação) e `nfe_dist` (controle do NSU e da próxima consulta), só gestor;
     view `vw_nfe_recebidas` com a conferência: lançamento no Apresenta.me (chave nas observações — como o Sistema de Vistos grava — ou fornecedor pelo
     CNPJ + valor ± R$ 0,02 entre −45 e +90 dias) e recebimento no estoque (mesmo nº de NF entre −5 e +60 dias). A SEFAZ só devolve os últimos 90 dias.
     **Achado em 22/12/2026**: para a Barra a SEFAZ **não entrega nem o resumo** antes da ciência — a varredura de todos os NSUs (até 1.279) veio vazia
     e o consChNFe da NF 123 da Agrocam (destinatária Barra) deu 137; depois da ciência (aceita; o serviço de eventos do AN responde em
     `nfeRecepcaoEventoNFResult`, corrigido em sefaz.js) a nota chegou completa na consulta seguinte (NSU 1.280, 2 itens). Caminho: ciência pela chave
     (chaves vindas do Apresenta.me/Sistema de Vistos, dos PDFs dos recebimentos ou digitadas); `recebidas_manifestar` grava a linha mesmo antes da nota chegar.
     Ação `recebidas_diagnostico` mostra a resposta crua da SEFAZ.
     **Depois (22/12/2026)**: consNSU 1.250/1.278/1.279 = 137 → o AN não tinha **nenhum** documento da Barra nos 90 dias (o manual diz que o resumo
     vai ao destinatário sem manifestação; cadastro SEFAZ-SE normal: IE habilitada, cSit 1). Depois da 1ª consulta e da ciência da NF 123, a **NF 124
     da Agrocam (emitida 22/12 10h15) chegou sozinha como resumo** (NSU 1.281) → os resumos voltaram a ser gerados; por isso a tela **consulta sozinha
     ao abrir** (quando `proxima_em` já passou). **Ciência só até 10 dias da autorização** (596 nas 19 notas antigas do Apresenta.me); a confirmação
     da operação tem prazo maior. Logo depois da ciência o consChNFe dá 137 (a SEFAZ leva minutos/horas para gerar o procNFe) — mensagem explica.
     Conferência com o Apresenta.me pela chave usa só os 34 primeiros dígitos (o Vistos às vezes grava a chave com dígitos a mais na frente) ou
     fornecedor (CNPJ do cadastro — vazio hoje — ou 1ª palavra do nome) + valor.
     **Decidido pelo Antônio (22/12/2026)**: (1) **ciência automática** em `recebidas_consultar` nas notas só com resumo, sem manifestação, emitidas
     nos últimos 9 dias (até 20 por consulta); (2) **confirmação da operação** (210200, aceita em lote) registrada nas 19 notas antigas conhecidas pelo
     Apresenta.me/recebimentos (Guaraves ×4, Agrocam NF 122, Innutri ×3, Petrox ×2, Casa do Agricultor ×2, Novo Material ×2, Pisolar ×2, I.B. ×2, Indiana) — 19 aceitas.
     **Espera de 1 hora** (Antônio achou muito, 22/12/2026): é regra do manual ("aguardar um tempo mínimo de uma hora … caso receba a indicação que não
     existem mais documentos", ultNSU = maxNSU) — não dá para encurtar a consulta por NSU. Para reduzir a espera: a tela, aberta, consulta sozinha na
     hora liberada (timer até `proxima_em`), e o botão **"⬇️ Buscar agora as notas já manifestadas"** (`recebidas_buscar_pendentes`: consChNFe de até 10
     notas manifestadas sem XML; para no 656) funciona a qualquer momento.
     **Itens do XML ao ligar a nota (24/12/2026, pedido do Antônio: "o frete da nota não é individual", NF 970015 Guaraves, frete R$ 499,34)**: em Classificar ›
     Ligar a recebimento, se a NF-e está em Notas recebidas com XML (chave nas observações do Vistos ou nº da NF), o R$ de cada item = vProd + vFrete do item
     (o fornecedor já reparte; se só houver no total, reparte pelo valor) + seguro + outras − desconto + IPI + ST; o item vai para o recebimento de nome mais
     parecido (palavras em comum; quadro "Itens da NF-e" mostra para onde foi); sem XML continua dividido pela quantidade (avisa). Testado com a NF 958689:
     soma = vNF. **Ciência automática também das chaves do Vistos** nas observações do Apresenta.me (competência nos últimos 10 dias, chave com DV válido,
     modelo 55, de outro CNPJ) — a NF 970015 não chegou nem como resumo. Notas recebidas ganhou o campo **"Digite ou cole a chave" → Dar ciência e baixar**.
   - Não suportado ainda: venda a consumidor final de outro estado (DIFAL), NFC-e. XML validado contra os XSD oficiais do pacote PL_010 v1.30 nos testes locais.

- **Relatórios em PDF em cada tela** (03/12/2026, decidido com o Antônio: "que os relatórios já estejam em cada lugar, com um ícone em formato
  de PDF"). 1º: **Fechamento do ciclo** — ação `fechamento` do servidor `api/nfe.js` → `api/_nfe/fechamento.js` (pdfkit, 2 páginas): ciclo (datas,
  dias, área, PL, densidade, laboratório, preço da PL), produção (biomassa, peso, camarões, sobrevivência, FCA, ração, kg/ha, g/sem), despescas
  (cliente, NF, valor; sem nota = previsão*), curva de crescimento, ração/insumos por produto (custo médio móvel, `custo_estoque_movel`) e por mês,
  custos × venda × impostos est. → resultado (R$, R$/kg, % da venda, por ha, por dia), ICMS da NF e observações (provisório, despesa comum
  desde a 1ª nota do Apresenta.me). Ciclo aberto sai **"parcial até hoje"** (biomassa esperada; venda pela previsão ou preço de tabela).
  Ícone `BotaoFechamento` (Financeiro.jsx): Viveiros e ciclos (coluna Fechamento), Financeiro › Ciclos encerrados, Despescas realizadas
  (despesca total) e Painel › ciclo a ciclo (só ciclos do Sistema).
  2º: **PDF do Painel** (botão "📄 PDF do painel" ao lado de Atualizar; A4 deitado, 2–3 páginas): indicadores, tabela dos viveiros com total,
  alertas, um quadro por viveiro (curva de crescimento + ração 30 dias com o previsto), previsões de despesca e estoque. Os números vão
  **prontos do app** (`dadosPdf` em Painel.jsx, as mesmas contas da tela) para a ação `painel` → `api/_nfe/painel.js`, que só monta o PDF.
  Peças comuns dos relatórios novos em `api/_nfe/pdfbase.js` (`criarPdf`: cabeçalho, titulo, grade, tabela, curva, barras, rodapé);
  botão genérico `BotaoPdf({ acao, dados })` em Financeiro.jsx. Próximos: ícones nas demais telas (Ração, Biometria, Água, Estoque, Financeiro…).

## App de campo — como funciona
- Tudo é salvo primeiro no aparelho (IndexedDB via idb-keyval) e enviado ao Supabase quando há sinal
  (a cada 1 min ou botão "Enviar agora"). Ids gerados no celular (uuid) → upsert idempotente.
- Envio em ordem cronológica (colocação antes da retirada, por causa da FK). **Um lançamento recusado não trava a fila** (14/12/2026: retirada
  órfã — colocação de 1.700 kg do V01 de 11/12 apagada pelo admin — segurou os tratos do Rodrigo): o erro fica no item (`item.erro`, em vermelho
  em Lançamentos) e o envio segue; retirada cuja colocação falhou também fica; FK da retirada vira mensagem "exclua esta retirada".
- Lançamento não enviado pode ser excluído no celular; depois de enviado, correção é no escritório.
- Login por **usuário ou e-mail** + senha (Supabase Auth); precisa de sinal só no 1º acesso. Funcionário sem e-mail:
  usuário `joao.silva` vira `joao.silva@equipe.barramaricultura.com.br` por trás (só para o login; nenhum e-mail é enviado;
  regra em `data.js` `emailDoLogin` e na Edge Function). Quem lança (`lancado_por`) = **nome do perfil do usuário logado**
  — não há mais "Quem está lançando?/Trocar usuário" (só no modo demonstração). Lançamentos: "Trocar senha" e "Sair"
  (sair apaga o cadastro guardado; lançamentos não enviados ficam no aparelho). Após login abre sempre a tela inicial.
- **Equipe** (gestor, precisa de sinal): botão na tela inicial. Lista usuários (nome, usuário, perfil, último acesso);
  novo usuário (nome → sugere `nome.sobrenome`, senha provisória de 6 dígitos, perfil campo/gestor) e mostra uma vez
  "entregue ao funcionário: usuário X · senha Y"; gerar nova senha; mudar perfil; desativar/reativar (bloqueia o login,
  mantém os lançamentos). Gestor não pode desativar nem rebaixar a si mesmo.
  Tudo pela **Edge Function `usuarios`** (`supabase/functions/usuarios/index.ts`; usa service_role no servidor; confere
  que quem chama é gestor). Publicar: `POST https://api.supabase.com/v1/projects/clozwpjdpinuroctpoca/functions/deploy?slug=usuarios`
  (multipart: `metadata` {"entrypoint_path":"index.ts","name":"usuarios","verify_jwt":true} + `file`).
- **Preço de tabela** (decidido em 24/11/2026; estimativa para análise de estoque e venda): preço = base + (peso − peso
  de referência) × passo — padrão R$ 20,00 a 10 g, ± R$ 1,00 por grama (12 g = R$ 22; 9 g = R$ 19; proporcional em
  gramas quebradas). Fica em `configuracoes.preco_venda` ({base, peso_ref, passo}); **gestor e admin alteram no painel**
  (quadro "Preço de tabela", com exemplos 8–16 g). Usado no valor de venda do painel (quando o viveiro não tem previsão com
  preço) e para **preencher o preço da previsão de despesca** pelo peso previsto (o gestor pode digitar outro).
- **Impostos sobre a venda** (decidido em 25/11/2026; estimativa): % do valor de venda estimado, em
  `configuracoes.imposto_venda` ({pct}; o Antônio informou 13% em 25/11/2026). Gestor/admin alteram no painel (quadro "Impostos
  sobre a venda", ao lado do Preço de tabela; `salvarConfig` em data.js faz UPDATE — a linha já existe). Painel: coluna
  **Impostos est.** e **Resultado est. = venda − impostos − custo**; indicador **"Resultado estimado"** no topo com a conta.
  Atenção: COFINS/ICMS pagos no Apresenta.me entram no custo comum (rateio) — se forem impostos da venda, classificar como
  "Não é custo da produção" para não contar duas vezes.
- **Plano de ração padrão** (decidido em 25/11/2026: "nos primeiros 30 dias o plano não muda; depois analisa a sobra"):
  `configuracoes.plano_padrao` = {dias: 30, tratos: 4, produto_id, faixas: [{dia, kg por 100 mil PL}]}; valores iniciais = mediana do
  arraçoamento abr–nov/2026: dias 1–7 → 1; 8–13 → 2; 14–19 → 3; 20–25 → 4; 26–27 → 5,33; 28–29 → 5,75; 30 → 7 kg/100 mil PL.
  Em cultivo, do dia 1 ao dia `dias` desde o povoamento, o plano vigente é o padrão (kg × PL ÷ 100 mil, dividido igualmente), calculado no
  app (`viveiros` em App.jsx; `plano.padrao = true`), a não ser que exista plano lançado com início ≥ povoamento (aí vale ele). Depois do
  período, vale o plano do gestor. Gestor/admin editam em Configurações (faixas, dias, tratos, ração; gráfico para 300 mil PL).
- **Ração de hoje/ontem e tratos feitos** somam os tratos deste aparelho + os do servidor (`cad.tratos`, últimos 2 dias,
  de outros aparelhos ou importados), sem repetir id.
- **Atualização automática** (24/11/2026): `src/main.jsx` registra o service worker (`virtual:pwa-register`, autoUpdate,
  skipWaiting/clientsClaim) e o app **recarrega sozinho** quando há versão nova; confere a cada 30 min e ao voltar para o app.
  Antes só atualizava na 2ª abertura — o que fez o Antônio, já como admin, ver o app antigo como se fosse "campo".
  Versão do app (data/hora do build) aparece no rodapé da tela de lançamentos.
  **Rede de segurança (25/11/2026)**: o celular do Antônio seguia na versão antiga mesmo fechando e abrindo. Agora o build grava
  `version.json` (plugin em vite.config.js) e `main.jsx` compara com `__VERSAO__` ao abrir e ao voltar para o app; se diferente,
  desregistra o service worker, apaga os caches e recarrega (uma vez por versão, via sessionStorage). `vercel.json` manda
  no-cache em `/`, `index.html`, `sw.js` e no-store em `version.json`. A versão aparece também no topo do escritório.
- Sem `.env` → **modo demonstração** (8 viveiros de exemplo com a situação real de 24/11/2026).
- Perfis (tabela `perfis`; decidido em 24/11/2026): **admin** (tudo do gestor + **Equipe** + **Registros** = corrigir/apagar
  lançamentos) · **gestor** (plano de ração, ciclos, despesca, previsões, estoque, painel) · **campo** (trato, bandejas,
  biometria, água, ocorrência, insumos). Funções `eh_gestor()` (gestor ou admin) e `eh_admin()`. RLS: lançamentos do campo
  todos leem/inserem, **só admin altera/apaga**; tabelas do gestor só admin apaga; viveiros/configurações só admin altera.
  O envio offline dos lançamentos do campo usa upsert com `ignoreDuplicates` (reenvio do mesmo id não precisa de UPDATE).
  Antônio = admin (login "Antonio"). Equipe cadastrada por ele: José Rodrigues (gestor), antonio.campo (campo).
- **Histórico** (botão 📝; **gestor consulta, admin também corrige/apaga**; precisa de sinal; `src/Registros.jsx`,
  prop `podeEditar`): ração tem visão **por dia** (vw_racao_diaria: lanço, bandejas, sobra, total) e **por trato**; biometria
  mostra o **ganho g/semana** sobre a anterior. Escolhe viveiro → ciclo (atual ou anteriores) → tipo
  (Ração, Bandejas, Biometria, Água, Ocorrência, Insumos, Planos, Povoamento, Despesca); lista e, ao tocar, corrige ou
  apaga (2 toques). Bandejas: colocação + retirada juntas (resultado recalculado). Plano: novo kg/dia reparte os tratos na
  mesma proporção. Apagar despesca total/perda **reabre o ciclo** (trigger `reabre_ciclo`); apagar o único povoamento
  volta o ciclo para preparação (trigger `povoa_ciclo` recalcula data do povoamento e situação em insert/update/delete).
- **Ciclos**: ao escolher um viveiro com ciclo, mostra os **dados gravados** para corrigir (início, observação e cada
  povoamento: data, hora, PL, laboratório, estágio, obs.; precisa de sinal); complemento é um botão separado.

- **Pesar ração** (coletor, 25/11/2026; botão laranja no topo da tela inicial): plano do dia de **todos os viveiros** em cultivo,
  por trato (chips 1º…4º; sugere o 1º trato ainda sem pesagem), com o total a separar por ração. Cada viveiro mostra **Lanço**
  e **Bandejas (checagem)** em kg, editáveis (vêm do plano). Checagem = `configuracoes.checagem` {pct: % do kg/dia (padrão 2),
  trato (padrão 1º)} — o lanço desse trato = trato do plano − bandejas (`v.pesagem` em App.jsx); gestor/admin alteram em
  Configurações ("Ração da checagem"). **Decidido pelo Antônio: a tela só pesa** — o OK grava uma **pesagem** (tabela `pesagens`,
  tipo `pesagem` na fila offline; quem pesou, dia, hora; avisa se o total diferir >10% do plano; "Pesar de novo" grava outra).
  O lançamento é feito na tela **Ração**: ao escolher viveiro e trato, o kg vem da **pesagem mais recente de hoje** daquele trato
  (de qualquer celular: `cad.pesagens` + aparelho → `v.pesado[trato]`), senão do plano; o rótulo diz "pesado X kg às hh:mm por Fulano".
  Bandejas: a colocação vem com o kg pesado das bandejas.
- **Registro de quem fez e quando (log; 25/11/2026)**: todo lançamento tem `lancado_por` (nome do login), data/hora informadas e
  `criado_em` (chegada ao servidor); 14 tabelas ganharam `criado_por uuid default auth.uid()` (usuário do login, gravado pelo banco).
  Correções e exclusões vão para a tabela **`auditoria`** (trigger `registra_auditoria`, security definer, em 15 tabelas: quem, quando,
  tabela, ação alterou|apagou, antes/depois em jsonb; só gestor lê; ninguém grava direto). Escritório: listas de Acompanhamento com
  "Registrado em", pesagens por viveiro e coluna "Pesado" nos tratos; página Lançamentos com o **Log de alterações e exclusões**.

- **Custo da PL no povoamento** (25/11/2026, pedido do Antônio): no povoamento (novo, complemento ou correção em Viveiros e ciclos) o
  gestor informa **preço por milheiro** e escolhe a **nota do Apresenta.me** (plano Larva do Camarão 16636; ao escolher, sugere preço =
  valor ÷ milheiros; avisa se a nota ≠ custo calculado). Colunas `povoamentos.preco_milheiro` e `apresentame_id`. Com preço, o custo da PL
  do ciclo = PL × preço ÷ 1000 (`vw_custo_ciclo`; o povoamento sai de `vw_consumo_ciclo` para não usar o preço médio do lote); sem preço,
  preço médio do lote ou `configuracoes.preco_pl_milheiro`. Trigger `povoamento_nota` marca a nota como `ja_no_estoque` (sai do rateio).
  Notas de larva NF 892 (V02) e NF 893 (V07), R$ 4.200 cada: **ligadas em 01/12/2026** (a pedido do Antônio) aos povoamentos, a R$ 14/milheiro.
  Viveiros e ciclos tem a coluna **"Custo da PL"** (preço/milheiro e NF, ou "⚠️ sem nota · ligar" que abre o quadro de custo do povoamento).
- **Sobrevivência e biomassa estimada** (25/11/2026: "alterar a biomassa atual alterando a sobrevivência; daí pra frente continuar com a %"):
  quadro no escritório (páginas **Biometria** e **Viveiros e ciclos**; `AjusteSobrevivencia` em Escritorio.jsx). Digita a biomassa →
  sobrevivência = (biomassa ÷ último peso + já despescado) ÷ PL; ou digita a sobrevivência. Salvar grava em `estimativas_sobrevivencia`
  (tipo `sobrevivencia` na fila; origem "biomassa informada: X kg com Y g"); vale a mais recente entre plano e estimativa. Limite 130%
  (constraint alterada; o laboratório às vezes manda mais larvas).

### Lançamentos (todos com data **e hora**)
- **Trato a lanço**: viveiro, nº do trato, ração usada (produto), kg. Vem preenchido com o previsto do plano;
  avisa se diferir >10% do previsto ou se a ração for diferente da prevista.
- **Bandejas (checagem)** — dois momentos, podem ser pessoas/celulares diferentes, ~1 h de intervalo, normalmente 1×/dia:
  1. *Colocação*: kg de ração colocados nas bandejas + ração + hora.
  2. *Retirada*: sobra **pesada** = soma de todas as bandejas + hora. Classificação automática:
     zerou (0) / pouca sobra (≤20% do colocado) / muita sobra (>20%). Avisa se retirada <40 min ou >3 h.
  - Retirada em outro celular: a colocação chega pelo servidor (cadastro recarrega a cada sync).
    Se não chegou, há opção "colocação + retirada juntas".
  - **A ração das bandejas SOMA no total colocado no viveiro.** Colocado = lanço + bandejas.
    Consumido = colocado − sobra. (Base do FCA.)
- **Biometria**: dois modos.
  - *Peso total* (nº de camarões + peso total) → **é a biometria do viveiro** (peso médio, crescimento, avisos).
  - *Por tamanho* (quantidade em cada grama: 5 g, 6 g…) → **só distribuição/uniformidade (CV)**; NÃO conta como peso do viveiro.
    CV no cartão: verde ≤20%, neutro 20–30%, laranja >30%.
- **Água**: OD, pH, temperatura, salinidade, transparência (configurável). Alertas: OD<3, pH fora 7–9,5, T>33 °C.
- **Ocorrência**: mortalidade (quantidade), doença, manutenção, outro.
- **Insumos**: fertilizantes, calcário/cal, probióticos, outros — produto, quantidade (unidade do cadastro).
- **Estoque** (decidido em 24/11/2026: fica **neste sistema**; a API do Apresenta.me não tem estoque/produtos):
  - Saldo = entradas + ajustes − saídas (view `vw_estoque_saldo`). Saídas automáticas: trato (`racao.kg`),
    colocação de bandeja (`kg_bandejas`, a sobra é descartada) e aplicação de insumo.
  - Gestor lança **Entrada** (em kg ou sacos × kg/saco, NF/fornecedor), **Contagem** (grava ajuste = contado − sistema)
    e cadastra **Produto** (nome, tipo, unidade, estoque mínimo). Campo só vê o saldo.
  - Nas telas de ração/insumo aparecem só produtos com saldo (o escolhido e o previsto sempre aparecem;
    botão "Mostrar N sem estoque"). Lançar acima do saldo **avisa** (não bloqueia) — a nota pode não ter sido lançada ainda.
  - No celular: saldo do servidor (até `cad.carregado_em`) + lançamentos do aparelho não enviados ou enviados depois.
  - **Movimentação do estoque** (24/12/2026, pedido do Antônio: "não encontrei um local que demonstre a movimentação"): escritório › Estoque, quadro
    abaixo do saldo (`MovimentacaoEstoque` em Escritorio.jsx; view `vw_estoque_movimentos`: entradas, recebimentos, ajustes e saídas com sinal). Filtro por
    produto e período (7/30/90 dias/6 meses/tudo), "só entradas"; consumo agrupado por dia com a parte de cada viveiro; com um produto, saldo depois de
    cada movimento; recebimento sem nota do Apresenta.me em destaque ("aguardando nota"), foto/PDF.
  - Tela de saldo mostra "~N dias" de cada ração pela soma dos planos de ração vigentes que a usam.
- **Ciclo** (decidido em 24/11/2026): **Vazio → Iniciar ciclo (Preparação) → Povoamento (Em cultivo) → Despesca total (Encerrado)**.
  - O gestor **inicia** o ciclo (data de início, obs.); o viveiro fica **em preparação** (secagem, calagem, fertilização).
    Id gerado no celular, código `V01-<data de início>`. Só um ciclo aberto por viveiro (índice único).
  - **Todos os custos rateados entram no ciclo desde o início** (ha × dia de `data_inicio` a `data_fim`), incluindo a preparação.
  - Na preparação o campo pode lançar **insumos, água e ocorrência**; ração, bandejas, biometria, plano e despesca só em cultivo.
  - Dias de cultivo (cartão, alerta >90) contam do povoamento; o cartão em preparação mostra os dias de preparação.
- **Recebimento de mercadoria** (01/12/2026, pedido do Antônio — "a ração chega na fazenda, depois a nota vem para o escritório"; decidido:
  **fazenda e escritório** lançam): coletor tem o botão **📥 Recebimento de mercadoria** (produto, kg ou sacos, fornecedor, nº da NF, **foto da
  nota**, data, obs.); o escritório usa Estoque › Recebimento (mesmo formulário `FormEntrada`). Grava `estoque_movimentos` tipo entrada com
  `nf_numero`, `fornecedor`, `foto_path`, `origem='recebimento'` — a quantidade entra no saldo na hora. Campo pode inserir (policy
  `estoque_campo_recebe`: só entrada sem nota/valor). Foto **ou PDF** (10/12/2026, pedido do Antônio; PDF até 8 MB, vai como está, `lerPdf`, caminho `<id>.pdf`): foto comprimida no aparelho (1600 px, JPEG 70%, `comprimirFoto`), guardada na fila offline e
  enviada no sync para o Storage (bucket privado **recebimentos**, `<id>.jpg`; todos enviam, só gestor vê — `urlFotoRecebimento`, link de 1 h).
  Estoque (escritório) mostra **"Recebimentos aguardando nota do Apresenta.me"**. Financeiro › Notas › Classificar › Entrada no estoque ›
  **"Ligar a recebimento já lançado"**: lista os recebimentos sem nota (sugere/pré-marca o de mesmo nº de NF), grava `apresentame_id` e `valor`
  (valor da nota dividido pela quantidade) — sem lançar a quantidade de novo.
  **Vários itens por nota (01/12/2026, pergunta do Antônio)**: um recebimento = uma NF; fornecedor, nº da NF, data e foto uma vez só, e os itens
  com **"＋ Outro produto desta nota"**. Cada item é uma linha de `estoque_movimentos` com o mesmo `recebimento_id` (uuid) e `foto_path`
  `<recebimento_id>.jpg` (a foto sobe com o 1º item). Ao ligar a nota, marcar um item marca todos do recebimento; o R$ de cada item vem
  proporcional à quantidade e pode ser digitado (mostra a soma × valor da nota). Desfazer: recebimento só é desligado; entrada criada pela nota
  (`origem='nota'`) é apagada. Testado em 01/12/2026 com usuário de campo temporário (registro, foto e saldo) e limpo depois.
- **Pós-larva no estoque** (categoria `pos_larva`, unidade PL; entrada/contagem digitadas em milheiros): entrada = PL compradas;
  povoamento escolhe o lote e **sai do estoque**; contagem acerta as diferenças (bônus do laboratório, perdas).
- **Encerrar sem despesca**: na Despesca, tipo **Perda total** (motivo obrigatório, biomassa 0) encerra o ciclo.
- **Povoamento (gestor)**, tela "Ciclos": PL povoadas, lote de PL do estoque, fornecedor, estágio (PL12), data/hora, obs.
  Ciclo em preparação → passa para em cultivo (trigger no banco); já em cultivo → **complemento** (soma PL).
  Não pode ser antes do início do ciclo. Mostra densidade (PL/m²), avisa >80 ou <3. Custo da PL vem da nota no Apresenta.me (plano Larva do Camarão) ligada à entrada de estoque.
- **Despesca (gestor)**: parcial ou total; biomassa (kg) + peso médio (g) → população, sobrevivência real
  (população despescada / PL) e FCA (consumida / biomassa). Sobrevivência **>100% só avisa** (o laboratório às vezes
  manda mais larvas do que vende — confirmado pelo Antônio); **>130% bloqueia**. Total **encerra** o ciclo (trigger).
- **Previsão de despesca** (pedido de venda; gestor; tela Despesca › Previsões): viveiro, cliente (da lista ou novo),
  data prevista, quantidade (kg), peso médio previsto (g), preço/kg → valor previsto e nº de camarões.
  Sugere kg = biomassa estimada − já previsto; avisa se passar da biomassa estimada, se a data der ≥110 dias de cultivo,
  peso menor que a última biometria, sem cliente ou sem preço. Lista com total previsto (kg e R$), atrasadas em vermelho,
  "Lançar despesca" (preenche kg e peso e liga `previsao_id`) e "Cancelar". Cartão do viveiro mostra "Despesca prev.".
  **Preço da despesca (17/12/2026, pedido do Antônio: "o preço mudou para 28,50 porque a biometria na hora deu 19,50")**: `despescas.preco_kg` =
  preço combinado na hora (FormDespesca: "Preço de venda", vem da previsão, atalho do preço de tabela pelo peso, mostra o valor; Registros corrige).
  Vale sobre o da previsão em `vw_vendas`, `vw_ciclo_financeiro_historico`, Despescas realizadas, Ciclos encerrados, Fechamento e na emissão da NF-e
  (preço unitário). V01 16/12 (1.736 kg, 19,5 g) gravado a R$ 28,50 = R$ 49.476 (NF 51 a R$ 26 foi cancelada; a nova nota vem com 28,50).
  Banco: despesca com `previsao_id` marca a previsão como **realizada**; despesca total/perda cancela as outras abertas.
  **Clientes e previsões têm preço: só o gestor lê (RLS)**.
  **Pedido de venda em PDF** (01/12/2026, pedido do Antônio): botão "📄 Pedido nº N (PDF)" em cada previsão (ação `pedido` do servidor
  `api/nfe.js` → `api/_nfe/pedido.js`): emitente, nº do pedido (`previsoes_despesca.numero`, identity), data, previsão de entrega, viveiro, cliente
  com dados fiscais, produto, kg estimado, peso médio, camarões/kg, preço/kg, valor, observações, aviso de que fatura pelo peso real, assinaturas.
- **Sobrevivência estimada**: vale a **mais recente** entre o **Plano de ração** (`planos_racao.sobrevivencia_est`) e a
  tabela `estimativas_sobrevivencia` (estimativa avulsa; usada na carga do Meu Pescado). **Biomassa esperada =
  PL povoadas × sobrevivência estimada × peso da última biometria (peso total)** − já despescado (definição do Antônio).
  O plano de ração vem preenchido com a sobrevivência atual. Mostra "ração do dia = X% da biomassa".
- **Plano de ração (gestor)**: por viveiro — kg/dia (total do viveiro, **incluindo** a ração das bandejas — confirmado),
  ração, nº de tratos, divisão por trato (igual ou manual), "vale a partir de", recado ao arraçoador.
  Atalhos −10/−5/+5/+10%. Vale até o próximo plano. O arraçoador vê previsto / colocado / falta.

### Tela inicial
Cartão por viveiro: **dias de cultivo** (desde o povoamento) e **dias do ciclo** (desde o início da preparação), peso (biometria peso total), povoado (PL), previsto (kg e % sobrev.), uniformidade (CV), ração hoje "colocado / previsto",
status das bandejas (a colocar / retirar ~hh:mm / resultado), tratos do dia, alerta ">90 dias".

## Banco (supabase/schema.sql)
viveiros, ciclos (data_inicio, data_povoamento, data_fim, status preparacao|em_cultivo|encerrado|cancelado),
clientes (+ observacao), fornecedores, financeiro_lancamentos (cópia do Apresenta.me; só gestor lê), financeiro_destino, integracao_execucoes (log),
views de custo vw_preco_medio, vw_consumo_ciclo, vw_notas_rateio, vw_custo_rateio, vw_custo_ciclo; produtos.custo_inicial,
previsoes_despesca (aberta|realizada|cancelada; valor_prev calculado), povoamentos (+ produto_id do lote de PL; trigger → em cultivo), despescas (parcial|total|perda_total, previsao_id; trigger → encerrado e atualiza previsões), produtos (+ estoque_minimo), estoque_movimentos (entrada|ajuste), view vw_estoque_saldo,
perfis (admin|gestor|campo; funções eh_gestor, eh_admin), configuracoes, racao (+ fora_estoque), bandeja_colocacoes, bandeja_retiradas,
biometrias (tipo simples|classes, classes jsonb), agua, ocorrencias, planos_racao, aplicacoes_insumos,
estimativas_sobrevivencia (sobrevivência estimada avulsa, por ciclo e data),
vendas_historico (por despesca: cliente, NF, faturamento, custo, resultado — Meu Pescado; só gestor) + view vw_ciclo_financeiro_historico,
consumo_anterior (consumo antes do sistema, por ciclo e produto; entra em racao_consumida_kg, fora do estoque),
view vw_racao_diaria (ração por ciclo e dia: lanço, bandejas, sobra, colocado, consumido — painel),
view vw_ciclo_resumo (dias_ciclo, dias_preparacao, dias_cultivo, hectare_dia (base do rateio), PL, densidade, ração colocada/consumida, último peso, sobrevivência estimada, população/biomassa
prevista, despescado, sobrevivência real e FCA). Ciclos/povoamentos/despescas: só gestor grava. Schema testado em PostgreSQL 16.
Sem seed de produtos: o gestor cadastra no app (Estoque › Produto). Produtos e estoque: todos leem, só gestor grava (RLS).

## Achados da análise do Meu Pescado (úteis para o painel e para a migração)
- Lançamentos errados distorciam custo dos lotes: **retroescavadeira R$ 279.990 + frete R$ 16.500** lançados como
  despesa variável direta "Diversos" rateada nos 8 viveiros (~R$ 37 mil/viveiro); **gado** (2× R$ 18.000) e ITR de
  outra fazenda também rateados. Despesca V07 de 02/03/2026 com custo ~R$ 522 mil (erro de lançamento) explica
  o resultado anual de −R$ 365.935; sem ela, 18 despescas somam +R$ 77.733.
- Sobrevivência padrão de 80% (não medida) em quase todos os lotes; uma despesca com sobrevivência 103% (impossível).
- Padrão: despescas < 100 dias positivas; ≥ 110 dias quase todas negativas (FCA 2,2–3,7, sobrevivência 13–40%).
- Receitas classificadas como "Financeiro"; R$ 66.264,50 a receber vencidos (Natanailson Barros, NF 35 e 36).
- Cadastro da cidade da fazenda com acento errado ("D´Ajuda") quebrava o clima no painel do Meu Pescado.
→ No sistema novo: investimento nunca entra no custo do lote; sobrevivência >100% pede confirmação (pode ser real).
- Histórico importado (62 ciclos) por faixa de dias: até 89 dias FCA 1,29 / sobrev. 62% / 11 de 22 positivos;
  90–109 dias FCA 1,83 / 57% / 10 de 27; ≥110 dias FCA 2,34 / 44% / 4 de 13 (resultado −R$ 615 mil).

## Pendências / perguntas em aberto
- **Carga inicial feita em 24/11/2026** (confirmada pelo Antônio), a partir do "Relatório de lotes completo" e do
  "Relatório de estoques" do Meu Pescado: 8 ciclos em cultivo (início = data do povoamento, preparação desconhecida;
  `lancado_por`/observação "Carga inicial (Meu Pescado)"), povoamento (V08 400 mil PL, demais 300 mil; V03/V04 vinham
  num lote só de 600 mil e foram divididos), última biometria de 24/11 (V02 e V07 sem), e 15 produtos com saldo inicial
  (ajuste "Saldo inicial", preço médio do Meu Pescado na observação). Sobrevivência de 80% do Meu Pescado **não** foi
  copiada — o Antônio informa a estimativa no plano de ração.
  Em seguida (também confirmado), com os **relatórios de custos por viveiro** (PDF, V01–V08): início do ciclo =
  povoamento − dias em preparação (V01 16/08, V02 23/10, V03/V04 14/09, V05 14/07, V06 13/07, V07 27/10, V08 14/07;
  código do ciclo atualizado), fornecedor com nome completo, e **ração e fertilização já usadas** gravadas em
  `consumo_anterior` (não mexe no estoque; a ração entra na ração consumida e no FCA). Custos do Meu Pescado não importados.
  A pedido do Antônio, a **sobrevivência estimada do Meu Pescado** foi gravada em `estimativas_sobrevivencia` (24/11/2026):
  80% (V01, V03, V04, V06, V08), 61,83% (V05), 100% (V02, V07). Biomassa e FCA parcial conferem com o Meu Pescado.
  **Histórico (planilha "Lotes vendidos", confirmado):** 62 ciclos encerrados (jan/2024–out/2026), 67 despescas (5 ciclos com
  parcial + total), PL = população ÷ sobrevivência (arredondado a 10 mil), início = povoamento − dias de preparação (só os
  lotes de 2024 informam; os demais início = povoamento), laboratórios padronizados (nome original na observação), ração
  total por ciclo em `consumo_anterior` (produto inativo "Ração (histórico Meu Pescado)"), e **vendas_historico** com
  cliente, NF, faturamento, **custo e resultado do Meu Pescado** (o Antônio quer esses números: o Apresenta.me não era
  usado antes). Totais: 150.390 kg, R$ 3.161.255,50 faturados, R$ 4.171.362,80 de custo. 8 clientes criados.
  V07 despescado em 27/10/2026 tem 103% de sobrevivência — **é real** (laboratório manda mais larvas do que vende).
  **Biometrias (planilha "Biometria por período 01/01/26 a 24/11/26", confirmado):** só as que caem dentro de um ciclo do
  viveiro (povoamento ≤ data ≤ despesca/hoje) — 255 gravadas (`lancado_por` "Histórico (Meu Pescado)", n=100), em 27 ciclos;
  fora: V07 12/08/2026 (1 dia antes do povoamento) e uma linha sem peso. Em 19/11: V05 ficou 12,40 g (havia uma linha de
  5,30 g do V04 lançada no V05) e V04 ficou 5,30 g (descartado 5,03 g). As biometrias de 24/11 da carga inicial (cópias de
  19/11) foram substituídas. V02 e V07 têm só o peso do povoamento (0,02 g).
  **Arraçoamento (planilha "Nutrições por período 01/04/26 a 24/11/26", confirmado):** 1.292 tratos diários (todos dentro
  de ciclos), gravados em `racao` com `fora_estoque = true` (o saldo inicial do Meu Pescado já os descontou; a view de
  estoque ignora esses tratos), `lancado_por` "Rodrigo (Meu Pescado)", trato numerado por dia. Para não contar em dobro:
  nos 14 ciclos povoados a partir de 01/04 o total de ração em `consumo_anterior` foi apagado (o diário bate exatamente);
  nos 5 povoados antes de 01/04 o `consumo_anterior` virou só a parte anterior a 01/04 (total − diário). Ração consumida
  de todos os ciclos e estoque conferidos iguais antes/depois.
- Respondido em 24/11/2026: kg/dia do plano inclui bandejas (sim); muita sobra = >20% do colocado; CV 20%/30% ok;
  4 tratos e 5 parâmetros de água ficam como estão (o plano de ração ajusta as quantidades).
- Rações e insumos vêm do estoque deste sistema (ver "Estoque"). Falta cadastrar a lista real de produtos e o saldo inicial.

## Próximos passos sugeridos
1. Painel do escritório (v1 pronto; falta custos e plano lado a lado): FCA real (consumido/biomassa), sobrevivência estimada e real na despesca, curva de crescimento,
   distribuição por tamanho e CV ao longo do ciclo, custo/kg com dados do Apresenta.me, alerta de despesca (~90 dias),
   plano de ração com todos os viveiros lado a lado.
2. Integração Apresenta.me (ver decisões em "Arquitetura").
3. Foto na ocorrência; importação do histórico do Meu Pescado (exporta Excel).
4. Rodar em paralelo com o Meu Pescado por um ciclo antes de desligá-lo.

## Rodar / publicar
```
npm install
npm run dev          # desenvolvimento (sem .env = modo demonstração)
npm run build        # gera dist/
```
Produção: criar projeto Supabase → rodar supabase/schema.sql → cadastrar viveiros, usuários e perfis → no app (gestor): iniciar o ciclo e lançar o povoamento dos viveiros em cultivo,
produtos e contagem inicial do estoque →
Vercel com VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY → no celular, "Adicionar à tela inicial".

**Produção (no ar desde 24/11/2026):**
- App: **https://camarao-beryl.vercel.app** (Vercel, projeto `camarao`, time ajsmendoncas-projects; ligado ao GitHub — cada push no `main` publica).
- Supabase: projeto **camarao** (ref `clozwpjdpinuroctpoca`, região sa-east-1 / São Paulo, org Pro do Antônio).
  Schema aplicado e viveiros V01–V08 cadastrados (V08 3,8 ha). Variáveis `VITE_SUPABASE_URL`/`VITE_SUPABASE_ANON_KEY` no Vercel.
- Sessões na nuvem: ambiente `camarao` com tokens do Supabase (api.supabase.com) e do Vercel (api.vercel.com) injetados pelo proxy.
  SQL no banco: `POST https://api.supabase.com/v1/projects/clozwpjdpinuroctpoca/database/query` com `{"query": ...}`.
- Usuários: Antonio José — admin; login **"Antonio"** (desde 01/12/2026, a pedido dele; e-mail interno antonio@equipe.barramaricultura.com.br — antes era antonio@barramaricultura.com.br). Os demais o próprio Antônio
  cadastra no app (tela Equipe). Testes: criar usuários temporários e apagá-los depois (o banco real só tem dados reais).

Demonstração publicada (privada do Antônio): https://claude.ai/artifact/UZGwZKU7UmSbVdvs4emqN3 (modo demonstração; atualizada em 24/11/2026 com estoque, ciclos, povoamento, despesca e previsões — publicar o `dist/` com os arquivos)
Repositório: https://github.com/ajsmendonca/camarao

## Convenções
- Interface e textos em pt-BR; números com vírgula decimal; datas dd/mm/aaaa; horas 24 h.
- Botões grandes (uso no sol, com luvas); nada financeiro no app de campo.
- Avisos pedem confirmação (tocar duas vezes), não bloqueiam — exceto valores impossíveis.
