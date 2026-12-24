-- ============================================================
-- Controle de produção de camarão — schema Supabase (Postgres)
-- Financeiro fica no Apresenta.me; aqui só produção.
-- Os ids dos lançamentos são gerados no celular (uuid) para a
-- sincronização offline ser idempotente (upsert sem duplicar).
-- ============================================================

create extension if not exists "pgcrypto";

-- ---------- Cadastros ----------
create table if not exists viveiros (
  id            uuid primary key default gen_random_uuid(),
  codigo        text not null unique,            -- V01, V02...
  area_ha       numeric(8,2),
  linha         text default 'Viveiros',
  ativo         boolean not null default true,
  apresentame_centro_custo_id text,              -- id do centro de custo no Apresenta.me
  criado_em     timestamptz not null default now()
);

-- Ciclo: iniciado pelo gestor (viveiro entra em PREPARAÇÃO) → povoamento (EM CULTIVO) → despesca total (ENCERRADO).
-- O custo comum é rateado por hectare × dia do ciclo inteiro (data_inicio até data_fim), incluindo a preparação.
-- Quantidade de PL, fornecedor etc. ficam em `povoamentos`; despesca em `despescas`.
create table if not exists ciclos (
  id                uuid primary key default gen_random_uuid(),
  viveiro_id        uuid not null references viveiros(id),
  codigo            text not null unique,        -- V01-2026-11-24 (data de início)
  data_inicio       date not null,               -- início da preparação
  data_povoamento   date,                        -- preenchida pelo 1º povoamento
  data_fim          date,                        -- preenchida pela despesca total
  status            text not null default 'preparacao'
                    check (status in ('preparacao','em_cultivo','encerrado','cancelado')),
  observacao        text,
  criado_em         timestamptz not null default now(),
  check (data_povoamento is null or data_povoamento >= data_inicio),
  check (data_fim is null or data_fim >= data_inicio)
);
-- só um ciclo aberto (em preparação ou em cultivo) por viveiro
create unique index if not exists ux_ciclo_ativo_viveiro
  on ciclos(viveiro_id) where status in ('preparacao','em_cultivo');

-- Produtos: rações e insumos (fertilizantes, calcário, probióticos...)
create table if not exists produtos (
  id         uuid primary key default gen_random_uuid(),
  nome       text not null unique,
  categoria  text not null check (categoria in ('racao','pos_larva','fertilizante','calcario','probiotico','outro')), -- pos_larva: unidade 'un' (PL)
  unidade    text not null default 'kg' check (unidade in ('kg','g','L','mL','sc','un')),
  estoque_minimo numeric(12,2),           -- avisa quando o saldo ficar abaixo
  ativo      boolean not null default true,
  criado_em  timestamptz not null default now()
);
alter table produtos add column if not exists estoque_minimo numeric(12,2);

-- Perfil de cada usuário do app (gestor define o plano de ração; campo lança)
create table if not exists perfis (
  user_id  uuid primary key references auth.users(id) on delete cascade,
  nome     text not null,
  perfil   text not null default 'campo' check (perfil in ('admin','gestor','campo'))
);
-- admin: tudo do gestor + equipe + editar/apagar lançamentos
alter table perfis drop constraint if exists perfis_perfil_check;
alter table perfis add constraint perfis_perfil_check check (perfil in ('admin','gestor','campo'));
create or replace function eh_gestor() returns boolean language sql stable security definer as $$
  select exists (select 1 from perfis where user_id = auth.uid() and perfil in ('gestor','admin'))
$$;
create or replace function eh_admin() returns boolean language sql stable security definer as $$
  select exists (select 1 from perfis where user_id = auth.uid() and perfil = 'admin')
$$;

create table if not exists configuracoes (
  chave text primary key,
  valor jsonb not null
);
insert into configuracoes(chave, valor) values
  ('tratos_por_dia', '4'),
  ('parametros_agua', '["od","ph","temperatura","salinidade","transparencia"]'),
  -- preço de venda estimado: base no peso de referência, + passo (R$) por grama acima, − por grama abaixo
  ('preco_venda', '{"base": 20, "peso_ref": 10, "passo": 1}'),
  -- impostos estimados sobre a venda (% do valor de venda estimado)
  ('imposto_venda', '{"pct": 0}')
on conflict (chave) do nothing;

-- ---------- Lançamentos de campo ----------
create table if not exists racao (
  id          uuid primary key,
  ciclo_id    uuid not null references ciclos(id),
  data        date not null,
  hora        time not null,
  trato       smallint not null check (trato between 1 and 12),
  produto_id  uuid references produtos(id),                     -- qual ração
  kg          numeric(8,2) not null check (kg > 0 and kg <= 500),
  tipo_racao  text,
  lancado_por text,
  criado_em   timestamptz not null default now()
);
create index if not exists ix_racao_ciclo on racao(ciclo_id, data);
-- tratos importados do histórico (Meu Pescado): contam no viveiro, mas não saem do estoque (o saldo inicial já os descontou)
alter table racao add column if not exists fora_estoque boolean not null default false;

-- Bandejas de checagem: o arraçoamento é a lanço; uma vez por dia coloca-se
-- ração de teste nas bandejas (colocação) e cerca de 1 h depois pesa-se a
-- sobra de todas elas (retirada). Podem ser pessoas/aparelhos diferentes.
create table if not exists bandeja_colocacoes (
  id          uuid primary key,
  ciclo_id    uuid not null references ciclos(id),
  data        date not null,
  hora        time not null,
  kg_bandejas numeric(8,2) not null check (kg_bandejas > 0),
  produto_id  uuid references produtos(id),
  lancado_por text,
  criado_em   timestamptz not null default now()
);
create index if not exists ix_bcol_ciclo on bandeja_colocacoes(ciclo_id, data);

create table if not exists bandeja_retiradas (
  id            uuid primary key,
  colocacao_id  uuid not null unique references bandeja_colocacoes(id),
  ciclo_id      uuid not null references ciclos(id),
  data          date not null,
  hora          time not null,
  sobra_kg      numeric(8,2) not null check (sobra_kg >= 0),   -- soma pesada de todas as bandejas
  resultado     text not null check (resultado in ('zerou','pouca_sobra','muita_sobra')), -- 0 / até 20% / acima de 20% do colocado
  lancado_por   text,
  criado_em     timestamptz not null default now()
);

create table if not exists biometrias (
  id            uuid primary key,
  ciclo_id      uuid not null references ciclos(id),
  data          date not null,
  hora          time not null,
  tipo          text not null default 'simples' check (tipo in ('simples','classes')),
  classes       jsonb,                  -- [{"g":5,"qtd":12},...] quando tipo = 'classes' (só distribuição; não é o peso do viveiro)
  n_amostra     integer not null check (n_amostra > 0),
  peso_total_g  numeric(10,2) not null check (peso_total_g > 0),
  peso_medio_g  numeric(8,3) generated always as (peso_total_g / n_amostra) stored,
  lancado_por   text,
  criado_em     timestamptz not null default now()
);
create index if not exists ix_bio_ciclo on biometrias(ciclo_id, data);

create table if not exists agua (
  id              uuid primary key,
  ciclo_id        uuid not null references ciclos(id),
  data            date not null,
  hora            time not null,
  od              numeric(5,2) check (od between 0 and 25),
  ph              numeric(4,2) check (ph between 0 and 14),
  temperatura     numeric(4,1) check (temperatura between 10 and 45),
  salinidade      numeric(5,1) check (salinidade between 0 and 60),
  transparencia   numeric(5,1) check (transparencia between 0 and 300),
  lancado_por     text,
  criado_em       timestamptz not null default now()
);

create table if not exists ocorrencias (
  id          uuid primary key,
  ciclo_id    uuid not null references ciclos(id),
  data        date not null,
  hora        time not null,
  tipo        text not null check (tipo in ('mortalidade','doenca','manutencao','outro')),
  quantidade  integer,                 -- camarões mortos estimados (mortalidade)
  descricao   text,
  foto_url    text,
  lancado_por text,
  criado_em   timestamptz not null default now()
);

-- Povoamento: pós-larvas colocadas no viveiro. Um ciclo pode ter complemento (2º povoamento).
-- O custo da PL vem do Apresenta.me (centro de custo próprio), não daqui.
create table if not exists povoamentos (
  id            uuid primary key,
  ciclo_id      uuid not null references ciclos(id),
  data          date not null,
  hora          time not null,
  pl_quantidade integer not null check (pl_quantidade > 0),
  produto_id    uuid references produtos(id),   -- lote de PL do estoque (sai do estoque)
  fornecedor    text,
  estagio       text,                    -- PL10, PL12...
  observacao    text,
  lancado_por   text,
  criado_em     timestamptz not null default now()
);
create index if not exists ix_pov_ciclo on povoamentos(ciclo_id);
-- Povoamento: a data de povoamento do ciclo é o 1º povoamento; com povoamento o ciclo fica em cultivo, sem nenhum volta
-- para preparação (vale ao lançar, corrigir ou apagar)
create or replace function povoa_ciclo() returns trigger language plpgsql security definer as $$
declare cid uuid := coalesce(new.ciclo_id, old.ciclo_id); primeira date;
begin
  select min(data) into primeira from povoamentos where ciclo_id = cid;
  update ciclos set data_povoamento = primeira,
         status = case when status in ('preparacao','em_cultivo') then (case when primeira is null then 'preparacao' else 'em_cultivo' end) else status end
   where id = cid;
  return null;
end $$;
drop trigger if exists tg_povoa_ciclo on povoamentos;
create trigger tg_povoa_ciclo after insert or update or delete on povoamentos for each row execute function povoa_ciclo();

-- Clientes (compradores) da Barra Maricultura. Preenchida pela integração com as pessoas que têm lançamentos
-- da Barra Maricultura no Apresenta.me (apresentame_person_id) e, para comprador novo, pré-cadastro pelo gestor.
create table if not exists clientes (
  id                    uuid primary key,
  nome                  text not null,
  telefone              text,
  documento             text,                       -- CPF/CNPJ
  cidade                text,
  apresentame_person_id bigint unique,              -- liga ao cadastro do Apresenta.me
  ativo                 boolean not null default true,
  criado_em             timestamptz not null default now()
);

-- Fornecedores da Barra Maricultura (ração, insumos, pós-larva, serviços). Vêm do Apresenta.me (pessoas das despesas da
-- Barra Maricultura, ligadas por apresentame_person_id) e podem ser cadastrados/corrigidos pelo gestor.
create table if not exists fornecedores (
  id                    uuid primary key default gen_random_uuid(),
  nome                  text not null,
  documento             text,
  telefone              text,
  cidade                text,
  observacao            text,
  apresentame_person_id bigint unique,
  ativo                 boolean not null default true,
  criado_em             timestamptz not null default now()
);
alter table clientes add column if not exists observacao text;

-- Lançamentos financeiros copiados do Apresenta.me (só leitura; gravados pela Edge Function "apresentame").
create table if not exists financeiro_lancamentos (
  apresentame_id   bigint primary key,
  data             date,               -- vencimento/data do lançamento
  competencia      date,
  tipo             text not null,      -- debit (despesa) | credit (receita)
  valor            numeric(14,2) not null,
  descricao        text,
  plano_id         bigint,
  plano_nome       text,
  centro_custo_id  bigint,
  pessoa_id        bigint,
  pessoa_nome      text,
  pago             boolean,
  observacoes      text,
  atualizado_em    timestamptz not null default now()
);
create index if not exists ix_fin_data on financeiro_lancamentos(data);
-- 03/12/2026: despesas que só existem no Meu Pescado (jul–nov/2026) entram aqui com apresentame_id negativo e origem 'Meu Pescado'
alter table financeiro_lancamentos add column if not exists origem text not null default 'Apresenta.me';
create index if not exists ix_fin_plano on financeiro_lancamentos(plano_id);
create table if not exists integracao_execucoes (
  id          bigserial primary key,
  sistema     text not null default 'apresentame',
  inicio      timestamptz not null default now(),
  fim         timestamptz,
  ok          boolean,
  resumo      jsonb,
  erro        text,
  executado_por text
);

-- Previsão de despesca (pedido de venda): quanto, com que peso, a que preço e para quem.
create table if not exists previsoes_despesca (
  id                  uuid primary key,
  ciclo_id            uuid not null references ciclos(id),
  cliente_id          uuid references clientes(id),
  data_prevista       date not null,
  biomassa_prev_kg    numeric(12,2) not null check (biomassa_prev_kg > 0),
  peso_medio_prev_g   numeric(8,3) not null check (peso_medio_prev_g > 0 and peso_medio_prev_g < 100),
  preco_kg_prev       numeric(10,2) check (preco_kg_prev >= 0),
  valor_prev          numeric(14,2) generated always as (round(biomassa_prev_kg * preco_kg_prev, 2)) stored,
  status              text not null default 'aberta' check (status in ('aberta','realizada','cancelada')),
  despesca_id         uuid,                         -- preenchido quando a despesca é lançada a partir da previsão
  observacao          text,
  lancado_por         text,
  criado_em           timestamptz not null default now()
);
create index if not exists ix_prev_ciclo on previsoes_despesca(ciclo_id, data_prevista);

-- Despesca: parcial (ciclo continua), total (encerra o ciclo) ou perda_total (encerra sem despesca:
-- doença, mortalidade; biomassa 0 e motivo obrigatório).
create table if not exists despescas (
  id            uuid primary key,
  ciclo_id      uuid not null references ciclos(id),
  data          date not null,
  hora          time not null,
  tipo          text not null check (tipo in ('parcial','total','perda_total')),
  biomassa_kg   numeric(12,2) not null default 0,
  peso_medio_g  numeric(8,3),
  previsao_id   uuid references previsoes_despesca(id),  -- previsão/pedido que esta despesca realizou
  preco_kg      numeric(10,2) check (preco_kg >= 0),      -- preço de venda combinado na despesca (vale sobre o da previsão)
  populacao     integer generated always as (case when peso_medio_g > 0 then round(biomassa_kg * 1000 / peso_medio_g) else 0 end) stored,
  observacao    text,
  lancado_por   text,
  criado_em     timestamptz not null default now(),
  check ((tipo in ('parcial','total') and biomassa_kg > 0 and peso_medio_g > 0 and peso_medio_g < 100)
      or (tipo = 'perda_total' and biomassa_kg = 0 and length(trim(coalesce(observacao, ''))) > 2))
);

-- (bancos já criados) 17/12/2026: preço de venda combinado na hora da despesca (ex.: V01 16/12 — biometria 19,5 g, preço R$ 28,50 em vez dos R$ 26 da previsão)
alter table despescas add column if not exists preco_kg numeric(10,2) check (preco_kg >= 0);
create index if not exists ix_desp_ciclo on despescas(ciclo_id);
create or replace function fecha_ciclo_na_despesca() returns trigger language plpgsql security definer as $$
begin
  if new.tipo in ('total','perda_total') then
    update ciclos set status = 'encerrado', data_fim = new.data where id = new.ciclo_id;
    -- previsões ainda abertas do ciclo encerrado ficam canceladas
    update previsoes_despesca set status = 'cancelada' where ciclo_id = new.ciclo_id and status = 'aberta'
       and id is distinct from new.previsao_id;
  end if;
  if new.previsao_id is not null then
    update previsoes_despesca set status = 'realizada', despesca_id = new.id where id = new.previsao_id;
  end if;
  return new;
end $$;
-- apagar a despesca que encerrou o ciclo reabre o ciclo (em cultivo)
create or replace function reabre_ciclo() returns trigger language plpgsql security definer as $$
begin
  if old.tipo in ('total','perda_total') and not exists (select 1 from despescas where ciclo_id = old.ciclo_id and tipo in ('total','perda_total')) then
    update ciclos set status = 'em_cultivo', data_fim = null where id = old.ciclo_id and status = 'encerrado';
  end if;
  return old;
end $$;
drop trigger if exists tg_reabre_ciclo on despescas;
create trigger tg_reabre_ciclo after delete on despescas for each row execute function reabre_ciclo();
drop trigger if exists tg_fecha_ciclo on despescas;
create trigger tg_fecha_ciclo after insert or update on despescas for each row execute function fecha_ciclo_na_despesca();

-- Plano de ração definido pelo gestor: vale a partir de data_inicio até o próximo plano
create table if not exists planos_racao (
  id           uuid primary key,
  ciclo_id     uuid not null references ciclos(id),
  data_inicio  date not null,
  produto_id   uuid references produtos(id),
  kg_dia       numeric(8,2) not null check (kg_dia > 0),
  sobrevivencia_est numeric(5,2) check (sobrevivencia_est > 0 and sobrevivencia_est <= 100), -- % estimado pelo gestor
  tratos       jsonb not null,            -- [{"trato":1,"kg":20},{"trato":2,"kg":25},...]
  observacao   text,
  lancado_por  text,
  criado_em    timestamptz not null default now()
);
create index if not exists ix_plano_ciclo on planos_racao(ciclo_id, data_inicio desc, criado_em desc);

-- Aplicação de fertilizantes, calcário, probióticos etc.
create table if not exists aplicacoes_insumos (
  id          uuid primary key,
  ciclo_id    uuid not null references ciclos(id),
  data        date not null,
  hora        time not null,
  produto_id  uuid not null references produtos(id),
  quantidade  numeric(10,2) not null check (quantidade > 0),
  observacao  text,
  lancado_por text,
  criado_em   timestamptz not null default now()
);
create index if not exists ix_insumo_ciclo on aplicacoes_insumos(ciclo_id, data);

-- ---------- Estoque de rações e insumos ----------
-- Entradas (notas recebidas) e ajustes de contagem são lançados pelo gestor.
-- As saídas não são lançadas aqui: saem sozinhas de cada povoamento (PL), trato (racao.kg),
-- colocação de bandeja (kg_bandejas — a sobra é descartada) e aplicação de insumo.
create table if not exists estoque_movimentos (
  id          uuid primary key,
  produto_id  uuid not null references produtos(id),
  data        date not null,
  tipo        text not null check (tipo in ('entrada','ajuste')),
  quantidade  numeric(12,2) not null check (quantidade <> 0 and (tipo = 'ajuste' or quantidade > 0)), -- ajuste pode ser negativo
  documento   text,                      -- NF / fornecedor
  observacao  text,
  lancado_por text,
  criado_em   timestamptz not null default now()
);
create index if not exists ix_estoque_prod on estoque_movimentos(produto_id, data);

create or replace view vw_estoque_saldo with (security_invoker = true) as
select p.id, p.nome, p.categoria, p.unidade, p.estoque_minimo, p.ativo,
  coalesce(e.entradas, 0)                                   as entradas,
  coalesce(e.ajustes, 0)                                    as ajustes,
  coalesce(s.saidas, 0)                                     as saidas,
  coalesce(e.entradas, 0) + coalesce(e.ajustes, 0) - coalesce(s.saidas, 0) as saldo
from produtos p
left join (select produto_id,
                  sum(quantidade) filter (where tipo = 'entrada') entradas,
                  sum(quantidade) filter (where tipo = 'ajuste')  ajustes
           from estoque_movimentos group by produto_id) e on e.produto_id = p.id
left join (select produto_id, sum(q) saidas from (
             select produto_id, kg q from racao where not fora_estoque
             union all select produto_id, kg_bandejas from bandeja_colocacoes
             union all select produto_id, quantidade from aplicacoes_insumos
             union all select produto_id, pl_quantidade from povoamentos
           ) x where produto_id is not null group by produto_id) s on s.produto_id = p.id;

-- Movimentação do estoque (24/12/2026, pedido do Antônio): cada entrada, ajuste e saída, com sinal (saída negativa)
create or replace view vw_estoque_movimentos with (security_invoker = true) as
select m.id, m.produto_id, m.data, null::time hora, m.tipo,
  case when m.tipo = 'entrada' and m.origem = 'recebimento' then 'recebimento' when m.tipo = 'entrada' then 'entrada' else 'ajuste' end as movimento,
  m.quantidade, null::text viveiro, m.nf_numero, coalesce(m.fornecedor, m.documento) fornecedor, m.apresentame_id, m.valor, m.foto_path,
  m.observacao, m.lancado_por, m.criado_em
from estoque_movimentos m
union all
select r.id, r.produto_id, r.data, r.hora, 'saida', 'trato', -r.kg, v.codigo, null, null, null, null, null, null, r.lancado_por, r.criado_em
from racao r join ciclos c on c.id = r.ciclo_id join viveiros v on v.id = c.viveiro_id where not r.fora_estoque and r.produto_id is not null
union all
select b.id, b.produto_id, b.data, b.hora, 'saida', 'bandejas', -b.kg_bandejas, v.codigo, null, null, null, null, null, null, b.lancado_por, b.criado_em
from bandeja_colocacoes b join ciclos c on c.id = b.ciclo_id join viveiros v on v.id = c.viveiro_id where b.produto_id is not null
union all
select a.id, a.produto_id, a.data, a.hora, 'saida', 'insumo', -a.quantidade, v.codigo, null, null, null, null, null, a.observacao, a.lancado_por, a.criado_em
from aplicacoes_insumos a join ciclos c on c.id = a.ciclo_id join viveiros v on v.id = c.viveiro_id where a.produto_id is not null
union all
select p.id, p.produto_id, p.data, p.hora, 'saida', 'povoamento', -p.pl_quantidade, v.codigo, null, p.fornecedor, null, null, null, p.observacao, p.lancado_por, p.criado_em
from povoamentos p join ciclos c on c.id = p.ciclo_id join viveiros v on v.id = c.viveiro_id where p.produto_id is not null;

-- Consumo anterior ao sistema (migração do Meu Pescado): ração e insumos já usados no ciclo antes de começar a lançar
-- aqui. Entra na ração consumida/FCA do ciclo, mas NÃO mexe no estoque (o saldo inicial já veio descontado).
create table if not exists consumo_anterior (
  id          uuid primary key default gen_random_uuid(),
  ciclo_id    uuid not null references ciclos(id),
  produto_id  uuid not null references produtos(id),
  quantidade  numeric(12,2) not null check (quantidade > 0),
  data_ref    date,                        -- data informada no relatório de origem
  origem      text not null default 'Meu Pescado',
  criado_em   timestamptz not null default now()
);
create index if not exists ix_consumo_ant_ciclo on consumo_anterior(ciclo_id);

-- Sobrevivência estimada fora do plano de ração (ex.: carga do Meu Pescado). Vale a informação mais recente entre
-- esta tabela e o plano de ração (`planos_racao.sobrevivencia_est`).
create table if not exists estimativas_sobrevivencia (
  id          uuid primary key default gen_random_uuid(),
  ciclo_id    uuid not null references ciclos(id),
  data        date not null,
  pct         numeric(5,2) not null check (pct > 0 and pct <= 100),
  origem      text,
  lancado_por text,
  criado_em   timestamptz not null default now()
);
create index if not exists ix_est_sobrev on estimativas_sobrevivencia(ciclo_id, data desc);

-- Histórico de vendas do Meu Pescado (antes do Apresenta.me): uma linha por despesca, com cliente, NF,
-- faturamento, custo e resultado como estavam no Meu Pescado. Só o gestor lê. Daqui para frente a receita
-- vem do Apresenta.me (plano Venda de camarão).
create table if not exists vendas_historico (
  id           uuid primary key default gen_random_uuid(),
  despesca_id  uuid not null unique references despescas(id),
  cliente_id   uuid references clientes(id),
  nota_fiscal  text,
  faturamento  numeric(14,2),
  custo        numeric(14,2),
  resultado    numeric(14,2),
  origem       text not null default 'Meu Pescado',
  observacao   text,
  criado_em    timestamptz not null default now()
);

-- ---------- Resumo por ciclo (painel) ----------
-- Sobrevivência: estimada = a do plano de ração vigente (gestor); real = população despescada / PL povoadas.
-- Previsto = PL × sobrevivência estimada − já despescado (parcial); biomassa prevista = previsto × último peso.
drop view if exists vw_ciclo_resumo;
create view vw_ciclo_resumo with (security_invoker = true) as
select
  c.id as ciclo_id, c.codigo, v.codigo as viveiro, v.area_ha,
  c.data_inicio, c.data_povoamento, c.data_fim, c.status,
  (coalesce(c.data_fim, current_date) - c.data_inicio)           as dias_ciclo,        -- base do rateio (ha × dia)
  (coalesce(c.data_povoamento, coalesce(c.data_fim, current_date)) - c.data_inicio) as dias_preparacao,
  (coalesce(c.data_fim, current_date) - c.data_povoamento)       as dias_cultivo,
  round(v.area_ha * (coalesce(c.data_fim, current_date) - c.data_inicio), 2) as hectare_dia,
  coalesce(pv.pl, 0)                                              as pl_quantidade,
  round(pv.pl / nullif(v.area_ha * 10000, 0), 1)                 as densidade_m2,
  coalesce(r.kg_total, 0)                                         as racao_lanco_kg,
  coalesce(ck.bandejas, 0)                                        as racao_bandejas_kg,
  coalesce(ck.sobra, 0)                                           as sobra_kg,
  coalesce(ca.racao, 0)                                           as racao_anterior_kg,   -- antes do sistema (Meu Pescado)
  coalesce(r.kg_total, 0) + coalesce(ck.bandejas, 0) + coalesce(ca.racao, 0) as racao_colocada_kg,   -- lanço + bandejas + anterior
  coalesce(r.kg_total, 0) + coalesce(ck.bandejas, 0) - coalesce(ck.sobra, 0) + coalesce(ca.racao, 0) as racao_consumida_kg,
  b.peso_medio_g                                                  as ultimo_peso_g,
  b.data                                                          as ultima_biometria,
  coalesce(o.mortos, 0)                                           as mortalidade_lancada,
  pr.sobrevivencia_est                                            as sobrevivencia_est_pct,
  round(pv.pl * pr.sobrevivencia_est / 100) - coalesce(d.pop, 0)  as populacao_prevista,
  round((pv.pl * pr.sobrevivencia_est / 100 - coalesce(d.pop, 0)) * b.peso_medio_g / 1000, 1) as biomassa_prevista_kg,
  coalesce(d.biomassa, 0)                                         as biomassa_despescada_kg,
  coalesce(d.pop, 0)                                              as populacao_despescada,
  case when c.status = 'encerrado' then round(d.pop * 100.0 / nullif(pv.pl, 0), 1) end as sobrevivencia_real_pct,
  case when c.status = 'encerrado' then round((coalesce(r.kg_total, 0) + coalesce(ck.bandejas, 0) - coalesce(ck.sobra, 0) + coalesce(ca.racao, 0))
                                               / nullif(d.biomassa, 0), 2) end as fca
from ciclos c
join viveiros v on v.id = c.viveiro_id
left join (select ciclo_id, sum(pl_quantidade) pl from povoamentos group by ciclo_id) pv on pv.ciclo_id = c.id
left join (select ciclo_id, sum(kg) kg_total from racao group by ciclo_id) r on r.ciclo_id = c.id
left join (select a.ciclo_id, sum(a.quantidade) racao from consumo_anterior a join produtos p on p.id = a.produto_id
           where p.categoria = 'racao' group by a.ciclo_id) ca on ca.ciclo_id = c.id
left join (select bc.ciclo_id, sum(bc.kg_bandejas) bandejas, sum(coalesce(br.sobra_kg, 0)) sobra
           from bandeja_colocacoes bc left join bandeja_retiradas br on br.colocacao_id = bc.id
           group by bc.ciclo_id) ck on ck.ciclo_id = c.id
left join lateral (select peso_medio_g, data from biometrias
                   where ciclo_id = c.id and tipo = 'simples'   -- por tamanho é só distribuição
                   order by data desc, hora desc limit 1) b on true
left join lateral (select pct as sobrevivencia_est from (
                     select sobrevivencia_est as pct, data_inicio as d, criado_em from planos_racao
                      where ciclo_id = c.id and data_inicio <= current_date and sobrevivencia_est is not null
                     union all
                     select pct, data, criado_em from estimativas_sobrevivencia where ciclo_id = c.id and data <= current_date
                   ) x order by d desc, criado_em desc limit 1) pr on true
left join (select ciclo_id, sum(biomassa_kg) biomassa, sum(populacao) pop from despescas group by ciclo_id) d on d.ciclo_id = c.id
left join (select ciclo_id, sum(quantidade) mortos from ocorrencias
           where tipo = 'mortalidade' group by ciclo_id) o on o.ciclo_id = c.id;

-- Ração por viveiro e dia (painel): lanço, bandejas e sobra pesada (sobra na data da colocação)
create or replace view vw_racao_diaria with (security_invoker = true) as
select ciclo_id, data, sum(lanco) as lanco_kg, sum(bandejas) as bandejas_kg, sum(sobra) as sobra_kg,
       sum(lanco) + sum(bandejas) as colocado_kg, sum(lanco) + sum(bandejas) - sum(sobra) as consumido_kg
from (
  select ciclo_id, data, kg as lanco, 0::numeric as bandejas, 0::numeric as sobra from racao
  union all select ciclo_id, data, 0, kg_bandejas, 0 from bandeja_colocacoes
  union all select bc.ciclo_id, bc.data, 0, 0, br.sobra_kg from bandeja_retiradas br join bandeja_colocacoes bc on bc.id = br.colocacao_id
) x group by ciclo_id, data;

-- Financeiro histórico por ciclo (painel). security_invoker: só o gestor enxerga (RLS de vendas_historico).
create or replace view vw_ciclo_financeiro_historico with (security_invoker = true) as
select d.ciclo_id, sum(h.faturamento) as faturamento, sum(h.custo) as custo, sum(h.resultado) as resultado,
       string_agg(distinct cl.nome, ', ') as clientes, string_agg(distinct h.nota_fiscal, ', ') as notas, min(h.origem) as origem
from vendas_historico h join despescas d on d.id = h.despesca_id left join clientes cl on cl.id = h.cliente_id
group by d.ciclo_id;

-- ============================================================
-- Custos por ciclo (Apresenta.me + consumo)
-- 1) materiais: consumo do ciclo × preço médio do produto (Meu Pescado no saldo inicial + notas ligadas a entradas)
-- 2) despesas comuns do Apresenta.me rateadas por hectare entre os ciclos abertos na data da nota (sem Investimento 1829)
-- 3) notas de Ração/Larva/Insumos ainda não classificadas contam no rateio como "provisórias"
-- ============================================================
alter table produtos add column if not exists custo_inicial numeric(12,4);          -- preço médio do Meu Pescado (R$/unidade)
alter table estoque_movimentos add column if not exists apresentame_id bigint;     -- nota do Apresenta.me desta entrada
alter table estoque_movimentos add column if not exists valor numeric(14,2);       -- R$ desta entrada (parte da nota)
insert into configuracoes(chave, valor) values ('preco_pl_milheiro', '14') on conflict (chave) do nothing;
-- plano de ração padrão dos primeiros dias de cultivo (kg/dia por 100 mil PL, por faixa de dias desde o povoamento);
-- valores iniciais = mediana do arraçoamento de abr–nov/2026 (Meu Pescado). O gestor altera em Configurações.
insert into configuracoes(chave, valor) values ('plano_padrao',
  '{"dias":30,"tratos":4,"produto_id":null,"faixas":[{"dia":1,"kg":1},{"dia":8,"kg":2},{"dia":14,"kg":3},{"dia":20,"kg":4},{"dia":26,"kg":5.33},{"dia":28,"kg":5.75},{"dia":30,"kg":7}]}')
  on conflict (chave) do nothing;
-- ração das bandejas de checagem: % do kg/dia do plano, tirado do trato em que a checagem é feita (tela "Pesar ração")
insert into configuracoes(chave, valor) values ('checagem', '{"pct":2,"trato":1}') on conflict (chave) do nothing;

-- destino que o gestor deu a cada nota (a nota em si vem do Apresenta.me e é regravada a cada sincronização)
create table if not exists financeiro_destino (
  apresentame_id bigint primary key,
  destino     text not null check (destino in ('estoque','ja_no_estoque','ciclo','rateio','ignorar')),
  ciclo_id    uuid references ciclos(id),
  observacao  text,
  definido_por text,
  criado_em   timestamptz not null default now(),
  check (destino <> 'ciclo' or ciclo_id is not null)
);

-- preço médio ponderado de cada produto
create or replace view vw_preco_medio with (security_invoker = true) as
select p.id as produto_id, p.nome, p.categoria, p.unidade, p.custo_inicial,
  coalesce(si.q, 0) as qtd_inicial, coalesce(e.q, 0) as qtd_notas, coalesce(e.v, 0) as valor_notas,
  case when coalesce(e.q, 0) + case when p.custo_inicial is not null then coalesce(si.q, 0) else 0 end > 0
       then (coalesce(si.q, 0) * coalesce(p.custo_inicial, 0) + coalesce(e.v, 0))
            / (coalesce(e.q, 0) + case when p.custo_inicial is not null then coalesce(si.q, 0) else 0 end)
       else p.custo_inicial end as preco_medio
from produtos p
left join (select produto_id, sum(quantidade) q from estoque_movimentos where tipo = 'ajuste' and documento = 'Saldo inicial' group by produto_id) si on si.produto_id = p.id
left join (select produto_id, sum(quantidade) q, sum(valor) v from estoque_movimentos where tipo = 'entrada' and valor is not null group by produto_id) e on e.produto_id = p.id;

-- consumo de cada ciclo por produto (tudo: lançado aqui, histórico importado e consumo anterior)
create or replace view vw_consumo_ciclo with (security_invoker = true) as
select ciclo_id, produto_id, sum(q) as quantidade from (
  select ciclo_id, produto_id, kg q from racao
  union all select ciclo_id, produto_id, kg_bandejas from bandeja_colocacoes
  union all select ciclo_id, produto_id, quantidade from aplicacoes_insumos
  union all select ciclo_id, produto_id, quantidade from consumo_anterior
  union all select ciclo_id, produto_id, pl_quantidade from povoamentos where produto_id is not null
) x where produto_id is not null group by ciclo_id, produto_id;

-- notas de despesa elegíveis ao rateio (comuns ou ainda não classificadas)
create or replace view vw_notas_rateio with (security_invoker = true) as
select f.apresentame_id, coalesce(f.competencia, f.data) as data_ref, f.valor, f.plano_id, f.plano_nome, f.pessoa_nome, f.descricao,
  (d.destino is null and f.plano_id in (15368, 16636, 16938)) as provisoria
from financeiro_lancamentos f
left join financeiro_destino d on d.apresentame_id = f.apresentame_id
where f.tipo = 'debit' and coalesce(f.centro_custo_id, 0) <> 1829
  and coalesce(d.destino, 'rateio') = 'rateio'
  and not exists (select 1 from estoque_movimentos m where m.apresentame_id = f.apresentame_id);

-- rateio por hectare entre os ciclos abertos na data (inclui perdas de estoque = ajustes negativos de contagem)
create or replace view vw_custo_rateio with (security_invoker = true) as
with itens as (
  select apresentame_id::text as item, data_ref, valor, provisoria from vw_notas_rateio
  union all
  select m.id::text, m.data, -m.quantidade * pm.preco_medio, false
  from estoque_movimentos m join vw_preco_medio pm on pm.produto_id = m.produto_id
  where m.tipo = 'ajuste' and m.quantidade < 0 and coalesce(m.documento, '') <> 'Saldo inicial' and pm.preco_medio is not null
), abertos as (
  select i.item, i.valor, i.provisoria, c.id as ciclo_id, v.area_ha, sum(v.area_ha) over (partition by i.item) as area_total
  from itens i
  join ciclos c on c.status <> 'cancelado' and c.data_inicio <= i.data_ref and (c.data_fim is null or c.data_fim >= i.data_ref)
  join viveiros v on v.id = c.viveiro_id
)
select ciclo_id, sum(valor * area_ha / area_total) as rateio,
       sum(case when provisoria then valor * area_ha / area_total else 0 end) as rateio_provisorio
from abertos group by ciclo_id;

-- custo total por ciclo
create or replace view vw_custo_ciclo with (security_invoker = true) as
select c.id as ciclo_id, c.codigo, v.codigo as viveiro, c.status,
  coalesce(m.racao, 0) as racao, coalesce(m.insumos, 0) as insumos,
  coalesce(m.pl, 0) + coalesce(pl.sem_produto, 0) * (select (valor #>> '{}')::numeric from configuracoes where chave = 'preco_pl_milheiro') / 1000 as pos_larva,
  coalesce(r.rateio, 0) as comum, coalesce(r.rateio_provisorio, 0) as comum_provisorio,
  coalesce(d.direto, 0) as direto,
  coalesce(m.sem_preco, 0) as qtd_sem_preco
from ciclos c join viveiros v on v.id = c.viveiro_id
left join (
  select cc.ciclo_id,
    sum(case when pm.categoria = 'racao' then cc.quantidade * pm.preco_medio end) as racao,
    sum(case when pm.categoria not in ('racao','pos_larva') then cc.quantidade * pm.preco_medio end) as insumos,
    sum(case when pm.categoria = 'pos_larva' then cc.quantidade * pm.preco_medio end) as pl,
    sum(case when pm.preco_medio is null then cc.quantidade end) as sem_preco
  from vw_consumo_ciclo cc join vw_preco_medio pm on pm.produto_id = cc.produto_id group by cc.ciclo_id
) m on m.ciclo_id = c.id
left join (select ciclo_id, sum(pl_quantidade) sem_produto from povoamentos where produto_id is null group by ciclo_id) pl on pl.ciclo_id = c.id
left join vw_custo_rateio r on r.ciclo_id = c.id
left join (select d.ciclo_id, sum(f.valor) direto from financeiro_destino d join financeiro_lancamentos f on f.apresentame_id = d.apresentame_id
           where d.destino = 'ciclo' group by d.ciclo_id) d on d.ciclo_id = c.id;

-- ---------- Segurança: só usuários logados ----------
alter table viveiros     enable row level security;
alter table ciclos       enable row level security;
alter table configuracoes enable row level security;
alter table produtos     enable row level security;
alter table perfis       enable row level security;
alter table planos_racao enable row level security;
alter table aplicacoes_insumos enable row level security;
alter table racao        enable row level security;
alter table bandeja_colocacoes enable row level security;
alter table bandeja_retiradas enable row level security;
alter table biometrias   enable row level security;
alter table agua         enable row level security;
alter table ocorrencias  enable row level security;
alter table estoque_movimentos enable row level security;
alter table povoamentos  enable row level security;
alter table consumo_anterior enable row level security;
alter table estimativas_sobrevivencia enable row level security;
alter table vendas_historico enable row level security;
alter table despescas    enable row level security;
alter table clientes     enable row level security;
alter table previsoes_despesca enable row level security;

do $$
declare t text;
begin
  -- lançamentos do campo: todos leem e lançam; só o admin corrige ou apaga
  foreach t in array array['aplicacoes_insumos','racao','bandeja_colocacoes','bandeja_retiradas','biometrias','agua','ocorrencias'] loop
    execute format('drop policy if exists "%1$s_auth" on %1$I', t);
    execute format('drop policy if exists "%1$s_ler" on %1$I', t);
    execute format('create policy "%1$s_ler" on %1$I for select to authenticated using (true)', t);
    execute format('drop policy if exists "%1$s_lancar" on %1$I', t);
    execute format('create policy "%1$s_lancar" on %1$I for insert to authenticated with check (true)', t);
    execute format('drop policy if exists "%1$s_admin_upd" on %1$I', t);
    execute format('create policy "%1$s_admin_upd" on %1$I for update to authenticated using (eh_admin()) with check (eh_admin())', t);
    execute format('drop policy if exists "%1$s_admin_del" on %1$I', t);
    execute format('create policy "%1$s_admin_del" on %1$I for delete to authenticated using (eh_admin())', t);
  end loop;
  -- cadastro de viveiros e configurações: todos leem, só o admin altera
  foreach t in array array['viveiros','configuracoes'] loop
    execute format('drop policy if exists "%1$s_auth" on %1$I', t);
    execute format('drop policy if exists "%1$s_ler" on %1$I', t);
    execute format('create policy "%1$s_ler" on %1$I for select to authenticated using (true)', t);
    execute format('drop policy if exists "%1$s_admin_all" on %1$I', t);
    execute format('create policy "%1$s_admin_all" on %1$I for all to authenticated using (eh_admin()) with check (eh_admin())', t);
  end loop;
  -- tabela de preço de venda: o gestor também pode alterar
  drop policy if exists "configuracoes_preco_gestor" on configuracoes;
  create policy "configuracoes_preco_gestor" on configuracoes for update to authenticated
    using (eh_gestor() and chave in ('preco_venda','preco_pl_milheiro','imposto_venda','plano_padrao','checagem')) with check (eh_gestor() and chave in ('preco_venda','preco_pl_milheiro','imposto_venda','plano_padrao','checagem'));
  -- tabelas do gestor: só o admin apaga
  foreach t in array array['ciclos','povoamentos','despescas','consumo_anterior','estimativas_sobrevivencia','planos_racao','produtos','estoque_movimentos'] loop
    execute format('drop policy if exists "%1$s_admin_del" on %1$I', t);
    execute format('create policy "%1$s_admin_del" on %1$I for delete to authenticated using (eh_admin())', t);
  end loop;
end $$;

-- Perfis: cada um lê o próprio; plano de ração: todos leem, só gestor grava
drop policy if exists "perfis_ler" on perfis;
create policy "perfis_ler" on perfis for select to authenticated using (user_id = auth.uid() or eh_gestor());
drop policy if exists "planos_ler" on planos_racao;
create policy "planos_ler" on planos_racao for select to authenticated using (true);
drop policy if exists "planos_gestor" on planos_racao;
create policy "planos_gestor" on planos_racao for insert to authenticated with check (eh_gestor());
drop policy if exists "planos_gestor_upd" on planos_racao;
create policy "planos_gestor_upd" on planos_racao for update to authenticated using (eh_gestor()) with check (eh_gestor());

-- Produtos e estoque: todos leem; só o gestor cadastra produto e lança entrada/ajuste
drop policy if exists "produtos_auth" on produtos;
drop policy if exists "produtos_ler" on produtos;
create policy "produtos_ler" on produtos for select to authenticated using (true);
drop policy if exists "produtos_gestor" on produtos;
create policy "produtos_gestor" on produtos for insert to authenticated with check (eh_gestor());
drop policy if exists "produtos_gestor_upd" on produtos;
create policy "produtos_gestor_upd" on produtos for update to authenticated using (eh_gestor()) with check (eh_gestor());
drop policy if exists "estoque_ler" on estoque_movimentos;
create policy "estoque_ler" on estoque_movimentos for select to authenticated using (true);
drop policy if exists "estoque_gestor" on estoque_movimentos;
create policy "estoque_gestor" on estoque_movimentos for insert to authenticated with check (eh_gestor());
drop policy if exists "estoque_gestor_upd" on estoque_movimentos;
create policy "estoque_gestor_upd" on estoque_movimentos for update to authenticated using (eh_gestor()) with check (eh_gestor());

-- Ciclos, povoamentos e despescas: todos leem; só o gestor grava
do $$
declare t text;
begin
  foreach t in array array['ciclos','povoamentos','despescas','consumo_anterior','estimativas_sobrevivencia'] loop
    execute format('drop policy if exists "%1$s_auth" on %1$I', t);
    execute format('drop policy if exists "%1$s_ler" on %1$I', t);
    execute format('create policy "%1$s_ler" on %1$I for select to authenticated using (true)', t);
    execute format('drop policy if exists "%1$s_gestor" on %1$I', t);
    execute format('create policy "%1$s_gestor" on %1$I for insert to authenticated with check (eh_gestor())', t);
    execute format('drop policy if exists "%1$s_gestor_upd" on %1$I', t);
    execute format('create policy "%1$s_gestor_upd" on %1$I for update to authenticated using (eh_gestor()) with check (eh_gestor())', t);
  end loop;
end $$;

-- Clientes e previsões de despesca (têm preço): só o gestor lê e grava
do $$
declare t text;
begin
  foreach t in array array['clientes','previsoes_despesca','vendas_historico','fornecedores'] loop
    execute format('drop policy if exists "%1$s_gestor_all" on %1$I', t);
    execute format('create policy "%1$s_gestor_all" on %1$I for all to authenticated using (eh_gestor()) with check (eh_gestor())', t);
  end loop;
end $$;

-- Financeiro do Apresenta.me e log da integração: só o gestor lê; só a Edge Function (service_role) grava
alter table fornecedores enable row level security;
alter table financeiro_lancamentos enable row level security;
alter table financeiro_destino enable row level security;
drop policy if exists "financeiro_destino_gestor" on financeiro_destino;
create policy "financeiro_destino_gestor" on financeiro_destino for all to authenticated using (eh_gestor()) with check (eh_gestor());
alter table integracao_execucoes enable row level security;
drop policy if exists "financeiro_ler" on financeiro_lancamentos;
create policy "financeiro_ler" on financeiro_lancamentos for select to authenticated using (eh_gestor());
drop policy if exists "integracao_ler" on integracao_execucoes;
create policy "integracao_ler" on integracao_execucoes for select to authenticated using (eh_gestor());

-- Os produtos (rações e insumos) são cadastrados pelo gestor no app, em Estoque › Produto.

-- =====================================================================
-- Pesagem da ração (25/11/2026): o funcionário pesa cada trato antes de jogar (tela "Pesar ração").
-- A pesagem é só conferência; o trato é lançado na tela Ração, que puxa o peso da pesagem mais recente do trato no dia.
create table if not exists pesagens (
  id          uuid primary key,
  ciclo_id    uuid not null references ciclos(id),
  data        date not null,
  hora        time not null,
  trato       smallint not null check (trato between 1 and 12),
  produto_id  uuid references produtos(id),
  kg_lanco    numeric(8,2) not null check (kg_lanco >= 0 and kg_lanco <= 500),
  kg_bandeja  numeric(8,2) not null default 0 check (kg_bandeja >= 0 and kg_bandeja <= 50),
  lancado_por text,
  criado_em   timestamptz not null default now()
);
create index if not exists ix_pesagens_ciclo on pesagens(ciclo_id, data, trato);
alter table pesagens enable row level security;
drop policy if exists "pesagens_ler" on pesagens;
create policy "pesagens_ler" on pesagens for select to authenticated using (true);
drop policy if exists "pesagens_lancar" on pesagens;
create policy "pesagens_lancar" on pesagens for insert to authenticated with check (true);
drop policy if exists "pesagens_admin_upd" on pesagens;
create policy "pesagens_admin_upd" on pesagens for update to authenticated using (eh_admin()) with check (eh_admin());
drop policy if exists "pesagens_admin_del" on pesagens;
create policy "pesagens_admin_del" on pesagens for delete to authenticated using (eh_admin());

-- Quem gravou (pelo login, gravado pelo banco — não depende do celular) em todos os lançamentos.
-- lancado_por = nome mostrado; criado_por = usuário do login; criado_em = quando chegou ao servidor; data/hora = do lançamento.
do $$
declare t text;
begin
  foreach t in array array['racao','bandeja_colocacoes','bandeja_retiradas','biometrias','agua','ocorrencias','aplicacoes_insumos',
    'pesagens','planos_racao','povoamentos','despescas','estoque_movimentos','previsoes_despesca','ciclos'] loop
    execute format('alter table %I add column if not exists criado_por uuid default auth.uid() references auth.users(id) on delete set null', t);
  end loop;
end $$;

-- Log de correções e exclusões (admin em Lançamentos, gestor em ciclos/planos etc.): quem, quando, antes e depois.
create table if not exists auditoria (
  id            bigserial primary key,
  quando        timestamptz not null default now(),
  usuario       uuid default auth.uid(),
  usuario_nome  text,
  tabela        text not null,
  registro_id   text,
  acao          text not null check (acao in ('alterou','apagou')),
  antes         jsonb,
  depois        jsonb
);
create index if not exists ix_auditoria_quando on auditoria(quando desc);
alter table auditoria enable row level security;
drop policy if exists "auditoria_gestor_ler" on auditoria;
create policy "auditoria_gestor_ler" on auditoria for select to authenticated using (eh_gestor());

create or replace function registra_auditoria() returns trigger language plpgsql security definer set search_path = public as $$
declare a jsonb; d jsonb;
begin
  a := to_jsonb(old);
  d := case when tg_op = 'UPDATE' then to_jsonb(new) else null end;
  if tg_op = 'UPDATE' and a = d then return new; end if;
  insert into auditoria(usuario, usuario_nome, tabela, registro_id, acao, antes, depois)
  values (auth.uid(), (select nome from perfis where user_id = auth.uid()), tg_table_name, a->>'id',
          case when tg_op = 'UPDATE' then 'alterou' else 'apagou' end, a, d);
  return case when tg_op = 'DELETE' then old else new end;
end $$;

do $$
declare t text;
begin
  foreach t in array array['racao','bandeja_colocacoes','bandeja_retiradas','biometrias','agua','ocorrencias','aplicacoes_insumos',
    'pesagens','planos_racao','povoamentos','despescas','estoque_movimentos','previsoes_despesca','ciclos','configuracoes'] loop
    execute format('drop trigger if exists auditoria_%1$s on %1$I', t);
    execute format('create trigger auditoria_%1$s after update or delete on %1$I for each row execute function registra_auditoria()', t);
  end loop;
end $$;

-- =====================================================================
-- Custo da pós-larva no povoamento (25/11/2026): o gestor informa o preço por milheiro e liga a nota do Apresenta.me
-- (plano Larva do Camarão). Com preço, o custo da PL do ciclo = PL × preço ÷ 1000 (não usa o preço médio do estoque nem o
-- padrão de configuracoes.preco_pl_milheiro). A nota ligada sai do rateio (destino "já contabilizada").
alter table povoamentos add column if not exists preco_milheiro numeric(10,2) check (preco_milheiro is null or preco_milheiro >= 0);
alter table povoamentos add column if not exists apresentame_id bigint;
create index if not exists ix_pov_nota on povoamentos(apresentame_id);

create or replace function povoamento_nota() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.apresentame_id is not null and (tg_op = 'INSERT' or new.apresentame_id is distinct from old.apresentame_id) then
    insert into financeiro_destino(apresentame_id, destino, observacao, definido_por)
    values (new.apresentame_id, 'ja_no_estoque',
            'Pós-larva do povoamento ' || coalesce((select codigo from ciclos where id = new.ciclo_id), ''), new.lancado_por)
    on conflict (apresentame_id) do update set destino = 'ja_no_estoque', ciclo_id = null, observacao = excluded.observacao;
  end if;
  return new;
end $$;
drop trigger if exists povoamento_nota on povoamentos;
create trigger povoamento_nota after insert or update of apresentame_id on povoamentos for each row execute function povoamento_nota();

create or replace view vw_consumo_ciclo with (security_invoker = true) as
select ciclo_id, produto_id, sum(q) as quantidade from (
  select ciclo_id, produto_id, kg q from racao
  union all select ciclo_id, produto_id, kg_bandejas from bandeja_colocacoes
  union all select ciclo_id, produto_id, quantidade from aplicacoes_insumos
  union all select ciclo_id, produto_id, quantidade from consumo_anterior
  union all select ciclo_id, produto_id, pl_quantidade from povoamentos where produto_id is not null and preco_milheiro is null
) x where produto_id is not null group by ciclo_id, produto_id;

create or replace view vw_custo_ciclo with (security_invoker = true) as
select c.id as ciclo_id, c.codigo, v.codigo as viveiro, c.status,
  coalesce(m.racao, 0) as racao, coalesce(m.insumos, 0) as insumos,
  coalesce(m.pl, 0) + coalesce(pl.com_preco, 0)
    + coalesce(pl.sem_produto, 0) * (select (valor #>> '{}')::numeric from configuracoes where chave = 'preco_pl_milheiro') / 1000 as pos_larva,
  coalesce(r.rateio, 0) as comum, coalesce(r.rateio_provisorio, 0) as comum_provisorio,
  coalesce(d.direto, 0) as direto,
  coalesce(m.sem_preco, 0) as qtd_sem_preco
from ciclos c join viveiros v on v.id = c.viveiro_id
left join (
  select cc.ciclo_id,
    sum(case when pm.categoria = 'racao' then cc.quantidade * pm.preco_medio end) as racao,
    sum(case when pm.categoria not in ('racao','pos_larva') then cc.quantidade * pm.preco_medio end) as insumos,
    sum(case when pm.categoria = 'pos_larva' then cc.quantidade * pm.preco_medio end) as pl,
    sum(case when pm.preco_medio is null then cc.quantidade end) as sem_preco
  from vw_consumo_ciclo cc join vw_preco_medio pm on pm.produto_id = cc.produto_id group by cc.ciclo_id
) m on m.ciclo_id = c.id
left join (select ciclo_id,
             sum(case when preco_milheiro is not null then pl_quantidade * preco_milheiro / 1000 end) com_preco,
             sum(case when produto_id is null and preco_milheiro is null then pl_quantidade end) sem_produto
           from povoamentos group by ciclo_id) pl on pl.ciclo_id = c.id
left join vw_custo_rateio r on r.ciclo_id = c.id
left join (select d.ciclo_id, sum(f.valor) direto from financeiro_destino d join financeiro_lancamentos f on f.apresentame_id = d.apresentame_id
           where d.destino = 'ciclo' group by d.ciclo_id) d on d.ciclo_id = c.id;

-- Sobrevivência estimada informada pela biomassa (25/11/2026): o gestor informa a biomassa atual e o app grava a sobrevivência
-- equivalente aqui (origem "biomassa informada"); vale daí em diante. Pode passar de 100% (o laboratório manda mais larvas).
alter table estimativas_sobrevivencia drop constraint if exists estimativas_sobrevivencia_pct_check;
alter table estimativas_sobrevivencia add constraint estimativas_sobrevivencia_pct_check check (pct > 0 and pct <= 130);
alter table estimativas_sobrevivencia add column if not exists criado_por uuid default auth.uid() references auth.users(id) on delete set null;
drop trigger if exists auditoria_estimativas_sobrevivencia on estimativas_sobrevivencia;
create trigger auditoria_estimativas_sobrevivencia after update or delete on estimativas_sobrevivencia for each row execute function registra_auditoria();

-- =====================================================================
-- NF-e de produto (01/12/2026; decidido pelo Antônio: emissão direta com a SEFAZ, dentro do sistema; série 3 a partir do nº 1).
-- Sergipe autoriza pela SEFAZ Virtual do RS (SVRS). Quem fala com a SEFAZ é o servidor (Vercel, api/nfe.js) com o certificado A1;
-- o app só chama o servidor. Notas, eventos e numeração só o servidor grava (service role); o gestor lê.
create table if not exists nfe_config (
  id              int primary key default 1 check (id = 1),
  ambiente        smallint not null default 2 check (ambiente in (1, 2)),   -- 1 produção · 2 homologação (testes, sem valor fiscal)
  serie           smallint not null default 3,
  proximo_numero  integer not null default 1 check (proximo_numero > 0),           -- produção
  proximo_numero_homolog integer not null default 1 check (proximo_numero_homolog > 0),
  emitente        jsonb not null default '{}'::jsonb,   -- cnpj, ie, razao, logradouro, numero, complemento, bairro, cod_municipio, municipio, uf, cep, fone, crt
  padroes         jsonb not null default '{}'::jsonb,   -- natureza, ind_pres, forma_pagamento, mod_frete, info_complementar
  resp_tecnico    jsonb,                                -- cnpj, contato, email, fone (infRespTec)
  atualizado_em   timestamptz not null default now()
);
insert into nfe_config(id, emitente, padroes) values (1,
  '{"cnpj":"07330729000175","ie":"271115513","razao":"Barra Maricultura LTDA","logradouro":"Rod Airton Sena","numero":"S/N",
    "complemento":"Fazenda Santo Antonio","bairro":"Zona Rural","cod_municipio":"2803203","municipio":"Itaporanga D''Ajuda","uf":"SE",
    "cep":"49120000","fone":"","crt":3}',
  '{"natureza":"VENDA","ind_pres":9,"forma_pagamento":"15","mod_frete":1,"info_complementar":""}')
on conflict (id) do nothing;

-- produtos que saem na nota (código, descrição e tributação; conferir com o contador)
create table if not exists produtos_fiscais (
  codigo          text primary key,
  descricao       text not null,
  ncm             text not null check (ncm ~ '^\d{8}$'),
  unidade         text not null default 'kg',
  cfop_interna    text not null default '5101',
  cfop_interestadual text not null default '6101',
  orig            smallint not null default 0,
  cst_icms        text not null default '00',
  aliq_icms       numeric(5,2) not null default 19,       -- dentro de Sergipe
  aliq_icms_inter numeric(5,2) not null default 12,       -- para outros estados
  pis_cst         text not null default '06',
  pis_aliq        numeric(6,4) not null default 0,
  cofins_cst      text not null default '06',
  cofins_aliq     numeric(6,4) not null default 0,
  ativo           boolean not null default true,
  observacao      text
);
insert into produtos_fiscais(codigo, descricao, ncm, observacao) values
  ('I0119', 'Camarão Médio in Natura com cabeça', '03061710', 'Como na NF 48 (série 2): NCM 03061710, CST 000, CFOP 5101, ICMS 19%. PIS/COFINS: confirmar CST com o contador.')
on conflict (codigo) do nothing;

-- dados fiscais do cliente (destinatário da nota)
alter table clientes add column if not exists ie text;
alter table clientes add column if not exists ind_ie smallint check (ind_ie in (1, 2, 9));   -- 1 contribuinte · 2 isento · 9 não contribuinte
alter table clientes add column if not exists logradouro text;
alter table clientes add column if not exists numero text;
alter table clientes add column if not exists complemento text;
alter table clientes add column if not exists bairro text;
alter table clientes add column if not exists cep text;
alter table clientes add column if not exists cod_municipio text;
alter table clientes add column if not exists uf text;
alter table clientes add column if not exists email text;

create table if not exists notas_fiscais (
  id              uuid primary key default gen_random_uuid(),
  ambiente        smallint not null check (ambiente in (1, 2)),
  serie           smallint not null,
  numero          integer not null,
  chave           text unique,
  status          text not null default 'processando'
                  check (status in ('processando','autorizada','rejeitada','cancelada','denegada','inutilizada')),
  cliente_id      uuid references clientes(id),
  despesca_id     uuid references despescas(id),
  previsao_id     uuid references previsoes_despesca(id),
  destinatario    jsonb not null,          -- cópia dos dados do cliente usados na nota
  itens           jsonb not null,          -- [{codigo, descricao, ncm, cfop, unidade, quantidade, valor_unit, valor, aliq_icms, ...}]
  valor_total     numeric(14,2) not null,
  valor_icms      numeric(14,2) not null default 0,
  pagamento       jsonb,
  transporte      jsonb,
  info_complementar text,
  emitida_em      timestamptz,
  xml             text,                    -- NF-e assinada; depois de autorizada, nfeProc (com o protocolo)
  protocolo       text,
  autorizada_em   timestamptz,
  cstat           text,
  motivo          text,
  lancado_por     text,
  criado_por      uuid default auth.uid() references auth.users(id) on delete set null,
  criado_em       timestamptz not null default now(),
  atualizado_em   timestamptz not null default now(),
  unique (ambiente, serie, numero)
);
create index if not exists ix_nf_despesca on notas_fiscais(despesca_id);

create table if not exists nfe_eventos (
  id          uuid primary key default gen_random_uuid(),
  nota_id     uuid references notas_fiscais(id),
  tipo        text not null check (tipo in ('cancelamento','cce','inutilizacao')),
  seq         smallint not null default 1,
  texto       text,
  ambiente    smallint,
  serie       smallint,
  numero_ini  integer,
  numero_fim  integer,
  xml         text,
  protocolo   text,
  cstat       text,
  motivo      text,
  lancado_por text,
  criado_em   timestamptz not null default now()
);

-- certificado A1 cifrado (AES-256-GCM; a chave fica só no servidor do Vercel). Ninguém lê pelo app: RLS sem política.
create table if not exists nfe_certificado (
  id            int primary key default 1 check (id = 1),
  pfx_cifrado   text not null,
  senha_cifrada text not null,
  titular       text,
  cnpj          text,
  valido_de     timestamptz,
  valido_ate    timestamptz,
  enviado_por   text,
  enviado_em    timestamptz not null default now()
);

-- reserva o próximo número (só o servidor chama)
create or replace function nfe_reserva_numero(p_ambiente smallint) returns table(serie smallint, numero integer)
language plpgsql security definer set search_path = public as $$
begin
  if p_ambiente = 1 then
    return query update nfe_config set proximo_numero = proximo_numero + 1, atualizado_em = now() where id = 1
      returning nfe_config.serie, nfe_config.proximo_numero - 1;
  else
    return query update nfe_config set proximo_numero_homolog = proximo_numero_homolog + 1, atualizado_em = now() where id = 1
      returning nfe_config.serie, nfe_config.proximo_numero_homolog - 1;
  end if;
end $$;
revoke all on function nfe_reserva_numero(smallint) from public, anon, authenticated;

alter table nfe_config enable row level security;
alter table produtos_fiscais enable row level security;
alter table notas_fiscais enable row level security;
alter table nfe_eventos enable row level security;
alter table nfe_certificado enable row level security;
drop policy if exists "nfe_config_ler" on nfe_config;
create policy "nfe_config_ler" on nfe_config for select to authenticated using (eh_gestor());
drop policy if exists "nfe_config_admin" on nfe_config;
create policy "nfe_config_admin" on nfe_config for update to authenticated using (eh_admin()) with check (eh_admin());
drop policy if exists "produtos_fiscais_ler" on produtos_fiscais;
create policy "produtos_fiscais_ler" on produtos_fiscais for select to authenticated using (eh_gestor());
drop policy if exists "produtos_fiscais_gestor" on produtos_fiscais;
create policy "produtos_fiscais_gestor" on produtos_fiscais for all to authenticated using (eh_gestor()) with check (eh_gestor());
drop policy if exists "notas_fiscais_ler" on notas_fiscais;
create policy "notas_fiscais_ler" on notas_fiscais for select to authenticated using (eh_gestor());
drop policy if exists "nfe_eventos_ler" on nfe_eventos;
create policy "nfe_eventos_ler" on nfe_eventos for select to authenticated using (eh_gestor());

drop trigger if exists auditoria_notas_fiscais on notas_fiscais;
create trigger auditoria_notas_fiscais after update or delete on notas_fiscais for each row execute function registra_auditoria();
drop trigger if exists auditoria_nfe_config on nfe_config;
create trigger auditoria_nfe_config after update or delete on nfe_config for each row execute function registra_auditoria();

-- O servidor de NF-e age com o login de quem emite (não usa a chave de serviço): gestor/admin gravam notas e eventos;
-- só o admin cadastra o certificado (que é guardado cifrado — sem a chave do servidor o conteúdo não serve para nada).
drop policy if exists "notas_fiscais_gestor_ins" on notas_fiscais;
create policy "notas_fiscais_gestor_ins" on notas_fiscais for insert to authenticated with check (eh_gestor());
drop policy if exists "notas_fiscais_gestor_upd" on notas_fiscais;
create policy "notas_fiscais_gestor_upd" on notas_fiscais for update to authenticated using (eh_gestor()) with check (eh_gestor());
drop policy if exists "nfe_eventos_gestor_ins" on nfe_eventos;
create policy "nfe_eventos_gestor_ins" on nfe_eventos for insert to authenticated with check (eh_gestor());
drop policy if exists "nfe_certificado_ler" on nfe_certificado;
create policy "nfe_certificado_ler" on nfe_certificado for select to authenticated using (eh_gestor());
drop policy if exists "nfe_certificado_admin" on nfe_certificado;
create policy "nfe_certificado_admin" on nfe_certificado for all to authenticated using (eh_admin()) with check (eh_admin());
create or replace function nfe_reserva_numero(p_ambiente smallint) returns table(serie smallint, numero integer)
language plpgsql security definer set search_path = public as $$
begin
  if not eh_gestor() then raise exception 'só gestor emite nota fiscal'; end if;
  if p_ambiente = 1 then
    return query update nfe_config set proximo_numero = proximo_numero + 1, atualizado_em = now() where id = 1
      returning nfe_config.serie, nfe_config.proximo_numero - 1;
  else
    return query update nfe_config set proximo_numero_homolog = proximo_numero_homolog + 1, atualizado_em = now() where id = 1
      returning nfe_config.serie, nfe_config.proximo_numero_homolog - 1;
  end if;
end $$;
revoke all on function nfe_reserva_numero(smallint) from public, anon;
grant execute on function nfe_reserva_numero(smallint) to authenticated;

-- Reforma tributária (IBS/CBS) e ajustes pelo XML da NF 48 (01/12/2026): PIS/COFINS CST 01 com alíquota zero; IBS/CBS CST 000,
-- cClassTrib 000001, alíquotas de teste de 2026 (IBS UF 0,1%, IBS município 0%, CBS 0,9%) em nfe_config.padroes; pagamento 01; indPres 0.
alter table produtos_fiscais add column if not exists cst_ibscbs text not null default '000';
alter table produtos_fiscais add column if not exists cclass_trib text not null default '000001';
update produtos_fiscais set pis_cst = '01', cofins_cst = '01',
  observacao = 'Como na NF 48 (série 2, XML): NCM 03061710, CST ICMS 000, CFOP 5101, ICMS 19%, PIS/COFINS CST 01 alíquota zero, IBS/CBS CST 000 cClassTrib 000001.'
  where codigo = 'I0119' and pis_cst = '06';
update nfe_config set padroes = padroes || '{"forma_pagamento":"01","ind_pres":0,"ibscbs":true,"p_ibs_uf":0.1,"p_ibs_mun":0,"p_cbs":0.9}'::jsonb
  where id = 1 and not (padroes ? 'ibscbs');
-- resultado do último "Testar conexão com a SEFAZ" (para conferir de fora sem acesso ao log do Vercel)
alter table nfe_config add column if not exists ultimo_teste jsonb;

-- Pedido de venda (01/12/2026): cada previsão de despesca tem um número de pedido sequencial (PDF gerado pelo servidor, ação "pedido")
alter table previsoes_despesca add column if not exists numero integer generated by default as identity;

-- =====================================================================
-- Recebimento de mercadoria (01/12/2026, pedido do Antônio): a ração chega na fazenda; quem recebe (campo, no coletor) ou o escritório
-- lança a entrada no estoque com fornecedor, nº da NF e foto da nota. Quando a nota aparece no Apresenta.me, o escritório a liga ao
-- recebimento (valor → preço médio), sem lançar a quantidade de novo.
alter table estoque_movimentos add column if not exists nf_numero text;
alter table estoque_movimentos add column if not exists fornecedor text;
alter table estoque_movimentos add column if not exists foto_path text;          -- arquivo no Storage (bucket recebimentos)
alter table estoque_movimentos add column if not exists origem text;             -- recebimento (lançado no app) | nota (criado ao classificar a nota)
update estoque_movimentos set origem = 'nota' where origem is null and apresentame_id is not null;
-- o campo pode lançar recebimento (entrada sem nota/valor); ligar a nota e corrigir continua com o gestor
drop policy if exists "estoque_campo_recebe" on estoque_movimentos;
create policy "estoque_campo_recebe" on estoque_movimentos for insert to authenticated
  with check (tipo = 'entrada' and apresentame_id is null and valor is null);

-- fotos das notas recebidas (privado): todos os logados enviam; só gestor/admin veem
insert into storage.buckets (id, name, public) values ('recebimentos', 'recebimentos', false) on conflict (id) do nothing;
drop policy if exists "recebimentos_enviar" on storage.objects;
create policy "recebimentos_enviar" on storage.objects for insert to authenticated with check (bucket_id = 'recebimentos');
drop policy if exists "recebimentos_ver" on storage.objects;
create policy "recebimentos_ver" on storage.objects for select to authenticated using (bucket_id = 'recebimentos' and eh_gestor());
-- um recebimento (uma nota) pode ter vários itens: todos com o mesmo recebimento_id, NF, fornecedor e foto
alter table estoque_movimentos add column if not exists recebimento_id uuid;

-- =====================================================================
-- Custo médio MÓVEL por data (02/12/2026, decidido com o Antônio). Substitui o preço médio único e retroativo.
-- Por produto, em ordem de data: entrada com valor → soma quantidade e valor e recalcula a média; consumo → sai à média
-- vigente no dia; recebimento ainda sem nota → entra à média vigente (não muda a média) até a nota ser ligada; quando a nota é
-- ligada, o recebimento passa a valer pelo valor dela NA DATA EM QUE CHEGOU, e o recálculo só afeta o que veio depois.
-- Saldo inicial (Meu Pescado) = custo_inicial; consumos anteriores a ele (histórico, consumo_anterior) usam esse preço.
-- Histórico/consumo_anterior/ração fora_estoque não mexem no saldo (o saldo inicial já os descontou). Ajuste negativo
-- (perda de contagem) sai à média do dia e vai para o rateio; ajuste positivo entra à média do dia.
create or replace function custo_estoque_movel()
returns table (produto_id uuid, data date, tipo text, ciclo_id uuid, ref_id text, quantidade numeric, custo_unit numeric, conta_custo boolean)
language plpgsql stable security invoker set search_path = public as $$
declare
  p record; e record;
  q numeric; v numeric; qnp numeric; med numeric;
begin
  for p in select id, custo_inicial from produtos loop
    q := 0; v := 0; qnp := 0; med := p.custo_inicial;
    for e in
      select * from (
        select m.data, case when m.documento = 'Saldo inicial' then 0 when m.quantidade > 0 then 1 else 3 end ord, null::time hora, m.criado_em,
               case when m.documento = 'Saldo inicial' then 'saldo_inicial' when m.tipo = 'entrada' then 'entrada' else 'ajuste' end tp,
               null::uuid cid, m.id::text rid, m.quantidade qt, m.valor vl, true baixa, false conta
        from estoque_movimentos m where m.produto_id = p.id
        union all select r.data, 2, r.hora, r.criado_em, 'racao', r.ciclo_id, r.id::text, r.kg, null, not r.fora_estoque, true from racao r where r.produto_id = p.id
        union all select b.data, 2, b.hora, b.criado_em, 'bandeja', b.ciclo_id, b.id::text, b.kg_bandejas, null, true, true from bandeja_colocacoes b where b.produto_id = p.id
        union all select a.data, 2, a.hora, a.criado_em, 'insumo', a.ciclo_id, a.id::text, a.quantidade, null, true, true from aplicacoes_insumos a where a.produto_id = p.id
        union all select coalesce(c.data_ref, '1900-01-01'), 2, null, c.criado_em, 'consumo_anterior', c.ciclo_id, c.id::text, c.quantidade, null, false, true from consumo_anterior c where c.produto_id = p.id
        union all select o.data, 2, o.hora, o.criado_em, 'povoamento', o.ciclo_id, o.id::text, o.pl_quantidade, null, true, o.preco_milheiro is null from povoamentos o where o.produto_id = p.id
      ) x order by x.data, x.ord, x.hora nulls first, x.criado_em
    loop
      if e.ord = 0 then                                   -- saldo inicial
        if p.custo_inicial is not null then q := q + e.qt; v := v + e.qt * p.custo_inicial; else qnp := qnp + e.qt; end if;
        if q > 0 then med := v / q; end if;
        return query select p.id, e.data, e.tp, e.cid, e.rid, e.qt, p.custo_inicial, false;
      elsif e.ord = 1 then                                -- entrada / ajuste positivo
        if e.vl is not null then q := q + e.qt; v := v + e.vl; med := v / q;
        elsif med is not null then q := q + e.qt; v := v + e.qt * med;
        else qnp := qnp + e.qt; end if;
        return query select p.id, e.data, e.tp, e.cid, e.rid, e.qt, case when e.vl is not null then e.vl / e.qt else med end, false;
      else                                                -- consumo (2) ou perda de contagem (3)
        return query select p.id, e.data, e.tp, e.cid, e.rid, abs(e.qt), med, e.conta;
        if e.baixa then
          if med is not null and q > 0 then
            q := q - abs(e.qt); v := v - abs(e.qt) * med;
            if q <= 0 then qnp := greatest(qnp + q, 0); q := 0; v := 0; end if;
          else qnp := greatest(qnp - abs(e.qt), 0); end if;
        end if;
      end if;
    end loop;
    return query select p.id, current_date, 'saldo'::text, null::uuid, null::text, q + qnp, med, false;
  end loop;
end $$;
grant execute on function custo_estoque_movel() to authenticated;

-- preço médio ATUAL (o da última movimentação) — Estoque e notas; mesmas colunas de antes
create or replace view vw_preco_medio with (security_invoker = true) as
select p.id as produto_id, p.nome, p.categoria, p.unidade, p.custo_inicial,
  coalesce(si.q, 0) as qtd_inicial, coalesce(e.q, 0) as qtd_notas, coalesce(e.v, 0) as valor_notas,
  s.custo_unit as preco_medio
from produtos p
left join (select produto_id, sum(quantidade) q from estoque_movimentos where tipo = 'ajuste' and documento = 'Saldo inicial' group by produto_id) si on si.produto_id = p.id
left join (select produto_id, sum(quantidade) q, sum(valor) v from estoque_movimentos where tipo = 'entrada' and valor is not null group by produto_id) e on e.produto_id = p.id
left join (select * from custo_estoque_movel() where tipo = 'saldo') s on s.produto_id = p.id;

-- rateio: perdas de contagem a preço médio do dia da contagem
create or replace view vw_custo_rateio with (security_invoker = true) as
with itens as (
  select apresentame_id::text as item, data_ref, valor, provisoria from vw_notas_rateio
  union all
  select m.ref_id, m.data, m.quantidade * m.custo_unit, false
  from custo_estoque_movel() m join estoque_movimentos em on em.id::text = m.ref_id
  where m.tipo = 'ajuste' and em.quantidade < 0 and m.custo_unit is not null
), abertos as (
  select i.item, i.valor, i.provisoria, c.id as ciclo_id, v.area_ha, sum(v.area_ha) over (partition by i.item) as area_total
  from itens i
  join ciclos c on c.status <> 'cancelado' and c.data_inicio <= i.data_ref and (c.data_fim is null or c.data_fim >= i.data_ref)
  join viveiros v on v.id = c.viveiro_id
)
select ciclo_id, sum(valor * area_ha / area_total) as rateio,
       sum(case when provisoria then valor * area_ha / area_total else 0 end) as rateio_provisorio
from abertos group by ciclo_id;

-- custo por ciclo com o custo móvel; custo_provisorio = há recebimento sem nota (de produto que o ciclo usou depois da chegada)
create or replace view vw_custo_ciclo with (security_invoker = true) as
with mov as (select * from custo_estoque_movel() where ciclo_id is not null),
pend as (   -- recebimentos/entradas sem valor (aguardando nota)
  select em.produto_id, em.data from estoque_movimentos em where em.tipo = 'entrada' and em.valor is null
),
prov as (
  select m.ciclo_id, string_agg(distinct pr.nome, ', ') as produtos
  from mov m join pend on pend.produto_id = m.produto_id and pend.data <= m.data and m.conta_custo
  join produtos pr on pr.id = m.produto_id group by m.ciclo_id
)
select c.id as ciclo_id, c.codigo, v.codigo as viveiro, c.status,
  coalesce(m.racao, 0) as racao, coalesce(m.insumos, 0) as insumos,
  coalesce(m.pl, 0) + coalesce(pl.com_preco, 0)
    + coalesce(pl.sem_produto, 0) * (select (valor #>> '{}')::numeric from configuracoes where chave = 'preco_pl_milheiro') / 1000 as pos_larva,
  coalesce(r.rateio, 0) as comum, coalesce(r.rateio_provisorio, 0) as comum_provisorio,
  coalesce(d.direto, 0) as direto,
  coalesce(m.sem_preco, 0) as qtd_sem_preco,
  m.sem_preco_produtos,
  (pv.ciclo_id is not null) as custo_provisorio,
  pv.produtos as aguardando_nota
from ciclos c join viveiros v on v.id = c.viveiro_id
left join (
  select mv.ciclo_id,
    sum(case when pr.categoria = 'racao' then mv.quantidade * mv.custo_unit end) as racao,
    sum(case when pr.categoria not in ('racao','pos_larva') then mv.quantidade * mv.custo_unit end) as insumos,
    sum(case when pr.categoria = 'pos_larva' then mv.quantidade * mv.custo_unit end) as pl,
    sum(case when mv.custo_unit is null then mv.quantidade end) as sem_preco,
    string_agg(distinct case when mv.custo_unit is null then pr.nome end, ', ') as sem_preco_produtos
  from mov mv join produtos pr on pr.id = mv.produto_id where mv.conta_custo group by mv.ciclo_id
) m on m.ciclo_id = c.id
left join (select ciclo_id,
             sum(case when preco_milheiro is not null then pl_quantidade * preco_milheiro / 1000 end) com_preco,
             sum(case when produto_id is null and preco_milheiro is null then pl_quantidade end) sem_produto
           from povoamentos group by ciclo_id) pl on pl.ciclo_id = c.id
left join vw_custo_rateio r on r.ciclo_id = c.id
left join prov pv on pv.ciclo_id = c.id
left join (select d.ciclo_id, sum(f.valor) direto from financeiro_destino d join financeiro_lancamentos f on f.apresentame_id = d.apresentame_id
           where d.destino = 'ciclo' group by d.ciclo_id) d on d.ciclo_id = c.id;

-- Histórico financeiro por ciclo (03/12/2026): além do Meu Pescado (vendas_historico), os ciclos encerrados neste sistema —
-- faturamento = NF-e autorizadas (produção) das despescas (sem nota: preço da previsão × kg), custo = vw_custo_ciclo,
-- resultado = faturamento − impostos (% configurado) − custo. Mesmas colunas de antes.
create or replace view vw_ciclo_financeiro_historico with (security_invoker = true) as
select d.ciclo_id, sum(h.faturamento) as faturamento, sum(h.custo) as custo, sum(h.resultado) as resultado,
       string_agg(distinct cl.nome, ', ') as clientes, string_agg(distinct h.nota_fiscal, ', ') as notas, min(h.origem) as origem
from vendas_historico h join despescas d on d.id = h.despesca_id left join clientes cl on cl.id = h.cliente_id
group by d.ciclo_id
union all
select v.ciclo_id, v.faturamento, cc.racao + cc.insumos + cc.pos_larva + cc.comum + cc.direto,
       v.faturamento * (1 - coalesce((select (valor ->> 'pct')::numeric from configuracoes where chave = 'imposto_venda'), 0) / 100)
         - (cc.racao + cc.insumos + cc.pos_larva + cc.comum + cc.direto),
       v.clientes, v.notas, 'Sistema'
from (
  select d.ciclo_id,
         sum(coalesce(nf.valor, coalesce(d.preco_kg, p.preco_kg_prev) * d.biomassa_kg)) as faturamento,
         string_agg(distinct coalesce(nf.cliente, cl.nome), ', ') as clientes,
         string_agg(distinct nf.numeros, ', ') as notas
  from despescas d
  left join (select despesca_id, sum(valor_total) valor, string_agg(numero::text, ', ') numeros, min(destinatario ->> 'nome') cliente
             from notas_fiscais where status = 'autorizada' and ambiente = 1 group by despesca_id) nf on nf.despesca_id = d.id
  left join previsoes_despesca p on p.id = d.previsao_id
  left join clientes cl on cl.id = p.cliente_id
  where not exists (select 1 from vendas_historico h where h.despesca_id = d.id)
  group by d.ciclo_id
) v join vw_custo_ciclo cc on cc.ciclo_id = v.ciclo_id and cc.status = 'encerrado';

-- 09/12/2026: vencimento na previsão (vai para a nota) e ligação da nota com o contas a receber do Apresenta.me
alter table previsoes_despesca add column if not exists vencimento date;
alter table notas_fiscais add column if not exists apresentame_id bigint;
alter table notas_fiscais add column if not exists apresentame_em timestamptz;
alter table notas_fiscais add column if not exists apresentame_por text;
insert into configuracoes (chave, valor) values ('apresentame_receita', '{"conta_id": null, "forma": "ticket"}'::jsonb) on conflict (chave) do nothing;
-- arquivos das notas (DANFE/XML) para anexar no Apresenta.me: privado, só o servidor (service role) grava e gera link temporário
insert into storage.buckets (id, name, public) values ('notas', 'notas', false) on conflict (id) do nothing;

-- ============================================================================================
-- Rateio por PERÍODO (10/12/2026, pedido do Antônio: "editar o período dentro de cada despesa; traz de tanto a tanto
-- automaticamente e depois pode editar"). Cada despesa comum é dividida por hectare × dia entre os ciclos abertos no período.
-- Padrão: o mês da competência (sem competência, o mês da data). O gestor pode mudar o período (ex.: imposto de out pago em nov,
-- seguro anual, ITR do ano). Perdas de estoque continuam na data da contagem.
-- ============================================================================================
create table if not exists financeiro_periodo (
  apresentame_id bigint primary key,
  inicio date not null,
  fim    date not null,
  definido_por text,
  alterado_em timestamptz not null default now(),
  check (fim >= inicio)
);
alter table financeiro_periodo enable row level security;
drop policy if exists "financeiro_periodo_gestor" on financeiro_periodo;
create policy "financeiro_periodo_gestor" on financeiro_periodo for all to authenticated using (eh_gestor()) with check (eh_gestor());

create or replace view vw_notas_rateio with (security_invoker = true) as
select f.apresentame_id, coalesce(f.competencia, f.data) as data_ref, f.valor, f.plano_id, f.plano_nome, f.pessoa_nome, f.descricao,
  (d.destino is null and f.plano_id in (15368, 16636, 16938)) as provisoria,
  coalesce(p.inicio, date_trunc('month', coalesce(f.competencia, f.data))::date) as periodo_ini,
  coalesce(p.fim, (date_trunc('month', coalesce(f.competencia, f.data)) + interval '1 month - 1 day')::date) as periodo_fim,
  (p.apresentame_id is not null) as periodo_editado
from financeiro_lancamentos f
left join financeiro_destino d on d.apresentame_id = f.apresentame_id
left join financeiro_periodo p on p.apresentame_id = f.apresentame_id
where f.tipo = 'debit' and coalesce(f.centro_custo_id, 0) <> 1829
  and coalesce(d.destino, 'rateio') = 'rateio'
  and not exists (select 1 from estoque_movimentos m where m.apresentame_id = f.apresentame_id);

-- peso de cada ciclo = área × dias em que o ciclo esteve aberto dentro do período (ciclo aberto conta até o fim do período)
create or replace view vw_custo_rateio with (security_invoker = true) as
with itens as (
  select apresentame_id::text as item, periodo_ini as ini, periodo_fim as fim, valor, provisoria from vw_notas_rateio
  union all
  select m.ref_id, m.data, m.data, m.quantidade * m.custo_unit, false
  from custo_estoque_movel() m join estoque_movimentos em on em.id::text = m.ref_id
  where m.tipo = 'ajuste' and em.quantidade < 0 and m.custo_unit is not null
), pesos as (
  select i.item, i.valor, i.provisoria, c.id as ciclo_id,
    v.area_ha * (least(coalesce(c.data_fim, i.fim), i.fim) - greatest(c.data_inicio, i.ini) + 1) as peso
  from itens i
  join ciclos c on c.status <> 'cancelado' and c.data_inicio <= i.fim and coalesce(c.data_fim, i.fim) >= i.ini
  join viveiros v on v.id = c.viveiro_id
), partes as (
  select ciclo_id, provisoria, valor * peso / nullif(sum(peso) over (partition by item), 0) as parte from pesos
)
select ciclo_id, sum(parte) as rateio, sum(case when provisoria then parte else 0 end) as rateio_provisorio
from partes group by ciclo_id;

-- quanto de cada despesa foi para cada ciclo (tela de notas e conferência)
create or replace view vw_rateio_por_nota with (security_invoker = true) as
with pesos as (
  select n.apresentame_id, n.valor, c.id as ciclo_id, c.codigo,
    v.area_ha * (least(coalesce(c.data_fim, n.periodo_fim), n.periodo_fim) - greatest(c.data_inicio, n.periodo_ini) + 1) as peso
  from vw_notas_rateio n
  join ciclos c on c.status <> 'cancelado' and c.data_inicio <= n.periodo_fim and coalesce(c.data_fim, n.periodo_fim) >= n.periodo_ini
  join viveiros v on v.id = c.viveiro_id
)
select apresentame_id, ciclo_id, codigo, round(valor * peso / nullif(sum(peso) over (partition by apresentame_id), 0), 2) as valor
from pesos;

-- ============================================================================================
-- Impostos da venda por nota (10/12/2026, pedido do Antônio: imposto real em vez de % fixo; "tem que incluir o INSS sobre faturamento").
-- Guias de imposto do Apresenta.me são classificadas como destino 'imposto' (tipo + parte que é da venda; o resto da guia — ex.: INSS da
-- folha — continua no rateio). O período da guia (padrão: mês anterior à competência) diz de que vendas ela é: o valor é dividido entre as
-- vendas do período, proporcional ao valor. Onde não há guia do tipo, vale a estimativa por imposto (configuracoes.imposto_venda.componentes).
-- ============================================================================================
alter table financeiro_destino drop constraint if exists financeiro_destino_destino_check;
alter table financeiro_destino add constraint financeiro_destino_destino_check
  check (destino in ('estoque','ja_no_estoque','ciclo','rateio','ignorar','imposto'));
alter table financeiro_destino add column if not exists imposto_tipo text
  check (imposto_tipo in ('pis','cofins','icms','fecoep','irpj','csll','inss','outro'));
alter table financeiro_destino add column if not exists valor_imposto numeric(14,2);
alter table financeiro_destino drop constraint if exists financeiro_destino_imposto_check;
alter table financeiro_destino add constraint financeiro_destino_imposto_check check (destino <> 'imposto' or imposto_tipo is not null);

-- estimativa por imposto (% da venda); pct = soma (usado nas telas que só precisam do total)
update configuracoes set valor = jsonb_build_object('pct', 9.56, 'componentes',
  jsonb_build_object('pis', 0.65, 'cofins', 3.00, 'icms', 1.38, 'fecoep', 0.20, 'irpj', 1.20, 'csll', 1.08, 'inss', 2.05))
where chave = 'imposto_venda' and not (valor ? 'componentes');

-- período: despesa comum = mês da competência; guia de imposto = mês anterior à competência (paga no mês seguinte ao das vendas)
create or replace view vw_notas_rateio with (security_invoker = true) as
select f.apresentame_id, coalesce(f.competencia, f.data) as data_ref,
  (case when d.destino = 'imposto' then f.valor - coalesce(d.valor_imposto, f.valor) else f.valor end)::numeric(14,2) as valor,
  f.plano_id, f.plano_nome, f.pessoa_nome, f.descricao,
  (d.destino is null and f.plano_id in (15368, 16636, 16938)) as provisoria,
  coalesce(p.inicio, date_trunc('month', coalesce(f.competencia, f.data) - case when d.destino = 'imposto' then interval '1 month' else interval '0' end)::date) as periodo_ini,
  coalesce(p.fim, (date_trunc('month', coalesce(f.competencia, f.data) - case when d.destino = 'imposto' then interval '1 month' else interval '0' end) + interval '1 month - 1 day')::date) as periodo_fim,
  (p.apresentame_id is not null) as periodo_editado
from financeiro_lancamentos f
left join financeiro_destino d on d.apresentame_id = f.apresentame_id
left join financeiro_periodo p on p.apresentame_id = f.apresentame_id
where f.tipo = 'debit' and coalesce(f.centro_custo_id, 0) <> 1829
  and (coalesce(d.destino, 'rateio') = 'rateio' or (d.destino = 'imposto' and f.valor - coalesce(d.valor_imposto, f.valor) > 0))
  and not exists (select 1 from estoque_movimentos m where m.apresentame_id = f.apresentame_id);

-- todas as vendas (base da divisão das guias): NF-e autorizadas em produção, vendas do Meu Pescado e despescas sem nota (previsão)
create or replace view vw_vendas with (security_invoker = true) as
select 'nf:' || n.id as venda_id, d.ciclo_id, (n.emitida_em at time zone 'America/Sao_Paulo')::date as data, n.valor_total as valor,
  'NF ' || n.numero as descricao, 'nf' as origem
from notas_fiscais n left join despescas d on d.id = n.despesca_id
where n.status = 'autorizada' and n.ambiente = 1
union all
select 'hist:' || h.id, d.ciclo_id, d.data, h.faturamento, coalesce(h.nota_fiscal, 'sem NF') || ' (Meu Pescado)', 'meu_pescado'
from vendas_historico h join despescas d on d.id = h.despesca_id
where h.faturamento > 0
union all
select 'prev:' || d.id, d.ciclo_id, d.data, coalesce(d.preco_kg, p.preco_kg_prev) * d.biomassa_kg, 'despesca sem nota (previsão)', 'previsao'
from despescas d left join previsoes_despesca p on p.id = d.previsao_id
where coalesce(d.preco_kg, p.preco_kg_prev) > 0
  and not exists (select 1 from notas_fiscais n where n.despesca_id = d.id and n.status = 'autorizada' and n.ambiente = 1)
  and not exists (select 1 from vendas_historico h where h.despesca_id = d.id);

-- guias de imposto classificadas, com o período das vendas a que se referem
create or replace view vw_imposto_guias with (security_invoker = true) as
select f.apresentame_id, d.imposto_tipo as tipo, coalesce(d.valor_imposto, f.valor) as valor, f.descricao, coalesce(f.competencia, f.data) as data_ref,
  coalesce(p.inicio, date_trunc('month', coalesce(f.competencia, f.data) - interval '1 month')::date) as ini,
  coalesce(p.fim, (date_trunc('month', coalesce(f.competencia, f.data) - interval '1 month') + interval '1 month - 1 day')::date) as fim
from financeiro_destino d
join financeiro_lancamentos f on f.apresentame_id = d.apresentame_id
left join financeiro_periodo p on p.apresentame_id = d.apresentame_id
where d.destino = 'imposto';

-- imposto de cada venda, por tipo: real (guia do período) ou estimado (% configurado)
create or replace view vw_imposto_venda with (security_invoker = true) as
with cfg as (
  select c.key as tipo, c.value::numeric as pct
  from configuracoes, jsonb_each_text(coalesce(valor -> 'componentes', '{}'::jsonb)) c where chave = 'imposto_venda'
), base as (
  select g.*, (select sum(v.valor) from vw_vendas v where v.data between g.ini and g.fim) as vendas_periodo from vw_imposto_guias g
), reais as (
  select v.venda_id, g.tipo, sum(g.valor * v.valor / nullif(g.vendas_periodo, 0)) as valor
  from vw_vendas v join base g on v.data between g.ini and g.fim group by v.venda_id, g.tipo
), tipos as (select tipo from cfg union select distinct tipo from vw_imposto_guias)
select v.venda_id, v.ciclo_id, v.data, v.valor as venda, v.descricao, t.tipo, (r.valor is not null) as real,
  round(coalesce(r.valor, v.valor * coalesce(c.pct, 0) / 100), 2) as imposto
from vw_vendas v cross join tipos t
left join reais r on r.venda_id = v.venda_id and r.tipo = t.tipo
left join cfg c on c.tipo = t.tipo;

create or replace view vw_imposto_ciclo with (security_invoker = true) as
select ciclo_id, sum(imposto) as imposto, sum(imposto) filter (where real) as imposto_real, sum(imposto) filter (where not real) as imposto_estimado,
  string_agg(distinct tipo, ', ') filter (where real) as tipos_reais
from vw_imposto_venda where ciclo_id is not null group by ciclo_id;

-- histórico: ciclos do sistema usam o imposto por nota (real ou estimado por tipo)
create or replace view vw_ciclo_financeiro_historico with (security_invoker = true) as
select d.ciclo_id, sum(h.faturamento) as faturamento, sum(h.custo) as custo, sum(h.resultado) as resultado,
  string_agg(distinct cl.nome, ', ') as clientes, string_agg(distinct h.nota_fiscal, ', ') as notas, min(h.origem) as origem
from vendas_historico h join despescas d on d.id = h.despesca_id left join clientes cl on cl.id = h.cliente_id
group by d.ciclo_id
union all
select v.ciclo_id, v.faturamento, cc.racao + cc.insumos + cc.pos_larva + cc.comum + cc.direto as custo,
  v.faturamento - coalesce(ic.imposto, v.faturamento * coalesce((select (valor ->> 'pct')::numeric from configuracoes where chave = 'imposto_venda'), 0) / 100)
    - (cc.racao + cc.insumos + cc.pos_larva + cc.comum + cc.direto) as resultado,
  v.clientes, v.notas, 'Sistema' as origem
from (
  select d.ciclo_id, sum(coalesce(nf.valor, coalesce(d.preco_kg, p.preco_kg_prev) * d.biomassa_kg)) as faturamento,
    string_agg(distinct coalesce(nf.cliente, cl.nome), ', ') as clientes, string_agg(distinct nf.numeros, ', ') as notas
  from despescas d
  left join (select despesca_id, sum(valor_total) as valor, string_agg(numero::text, ', ') as numeros, min(destinatario ->> 'nome') as cliente
             from notas_fiscais where status = 'autorizada' and ambiente = 1 group by despesca_id) nf on nf.despesca_id = d.id
  left join previsoes_despesca p on p.id = d.previsao_id
  left join clientes cl on cl.id = p.cliente_id
  where not exists (select 1 from vendas_historico h where h.despesca_id = d.id)
  group by d.ciclo_id
) v
join vw_custo_ciclo cc on cc.ciclo_id = v.ciclo_id and cc.status = 'encerrado'
left join vw_imposto_ciclo ic on ic.ciclo_id = v.ciclo_id;

-- ==================== NF-e recebidas (22/12/2026, pedido do Antônio) ====================
-- Notas emitidas contra o CNPJ da empresa, buscadas na SEFAZ (Distribuição DF-e do Ambiente Nacional) com o certificado A1.
-- A SEFAZ manda primeiro o resumo (resNFe); o XML completo (procNFe) vem depois da "ciência da operação" (evento 210210).
create table if not exists nfe_recebidas (
  chave           text primary key check (chave ~ '^\d{44}$'),
  nsu             bigint,
  emit_cnpj       text,
  emit_nome       text,
  emit_ie         text,
  numero          integer generated always as (substr(chave, 26, 9)::integer) stored,
  serie           integer generated always as (substr(chave, 23, 3)::integer) stored,
  emissao         timestamptz,
  valor           numeric(14,2),
  tipo_nf         smallint,                       -- 0 entrada, 1 saída (do ponto de vista do emitente)
  situacao        text not null default 'autorizada' check (situacao in ('autorizada','denegada','cancelada')),
  protocolo       text,
  natureza        text,
  xml             text,                           -- procNFe completo (depois da ciência)
  itens           jsonb,                          -- [{codigo, descricao, ncm, cfop, unidade, quantidade, valor_unit, valor}]
  manifestacao    text check (manifestacao in ('ciencia','confirmada','desconhecida','nao_realizada')),
  manifestado_em  timestamptz,
  manifestado_por text,
  manifest_motivo text,
  observacao      text,
  recebida_em     timestamptz not null default now(),
  atualizado_em   timestamptz not null default now()
);
create index if not exists ix_nfe_receb_emissao on nfe_recebidas(emissao desc);

-- controle da consulta (a SEFAZ bloqueia quem consulta de novo em menos de 1 hora quando não há documento novo)
create table if not exists nfe_dist (
  id             integer primary key default 1 check (id = 1),
  ult_nsu        bigint not null default 0,
  max_nsu        bigint,
  consultado_em  timestamptz,
  proxima_em     timestamptz,
  cstat          text,
  motivo         text,
  novas          integer,
  consultado_por text
);
insert into nfe_dist (id) values (1) on conflict do nothing;

alter table nfe_recebidas enable row level security;
alter table nfe_dist enable row level security;
drop policy if exists nfe_receb_gestor on nfe_recebidas;
create policy nfe_receb_gestor on nfe_recebidas for select using (eh_gestor());
drop policy if exists nfe_receb_gestor_ins on nfe_recebidas;
create policy nfe_receb_gestor_ins on nfe_recebidas for insert with check (eh_gestor());
drop policy if exists nfe_receb_gestor_upd on nfe_recebidas;
create policy nfe_receb_gestor_upd on nfe_recebidas for update using (eh_gestor()) with check (eh_gestor());
drop policy if exists nfe_receb_admin_del on nfe_recebidas;
create policy nfe_receb_admin_del on nfe_recebidas for delete using (eh_admin());
drop policy if exists nfe_dist_gestor on nfe_dist;
create policy nfe_dist_gestor on nfe_dist for select using (eh_gestor());
drop policy if exists nfe_dist_gestor_upd on nfe_dist;
create policy nfe_dist_gestor_upd on nfe_dist for update using (eh_gestor()) with check (eh_gestor());

-- notas recebidas com a conferência: lançada no Apresenta.me (pela chave nas observações, senão fornecedor + valor) e recebimento no estoque (nº da NF)
create or replace view vw_nfe_recebidas with (security_invoker = true) as
-- conferência com o Apresenta.me (22/12/2026): pela chave nas observações — só os 34 primeiros dígitos (UF, mês, CNPJ, modelo, série, nº),
-- porque o Sistema de Vistos às vezes grava a chave com dígitos a mais na frente —, ou pelo fornecedor (CNPJ do cadastro ou 1ª palavra do nome)
-- com o mesmo valor entre −45 e +90 dias da emissão
select r.chave, r.nsu, r.emit_cnpj, r.emit_nome, r.emit_ie, r.numero, r.serie, r.emissao, r.valor, r.tipo_nf, r.situacao, r.protocolo, r.natureza,
  r.xml is not null as completa, r.itens, r.manifestacao, r.manifestado_em, r.manifestado_por, r.manifest_motivo, r.observacao, r.recebida_em,
  ap.apresentame_id, ap.plano_nome as apresentame_plano, ap.como as apresentame_como,
  rc.recebimentos
from nfe_recebidas r
left join lateral (
  select f.apresentame_id, f.plano_nome, case when f.observacoes like '%' || left(r.chave, 34) || '%' then 'chave' else 'fornecedor e valor' end as como
  from financeiro_lancamentos f
  left join fornecedores fo on fo.apresentame_person_id = f.pessoa_id
  where f.tipo = 'debit' and (f.observacoes like '%' || left(r.chave, 34) || '%'
     or ((regexp_replace(coalesce(fo.documento, ''), '\D', '', 'g') = r.emit_cnpj
          or (length(split_part(lower(r.emit_nome), ' ', 1)) >= 4 and lower(f.pessoa_nome) like split_part(lower(r.emit_nome), ' ', 1) || '%'))
         and abs(f.valor - r.valor) < 0.02
         and coalesce(f.competencia, f.data) between r.emissao::date - 45 and r.emissao::date + 90))
  order by (f.observacoes like '%' || left(r.chave, 34) || '%') desc, abs(coalesce(f.competencia, f.data) - r.emissao::date)
  limit 1
) ap on true
left join lateral (
  select count(*)::int as recebimentos from estoque_movimentos m
  where m.tipo = 'entrada' and m.nf_numero is not null
    and ltrim(regexp_replace(m.nf_numero, '\D', '', 'g'), '0') = r.numero::text
    and m.data between r.emissao::date - 5 and r.emissao::date + 60
) rc on true;
