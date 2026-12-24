// Custos por viveiro e classificação das notas do Apresenta.me (painel do escritório; gestor/admin; precisa de sinal).
import { useState, useEffect, useMemo } from 'react'
import { supabase, hoje, urlFotoRecebimento, MODO_DEMO, nfe, baixarArquivo } from './data'

const reais = (n) => n == null ? '–' : Number(n).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 })
const reais2 = (n) => n == null ? '–' : Number(n).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const dataBR = (iso) => iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : ''
const PLANOS_MATERIAL = [15368, 16636, 16938]   // Ração, Larva do Camarão, Insumos de viveiro
const DESTINOS = {
  estoque: 'Entrada no estoque', ja_no_estoque: 'Já contabilizada (estoque inicial ou povoamento)', ciclo: 'Custo direto de um ciclo',
  rateio: 'Custo comum (rateio)', imposto: 'Imposto da venda', ignorar: 'Não é custo da produção',
}
export const TIPOS_IMPOSTO = { pis: 'PIS', cofins: 'COFINS', icms: 'ICMS', fecoep: 'FECOEP', irpj: 'IRPJ', csll: 'CSLL', inss: 'INSS sobre faturamento', outro: 'Outro' }
export const custoTotal = (c) => (c ? c.racao + c.insumos + c.pos_larva + c.comum + c.direto : null)

export function CustosViveiros({ viveiros, custos, primeiraNota }) {
  const linhas = viveiros.filter((v) => v.ciclo && custos[v.ciclo.id]).map((v) => ({ v, c: custos[v.ciclo.id] }))
  if (!linhas.length) return null
  const soma = (k) => linhas.reduce((s, { c }) => s + c[k], 0)
  const tot = linhas.reduce((s, { c }) => s + custoTotal(c), 0)
  return (
    <section className="p-bloco">
      <h2>Custo dos ciclos abertos (até hoje)</h2>
      <div className="p-tabela"><table>
        <thead><tr><th>Viveiro</th><th className="n">Ração</th><th className="n">Insumos</th><th className="n">Pós-larva</th>
          <th className="n">Comum (rateio)</th><th className="n">sendo provisório</th><th className="n">Direto</th><th className="n">Total</th><th className="n">Custo/kg est.</th></tr></thead>
        <tbody>{linhas.map(({ v, c }) => {
          const t = custoTotal(c)
          return (
            <tr key={v.id}><td><b>{v.codigo}</b> <small className="fonte">{v.emCultivo ? `${v.dias} d` : 'prep.'}</small>
              {c.custo_provisorio && <span className="selo-prov" title={`Aguardando nota do Apresenta.me: ${c.aguardando_nota}`}>provisório</span>}</td>
              <td className="n">{reais(c.racao)}</td><td className="n">{reais(c.insumos)}</td><td className="n">{reais(c.pos_larva)}</td>
              <td className="n">{reais(c.comum)}</td><td className={`n ${c.comum_provisorio > 0 ? 'prov' : ''}`}>{c.comum_provisorio > 0 ? reais(c.comum_provisorio) : '–'}</td>
              <td className="n">{c.direto ? reais(c.direto) : '–'}</td><td className="n"><b>{reais(t)}</b></td>
              <td className="n">{v.biomassaPrevista ? reais2(t / v.biomassaPrevista) : '–'}</td></tr>
          )
        })}</tbody>
        <tfoot><tr><td><b>Total</b></td><td className="n">{reais(soma('racao'))}</td><td className="n">{reais(soma('insumos'))}</td><td className="n">{reais(soma('pos_larva'))}</td>
          <td className="n">{reais(soma('comum'))}</td><td className="n prov">{soma('comum_provisorio') ? reais(soma('comum_provisorio')) : '–'}</td>
          <td className="n">{reais(soma('direto'))}</td><td className="n"><b>{reais(tot)}</b></td><td /></tr></tfoot>
      </table></div>
      {(() => {
        const avisos = linhas.filter(({ c }) => c.custo_provisorio || c.qtd_sem_preco > 0)
        return avisos.length > 0 && (
          <ul className="p-avisos-custo">{avisos.map(({ v, c }) => (
            <li key={v.id}><b>{v.codigo}</b>:{' '}
              {c.custo_provisorio && <>custo provisório — usou mercadoria recebida que ainda aguarda a nota do Apresenta.me ({c.aguardando_nota}). </>}
              {c.qtd_sem_preco > 0 && <>{c.qtd_sem_preco.toLocaleString('pt-BR')} de consumo <b>sem preço</b> ({c.sem_preco_produtos}): produto que ainda não teve nota ligada — fica sem custo até ligar.</>}
            </li>))}</ul>)
      })()}
      <p className="p-nota">Ração e insumos = consumo do ciclo × <b>custo médio móvel</b>: a média é recalculada a cada entrada, na data em que a
        mercadoria chegou, e o consumo de cada dia usa a média daquele dia (saldo inicial do Meu Pescado + notas ligadas às entradas).
        Recebimento sem nota entra à média do dia; quando a nota é ligada, só o consumo depois da chegada é recalculado.
        Pós-larva = PL × preço do milheiro. Comum = despesas do Apresenta.me rateadas por hectare entre os ciclos abertos na data
        (sem o centro Investimento){primeiraNota ? `; o Apresenta.me tem despesas a partir de ${dataBR(primeiraNota)}` : ''}.
        <b> Provisório</b> = notas de ração, larva ou insumos ainda não classificadas (abaixo) — entram no rateio até serem classificadas.</p>
    </section>
  )
}

export function NotasApresentame({ notas, destinos, entradasNota, recebimentos = [], viveiros, produtos, usuario, onAlterado }) {
  const [filtro, setFiltro] = useState('classificar')
  const [aberta, setAberta] = useState(null)
  const [msg, setMsg] = useState(null)
  const entradasDe = (id) => entradasNota.filter((e) => String(e.apresentame_id) === String(id))
  const situacao = (n) => {
    if (n.centro_custo_id === 1829) return { k: 'investimento', t: 'Investimento (fora do lote)' }
    if (entradasDe(n.apresentame_id).length) return { k: 'estoque', t: DESTINOS.estoque }
    const d = destinos[n.apresentame_id]
    if (d?.destino === 'imposto') return { k: 'imposto', t: `Imposto da venda: ${TIPOS_IMPOSTO[d.imposto_tipo] || d.imposto_tipo}${d.valor_imposto != null && Number(d.valor_imposto) < n.valor ? ` (${reais2(d.valor_imposto)}; resto no rateio)` : ''}` }
    if (d) return { k: d.destino, t: d.destino === 'ciclo' ? `Direto: ${viveiros.find((v) => v.ciclo?.id === d.ciclo_id)?.codigo || 'ciclo'}` : DESTINOS[d.destino] }
    if (PLANOS_MATERIAL.includes(Number(n.plano_id))) return { k: 'provisoria', t: 'A classificar (provisório no rateio)' }
    return { k: 'rateio', t: 'Custo comum (rateio)' }
  }
  // período do rateio de cada despesa comum (padrão: mês da competência; o gestor pode mudar) e quanto foi para cada ciclo
  const [periodos, setPeriodos] = useState({})
  const [partes, setPartes] = useState({})
  const [editPer, setEditPer] = useState(null)
  const [verRateio, setVerRateio] = useState(0)
  const [vendas, setVendas] = useState([])
  useEffect(() => {
    if (MODO_DEMO) return
    Promise.all([
      supabase.from('vw_notas_rateio').select('apresentame_id, periodo_ini, periodo_fim, periodo_editado'),
      supabase.from('vw_rateio_por_nota').select('apresentame_id, codigo, valor'),
      supabase.from('vw_imposto_guias').select('apresentame_id, ini, fim'),
      supabase.from('vw_vendas').select('venda_id, data, valor, descricao'),
    ]).then(([p, r, g, v]) => {
      setPeriodos({
        ...Object.fromEntries((g.data || []).map((x) => [x.apresentame_id, { apresentame_id: x.apresentame_id, periodo_ini: x.ini, periodo_fim: x.fim, imposto: true }])),
        ...Object.fromEntries((p.data || []).map((x) => [x.apresentame_id, x])),
      })
      setVendas((v.data || []).map((x) => ({ ...x, valor: Number(x.valor) })))
      const m = {}
      for (const x of r.data || []) (m[x.apresentame_id] ||= []).push({ ...x, valor: Number(x.valor) })
      Object.values(m).forEach((l) => l.sort((a, b) => a.codigo.localeCompare(b.codigo)))
      setPartes(m)
    })
  }, [notas, verRateio])
  const salvarPeriodo = async (n, ini, fim) => {
    setMsg(null)
    const { error } = ini == null
      ? await supabase.from('financeiro_periodo').delete().eq('apresentame_id', n.apresentame_id)
      : await supabase.from('financeiro_periodo').upsert({ apresentame_id: n.apresentame_id, inicio: ini, fim, definido_por: usuario, alterado_em: new Date().toISOString() }, { onConflict: 'apresentame_id' })
    if (error) return setMsg({ erro: true, texto: error.message })
    setEditPer(null); setMsg({ texto: ini == null ? 'Período voltou ao mês da competência.' : 'Período do rateio alterado.' }); setVerRateio((v) => v + 1); onAlterado()
  }
  const lista = notas.filter((n) => (filtro === 'classificar' ? situacao(n).k === 'provisoria' : true))
  const nClass = notas.filter((n) => situacao(n).k === 'provisoria').length

  const desfazer = async (n) => {
    setMsg(null)
    if (entradasDe(n.apresentame_id).length) {
      // recebimento lançado no app: só desliga a nota (a quantidade continua no estoque); entrada criada pela nota: apaga
      const { error: e1 } = await supabase.from('estoque_movimentos').update({ apresentame_id: null, valor: null })
        .eq('apresentame_id', n.apresentame_id).or('origem.is.null,origem.neq.nota')
      if (e1) return setMsg({ erro: true, texto: e1.message })
      const { error } = await supabase.from('estoque_movimentos').delete().eq('apresentame_id', n.apresentame_id).eq('origem', 'nota')
      if (error) return setMsg({ erro: true, texto: 'Só o admin desfaz uma entrada de estoque: ' + error.message })
    }
    await supabase.from('financeiro_destino').delete().eq('apresentame_id', n.apresentame_id)
    setMsg({ texto: 'Classificação desfeita.' }); onAlterado()
  }
  const classificar = async (n, destino, extra) => {
    setMsg(null)
    if (destino === 'estoque' && extra.ligar) {
      // liga a nota a recebimentos já lançados (fazenda/escritório): só grava o valor; a quantidade já está no estoque
      if (!extra.ligar.length) return setMsg({ erro: true, texto: 'Escolha o recebimento.' })
      for (const l of extra.ligar) {
        const { error } = await supabase.from('estoque_movimentos').update({ apresentame_id: n.apresentame_id, valor: l.valor }).eq('id', l.id)
        if (error) return setMsg({ erro: true, texto: error.message })
      }
    } else if (destino === 'estoque') {
      const linhas = extra.linhas.filter((l) => l.produto && l.q > 0)
      if (!linhas.length) return setMsg({ erro: true, texto: 'Informe produto e quantidade.' })
      const qt = linhas.reduce((s, l) => s + (l.v != null ? 0 : l.q), 0), vInf = linhas.reduce((s, l) => s + (l.v || 0), 0)
      const resto = n.valor - vInf
      const rows = linhas.map((l) => ({ id: crypto.randomUUID(), produto_id: l.produto, data: hoje(), tipo: 'entrada', quantidade: l.q,
        valor: Math.round((l.v != null ? l.v : resto * (l.q / qt)) * 100) / 100, apresentame_id: n.apresentame_id, origem: 'nota',
        documento: [n.pessoa_nome, n.descricao].filter(Boolean).join(' — ').slice(0, 200), lancado_por: usuario }))
      const { error } = await supabase.from('estoque_movimentos').insert(rows)
      if (error) return setMsg({ erro: true, texto: error.message })
    }
    if (destino === 'imposto' && (!extra.tipo || Number.isNaN(extra.valorImposto) || extra.valorImposto != null && (extra.valorImposto <= 0 || extra.valorImposto > n.valor)))
      return setMsg({ erro: true, texto: 'Escolha o imposto e, se só parte da guia for da venda, um valor entre zero e o valor da guia.' })
    const { error } = await supabase.from('financeiro_destino').upsert({ apresentame_id: n.apresentame_id, destino,
      ciclo_id: destino === 'ciclo' ? extra.ciclo : null, imposto_tipo: destino === 'imposto' ? extra.tipo : null,
      valor_imposto: destino === 'imposto' ? extra.valorImposto : null, definido_por: usuario }, { onConflict: 'apresentame_id' })
    if (error) return setMsg({ erro: true, texto: error.message })
    setAberta(null); setMsg({ texto: 'Nota classificada.' }); onAlterado()
  }

  return (
    <section className="p-bloco">
      <h2>Notas do Apresenta.me</h2>
      <div className="p-filtros">
        <button className={filtro === 'classificar' ? 'sel' : ''} onClick={() => setFiltro('classificar')}>A classificar ({nClass})</button>
        <button className={filtro === 'todas' ? 'sel' : ''} onClick={() => setFiltro('todas')}>Todas ({notas.length})</button>
      </div>
      {msg && <p className={`p-nota ${msg.erro ? 'p-erro-txt' : 'p-ok-txt'}`}>{msg.texto}</p>}
      {lista.length === 0 ? <p className="p-vazio">{filtro === 'classificar' ? 'Nenhuma nota a classificar.' : 'Nenhuma nota sincronizada. Use Cadastros › Sincronizar agora.'}</p> : (
        <div className="p-tabela"><table>
          <thead><tr><th>Data</th><th>Fornecedor</th><th>Plano</th><th>Descrição</th><th className="n">Valor</th><th>Situação</th><th>Período do rateio</th><th /></tr></thead>
          <tbody>{lista.map((n) => {
            const s = situacao(n)
            return [
              <tr key={n.apresentame_id} className={s.k === 'provisoria' ? 'atencao' : ''}>
                <td>{dataBR(n.competencia || n.data)}</td><td className="p-cli">{n.pessoa_nome || '–'}</td><td>{n.plano_nome || '–'}</td>
                <td className="p-desc" title={n.descricao || ''}>{n.descricao || '–'}</td><td className="n">{reais2(n.valor)}</td>
                <td><span className={`p-sit ${s.k}`}>{s.t}</span></td>
                <td>{periodos[n.apresentame_id] ? (
                  <button className={`p-per ${periodos[n.apresentame_id].periodo_editado ? 'editado' : ''}`} title="Ver a divisão entre os ciclos e mudar o período"
                    onClick={() => setEditPer(editPer === n.apresentame_id ? null : n.apresentame_id)}>
                    {dataBR(periodos[n.apresentame_id].periodo_ini).slice(0, 5)} a {dataBR(periodos[n.apresentame_id].periodo_fim)} ✏️</button>
                ) : <small className="fonte">–</small>}</td>
                <td>{s.k !== 'investimento' && (s.k === 'provisoria' || s.k === 'rateio' && !destinos[n.apresentame_id]
                  ? <button className="p-acao" onClick={() => setAberta(aberta === n.apresentame_id ? null : n.apresentame_id)}>Classificar</button>
                  : <button className="p-acao sec" onClick={() => desfazer(n)}>Desfazer</button>)}</td>
              </tr>,
              editPer === n.apresentame_id && periodos[n.apresentame_id] && (
                <tr key={n.apresentame_id + 'p'} className="p-form-linha"><td colSpan={8}>
                  <PeriodoRateio nota={n} per={periodos[n.apresentame_id]} partes={partes[n.apresentame_id] || []} vendas={vendas}
                    imposto={destinos[n.apresentame_id]?.destino === 'imposto'}
                    onSalvar={(i, f) => salvarPeriodo(n, i, f)} onFechar={() => setEditPer(null)} />
                </td></tr>
              ),
              aberta === n.apresentame_id && (
                <tr key={n.apresentame_id + 'f'} className="p-form-linha"><td colSpan={8}>
                  <Classificar nota={n} viveiros={viveiros} produtos={produtos} recebimentos={recebimentos} onSalvar={(d, x) => classificar(n, d, x)} onFechar={() => setAberta(null)} />
                </td></tr>
              ),
            ]
          })}</tbody>
        </table></div>
      )}
      <p className="p-nota">Entrada no estoque: a quantidade entra no saldo e o valor da nota atualiza o preço médio do produto.
        Já contabilizada: mercadoria que já estava no estoque inicial vindo do Meu Pescado (comprada antes de 24/11/2026) ou pós-larva
        cujo custo já entra pelo povoamento (PL × preço do milheiro) — não entra de novo.
        Direto: custo só de um viveiro. Comum: rateado por hectare × dia entre os ciclos abertos no <b>período do rateio</b> — padrão é o mês da
        competência; toque no período para ver quanto foi para cada ciclo e mudar (ex.: imposto ou salário pago no mês seguinte, seguro anual, ITR).
        Não é custo da produção: fica fora dos ciclos.</p>
    </section>
  )
}

// período do rateio de uma despesa: atalhos (mês da competência, mês anterior, trimestre, ano) e datas livres
function PeriodoRateio({ nota, per, partes, vendas = [], imposto, onSalvar, onFechar }) {
  const [ini, setIni] = useState(per.periodo_ini)
  const [fim, setFim] = useState(per.periodo_fim)
  const ref = String(nota.competencia || nota.data).slice(0, 10)
  const [a, m] = ref.split('-').map(Number)
  const ultimo = (ano, mes) => new Date(Date.UTC(ano, mes, 0)).toISOString().slice(0, 10)
  const mes = (ano, mesN) => { const d = new Date(Date.UTC(ano, mesN - 1, 1)); return [d.toISOString().slice(0, 10), ultimo(d.getUTCFullYear(), d.getUTCMonth() + 1)] }
  const atalhos = [
    ['Mês da competência', mes(a, m)], ['Mês anterior', mes(a, m - 1)],
    ['Trimestre', [mes(a, Math.floor((m - 1) / 3) * 3 + 1)[0], ultimo(a, Math.floor((m - 1) / 3) * 3 + 3)]],
    ['Ano', [`${a}-01-01`, `${a}-12-31`]], ['12 meses até a competência', [mes(a, m - 11)[0], ultimo(a, m)]],
  ]
  const total = partes.reduce((s, x) => s + x.valor, 0)
  const ok = ini && fim && fim >= ini
  return (
    <div className="p-classif">
      <p className="p-nota">{imposto
        ? <>Guia de imposto: o período é o <b>mês das vendas</b> a que ela se refere (padrão: mês anterior à competência). A parte da venda é dividida entre as vendas do período, proporcional ao valor de cada uma.</>
        : <>Esta despesa é dividida por <b>hectare × dia</b> entre os ciclos abertos no período (preparação e cultivo).</>}
        {' '}Competência no Apresenta.me: <b>{dataBR(ref)}</b>.</p>
      {imposto && (() => { const vs = vendas.filter((v) => v.data >= per.periodo_ini && v.data <= per.periodo_fim); const t = vs.reduce((s, v) => s + v.valor, 0)
        return <p className="p-nota"><b>Vendas do período salvo:</b> {vs.length ? vs.map((v) => `${v.descricao} ${dataBR(v.data).slice(0, 5)} ${reais2(v.valor)}`).join(' · ') + ` · total ${reais2(t)}` : 'nenhuma venda nesse período — a guia não é distribuída; confira o período.'}</p> })()}
      <div className="p-filtros">{atalhos.map(([t, [i, f]]) => (
        <button key={t} className={ini === i && fim === f ? 'sel' : ''} onClick={() => { setIni(i); setFim(f) }}>{t}</button>))}</div>
      <div className="p-linha-ent">
        <label>De <input type="date" value={ini} onChange={(e) => setIni(e.target.value)} /></label>
        <label>até <input type="date" value={fim} onChange={(e) => setFim(e.target.value)} /></label>
      </div>
      {!ok && <p className="p-nota p-erro-txt">A data final tem de ser igual ou depois da inicial.</p>}
      {(!imposto || partes.length > 0) && <p className="p-nota"><b>{imposto ? 'Resto da guia (rateio)' : 'Divisão no período salvo'}</b> ({dataBR(per.periodo_ini)} a {dataBR(per.periodo_fim)}):{' '}
        {partes.length ? partes.map((x) => `${x.codigo.slice(0, 3)}${partes.filter((y) => y.codigo.slice(0, 3) === x.codigo.slice(0, 3)).length > 1 ? ` (ciclo de ${dataBR(x.codigo.slice(4)).slice(0, 5)})` : ''} ${reais2(x.valor)}`).join(' · ') : 'nenhum ciclo aberto nesse período — a despesa fica sem ciclo'}
        {partes.length > 0 && <> · <b>total {reais2(total)}</b></>}</p>}
      <div className="p-filtros">
        <button className="p-acao" disabled={!ok} onClick={() => onSalvar(ini, fim)}>Salvar período</button>
        {per.periodo_editado && <button className="p-acao sec" onClick={() => onSalvar(null)}>{imposto ? 'Voltar ao padrão (mês anterior)' : 'Voltar ao mês da competência'}</button>}
        <button className="p-acao sec" onClick={onFechar}>Fechar</button>
      </div>
    </div>
  )
}

// itens da NF-e (XML do fornecedor) com o custo de cada um: vProd + vFrete + vSeg + vOutro − vDesc + IPI + ST/FCP-ST do item
function lerItensNfe(n) {
  const doc = new DOMParser().parseFromString(n.xml, 'text/xml')
  const v = (el, tag) => Number(el?.getElementsByTagName(tag)[0]?.textContent || 0)
  const tot = doc.getElementsByTagName('ICMSTot')[0]
  const dets = [...doc.getElementsByTagName('det')]
  const vProdTot = dets.reduce((s, d) => s + v(d.getElementsByTagName('prod')[0], 'vProd'), 0)
  const fretesItem = dets.reduce((s, d) => s + v(d.getElementsByTagName('prod')[0], 'vFrete'), 0)
  const itens = dets.map((d) => {
    const p = d.getElementsByTagName('prod')[0], imp = d.getElementsByTagName('imposto')[0]
    const vProd = v(p, 'vProd')
    // se o fornecedor só pôs o frete no total, reparte pelo valor dos produtos
    const frete = fretesItem ? v(p, 'vFrete') : vProdTot ? v(tot, 'vFrete') * vProd / vProdTot : 0
    const outros = v(p, 'vSeg') + v(p, 'vOutro') - v(p, 'vDesc') + v(imp?.getElementsByTagName('IPI')[0], 'vIPI') + v(imp, 'vICMSST') + v(imp, 'vFCPST')
    return { desc: p.getElementsByTagName('xProd')[0]?.textContent || '', q: v(p, 'qCom'), un: p.getElementsByTagName('uCom')[0]?.textContent || '',
      vProd, frete, outros, custo: Math.round((vProd + frete + outros) * 100) / 100 }
  })
  return { numero: n.numero, emit: n.emit_nome, vNF: v(tot, 'vNF'), vFrete: v(tot, 'vFrete'), vProd: v(tot, 'vProd'), itens }
}
// parecença entre a descrição da NF-e e o nome do produto (palavras em comum)
const palavras = (t) => new Set(String(t).toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/[^A-Z0-9]+/).filter((w) => w && !['KG', 'MM', 'DE', 'COM', 'SC'].includes(w)))
function parecido(a, b) {
  const A = palavras(a), B = palavras(b); let i = 0
  A.forEach((w) => { if (B.has(w)) i++ })
  return i / (new Set([...A, ...B]).size || 1)
}
function QuadroNfXml({ nf, para, nomeRec, moeda }) {
  return (<div className="p-nota">
    <b>Itens da NF-e {nf.numero} ({nf.emit})</b> — total da nota R$ {moeda(nf.vNF)}{nf.vFrete ? `, com frete de R$ ${moeda(nf.vFrete)} repartido entre os itens pelo valor de cada um` : ''}:
    <div className="p-tabela"><table><thead><tr><th>Item da nota</th><th className="n">Qtd.</th><th className="n">Produtos</th><th className="n">Frete</th><th className="n">Outros</th><th className="n">Custo</th><th>Vai para</th></tr></thead>
      <tbody>{nf.itens.map((it, k) => <tr key={k} className={para[k] ? '' : 'atencao'}><td>{it.desc}</td><td className="n">{it.q.toLocaleString('pt-BR')} {it.un}</td>
        <td className="n">{moeda(it.vProd)}</td><td className="n">{moeda(it.frete)}</td><td className="n">{it.outros ? moeda(it.outros) : '–'}</td><td className="n"><b>{moeda(it.custo)}</b></td>
        <td>{para[k] ? nomeRec(para[k]) : '⚠️ nenhum item marcado parecido — digite o R$'}</td></tr>)}</tbody></table></div>
    Confira se cada item foi para o produto certo; dá para corrigir digitando o R$ ao lado de cada recebimento.
  </div>)
}

function Classificar({ nota, viveiros, produtos, recebimentos = [], onSalvar, onFechar }) {
  const sugest = Number(nota.plano_id) === 16636 ? 'pos_larva' : Number(nota.plano_id) === 15368 ? 'racao' : null
  // larva: o custo já entra pelo povoamento (PL × preço do milheiro); ração: normalmente vira entrada no estoque
  const [destino, setDestino] = useState(sugest === 'pos_larva' ? 'ja_no_estoque' : sugest ? 'estoque' : 'rateio')
  const [linhas, setLinhas] = useState([{ produto: '', q: '', v: '' }])
  // recebimentos sem nota: sugere os que têm o mesmo nº de NF da nota (ou o mesmo fornecedor)
  const nfNota = (String(nota.descricao || '').match(/NF[\s.º°nN-]*(\d+)/i) || [])[1]
  const pareceDaNota = (r) => (r.nf_numero && nfNota && String(Number(r.nf_numero)) === String(Number(nfNota)))
  const recs = [...recebimentos].sort((a, b) => Number(pareceDaNota(b)) - Number(pareceDaNota(a)))
  const [modoEst, setModoEst] = useState(recebimentos.length ? 'ligar' : 'nova')
  // itens do mesmo recebimento (uma nota com vários produtos) andam juntos ao marcar/desmarcar
  const doGrupo = (r) => (r.recebimento_id ? recs.filter((x) => x.recebimento_id === r.recebimento_id).map((x) => x.id) : [r.id])
  const [marcados, setMarcados] = useState(() => [...new Set(recs.filter(pareceDaNota).flatMap(doGrupo))])
  const marcar = (r, sim) => setMarcados((m) => (sim ? [...new Set([...m, ...doGrupo(r)])] : m.filter((x) => !doGrupo(r).includes(x))))
  const qSel = recs.filter((r) => marcados.includes(r.id)).reduce((s, r) => s + r.quantidade, 0)
  // R$ de cada item: proporcional à quantidade; o gestor pode digitar outro (produtos diferentes têm preços diferentes)
  const [valores, setValores] = useState({})
  const proporcional = (r) => Math.round(nota.valor * (qSel ? r.quantidade / qSel : 0) * 100) / 100
  const nomeProd = (id) => produtos.find((p) => p.id === id)?.nome || 'produto'
  // NF-e recebida (Notas recebidas) desta nota: R$ de cada item = produtos + frete, seguro, outras despesas e IPI/ST do item − desconto
  // (o fornecedor já reparte o frete por item no XML). 24/12/2026, pedido do Antônio: o frete da nota não é individual.
  const [nfXml, setNfXml] = useState(null)
  useEffect(() => {
    if (MODO_DEMO) return
    const chaves = [...String(nota.observacoes || '').matchAll(/\[chave=(\d+)\]/g)].map((m) => m[1].slice(-44)).filter((c) => c.length === 44)
    const q = supabase.from('nfe_recebidas').select('chave, numero, emit_nome, xml').not('xml', 'is', null)
    ;(chaves.length ? q.in('chave', chaves) : nfNota ? q.eq('numero', Number(nfNota)) : null)?.then(({ data }) => {
      const n = (data || []).find((x) => !nfNota || Number(x.numero) === Number(nfNota)) || data?.[0]
      if (n) setNfXml(lerItensNfe(n))
    })
  }, [nota.apresentame_id]) // eslint-disable-line
  const { sugXml, paraXml } = useMemo(() => {
    const out = {}, para = []
    const sel = recs.filter((r) => marcados.includes(r.id))
    for (const it of nfXml?.itens || []) {
      const melhor = sel.map((r) => ({ r, s: parecido(it.desc, nomeProd(r.produto_id)) })).sort((a, b) => b.s - a.s)[0]
      const id = melhor?.s > 0 ? melhor.r.id : null
      para.push(id)
      if (id) out[id] = Math.round(((out[id] || 0) + it.custo) * 100) / 100
    }
    return { sugXml: out, paraXml: para }
  }, [nfXml, marcados]) // eslint-disable-line
  const valorDe = (r) => { const t = valores[r.id]; if (t == null || String(t).trim() === '') return sugXml[r.id] ?? proporcional(r); const n = Number(String(t).replace(/\./g, '').replace(',', '.')); return Number.isFinite(n) ? n : NaN }
  const somaSel = recs.filter((r) => marcados.includes(r.id)).reduce((s, r) => s + valorDe(r), 0)
  const difSoma = Math.round((somaSel - nota.valor) * 100) / 100
  const moeda = (v) => v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const unid = (id) => produtos.find((p) => p.id === id)?.unidade || ''
  const verFoto = async (r) => { try { window.open(await urlFotoRecebimento(r.foto_path), '_blank') } catch (e) { alert('Não foi possível abrir a foto: ' + e.message) } }
  const [ciclo, setCiclo] = useState('')
  // guia de imposto: tipo sugerido pelo plano/descrição; INSS costuma misturar folha e venda → informar só a parte da venda
  const txt = `${nota.plano_nome || ''} ${nota.descricao || ''}`.toLowerCase()
  const [tipoImp, setTipoImp] = useState(Object.keys(TIPOS_IMPOSTO).find((k) => k !== 'outro' && txt.includes(k)) || '')
  const [parteImp, setParteImp] = useState('')
  const num = (s) => { const t = String(s ?? '').trim(); if (!t) return null; const n = Number(t.replace(/\./g, '').replace(',', '.')); return Number.isFinite(n) ? n : NaN }
  const prods = produtos.filter((p) => p.ativo !== false).sort((a, b) => (a.categoria === sugest ? -1 : 0) - (b.categoria === sugest ? -1 : 0) || a.nome.localeCompare(b.nome))
  const abertos = viveiros.filter((v) => v.ciclo)
  const fator = (pid) => (produtos.find((p) => p.id === pid)?.categoria === 'pos_larva' ? 1000 : 1)
  const salvar = () => onSalvar(destino, destino === 'estoque' && modoEst === 'ligar' ? {
    ligar: recs.filter((r) => marcados.includes(r.id)).map((r) => ({ id: r.id, valor: Math.round(valorDe(r) * 100) / 100 })),
  } : {
    ciclo, tipo: tipoImp, valorImposto: num(parteImp),
    linhas: linhas.map((l) => ({ produto: l.produto, q: (num(l.q) || 0) * fator(l.produto), v: l.v === '' ? null : num(l.v) })),
  })
  return (
    <div className="p-classif">
      <div className="p-filtros">{Object.entries(DESTINOS).map(([k, t]) => (
        <button key={k} className={destino === k ? 'sel' : ''} onClick={() => setDestino(k)}>{t}</button>))}</div>
      {destino === 'imposto' && (<>
        <div className="p-filtros">{Object.entries(TIPOS_IMPOSTO).map(([k, t]) => (
          <button key={k} className={tipoImp === k ? 'sel' : ''} onClick={() => setTipoImp(k)}>{t}</button>))}</div>
        <div className="p-linha-ent"><label>Parte desta guia que é da venda (R$) <input inputMode="decimal" value={parteImp}
          placeholder={`toda: ${Number(nota.valor).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`} onChange={(e) => setParteImp(e.target.value)} /></label></div>
        <small className="p-nota">Sai do custo dos ciclos e passa a ser imposto das vendas do mês a que a guia se refere (padrão: mês anterior à
          competência; dá para mudar no período). Guia mista (ex.: INSS da folha + sobre faturamento): informe só a parte da venda — o resto
          continua como custo comum (rateio).</small>
      </>)}
      {destino === 'estoque' && recebimentos.length > 0 && (
        <div className="p-filtros">
          <button className={modoEst === 'ligar' ? 'sel' : ''} onClick={() => setModoEst('ligar')}>Ligar a recebimento já lançado</button>
          <button className={modoEst === 'nova' ? 'sel' : ''} onClick={() => setModoEst('nova')}>Lançar entrada nova</button>
        </div>
      )}
      {destino === 'estoque' && modoEst === 'ligar' && (<>
        <small className="p-nota">Recebimentos lançados pela fazenda ou pelo escritório que ainda esperam a nota{nfNota ? ` (procurando a NF ${nfNota})` : ''}.
          Marque o(s) que esta nota paga: o valor (R$ {Number(nota.valor).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}) é dividido pela quantidade.</small>
        <div className="p-recs">{recs.map((r) => (
          <label key={r.id} className={`p-rec ${pareceDaNota(r) ? 'sugerido' : ''}`}>
            <input type="checkbox" checked={marcados.includes(r.id)} onChange={(e) => marcar(r, e.target.checked)} />
            <span><b>{dataBR(r.data)} · {nomeProd(r.produto_id)} · {r.quantidade.toLocaleString('pt-BR')} {unid(r.produto_id)}</b>
              <small>{[r.nf_numero && `NF ${r.nf_numero}`, r.fornecedor, r.lancado_por && `lançado por ${r.lancado_por}`].filter(Boolean).join(' · ') || r.documento || ''}
                {pareceDaNota(r) && ' · ✓ mesmo nº de NF'}
                {r.recebimento_id && doGrupo(r).length > 1 && ` · recebimento com ${doGrupo(r).length} itens`}</small></span>
            {marcados.includes(r.id) && (
              <span className="p-rec-valor" onClick={(e) => e.preventDefault()}>R$
                <input inputMode="decimal" value={valores[r.id] ?? ''} placeholder={moeda(sugXml[r.id] ?? proporcional(r))}
                  onChange={(e) => setValores((v) => ({ ...v, [r.id]: e.target.value }))} /></span>)}
            {r.foto_path && <button type="button" className="p-acao sec" onClick={(e) => { e.preventDefault(); verFoto(r) }}>{r.foto_path.endsWith('.pdf') ? '📄 PDF' : '📷 foto'}</button>}
          </label>))}</div>
        {marcados.length > 0 && (
          <small className={`p-nota ${Math.abs(difSoma) >= 0.01 || Number.isNaN(somaSel) ? 'p-alerta' : ''}`}>
            {Number.isNaN(somaSel) ? 'Valor digitado inválido.' : `Soma dos itens: R$ ${moeda(somaSel)}` + (Math.abs(difSoma) >= 0.01
              ? ` — ${difSoma > 0 ? 'passa' : 'falta'} R$ ${moeda(Math.abs(difSoma))} em relação à nota (R$ ${moeda(nota.valor)}).` : ' = valor da nota ✓')}
            {' '}Em branco = {nfXml ? 'valor do item na NF-e' : 'dividido pela quantidade'}.</small>)}
        {nfXml && <QuadroNfXml nf={nfXml} para={paraXml} nomeRec={(id) => { const r = recs.find((x) => x.id === id); return r ? nomeProd(r.produto_id) : null }} moeda={moeda} />}
        {!nfXml && <small className="p-nota">Sem o XML desta nota em 📥 Notas recebidas: o valor é dividido pela quantidade — produtos com preços diferentes
          (e o frete) ficam errados. Dê ciência pela chave em Notas recebidas para trazer os itens.</small>}
      </>)}
      {destino === 'estoque' && modoEst === 'nova' && (<>
        {linhas.map((l, i) => (
          <div key={i} className="p-linha-ent">
            <select value={l.produto} onChange={(e) => setLinhas(linhas.map((x, j) => (j === i ? { ...x, produto: e.target.value } : x)))}>
              <option value="">Produto…</option>{prods.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
            </select>
            <input placeholder={fator(l.produto) > 1 ? 'mil PL' : `quantidade (${produtos.find((p) => p.id === l.produto)?.unidade || 'kg'})`} value={l.q}
              onChange={(e) => setLinhas(linhas.map((x, j) => (j === i ? { ...x, q: e.target.value } : x)))} />
            {linhas.length > 1 && <input placeholder="R$ (opcional)" value={l.v} onChange={(e) => setLinhas(linhas.map((x, j) => (j === i ? { ...x, v: e.target.value } : x)))} />}
          </div>
        ))}
        <button className="p-acao sec" onClick={() => setLinhas([...linhas, { produto: '', q: '', v: '' }])}>+ outro produto na mesma nota</button>
        <small className="p-nota">Com mais de um produto, o valor é dividido pela quantidade (ou informe o R$ de cada um).</small>
      </>)}
      {destino === 'ciclo' && (
        <select value={ciclo} onChange={(e) => setCiclo(e.target.value)}>
          <option value="">Viveiro…</option>{abertos.map((v) => <option key={v.id} value={v.ciclo.id}>{v.codigo} — {v.ciclo.codigo}</option>)}
        </select>
      )}
      <div className="p-filtros">
        <button className="p-acao" disabled={(destino === 'ciclo' && !ciclo) || (destino === 'estoque' && modoEst === 'ligar' && (!marcados.length || Number.isNaN(somaSel)))} onClick={salvar}>Salvar</button>
        <button className="p-acao sec" onClick={onFechar}>Cancelar</button>
      </div>
    </div>
  )
}

// ---------- Ciclos encerrados no sistema (desde a carga de 24/11/2026): venda × custo × impostos = resultado ----------
// Venda: NF-e autorizada (produção) ligada às despescas do ciclo; sem nota, preço da previsão × kg despescado (estimada).
// Impostos: % configurado (configuracoes.imposto_venda); mostra também o ICMS destacado nas notas.
// Ícone de PDF: chama o servidor (api/nfe.js) com a ação e os dados (objeto ou função chamada no clique) e baixa o arquivo
export function BotaoPdf({ acao, dados, rotulo = '📄 PDF', titulo, className = 'btn-pdf' }) {
  const [estado, setEstado] = useState(null)
  if (MODO_DEMO) return null
  const gerar = async (e) => {
    e?.stopPropagation()
    setEstado('gerando')
    try {
      const r = await nfe(acao, typeof dados === 'function' ? dados() : dados)
      const bin = Uint8Array.from(atob(r.pdf_base64), (c) => c.charCodeAt(0))
      baixarArquivo(r.nome, new Blob([bin], { type: 'application/pdf' }))
      setEstado(null)
    } catch (err) { setEstado(err.message); alert('Não foi possível gerar o PDF: ' + err.message) }
  }
  return <button type="button" className={className} title={titulo} disabled={estado === 'gerando'} onClick={gerar}>{estado === 'gerando' ? 'Gerando…' : rotulo}</button>
}

// Fechamento do ciclo em PDF (ação "fechamento")
export function BotaoFechamento({ cicloId, rotulo = '📄 PDF', titulo = 'Fechamento do ciclo (PDF)' }) {
  if (!cicloId) return null
  return <BotaoPdf acao="fechamento" dados={{ ciclo_id: cicloId }} rotulo={rotulo} titulo={titulo} />
}

export function CiclosEncerrados({ impostoPct = 0, online }) {
  const [linhas, setLinhas] = useState(null)
  const [erro, setErro] = useState(null)
  useEffect(() => {
    if (MODO_DEMO || !online) return
    ;(async () => {
      try {
        const res = await supabase.from('vw_ciclo_resumo').select('*').eq('status', 'encerrado').gte('data_fim', '2026-11-24').order('data_fim', { ascending: false })
        if (res.error) throw res.error
        const ids = res.data.map((r) => r.ciclo_id)
        if (!ids.length) return setLinhas([])
        const [cus, desp, prev, impC] = await Promise.all([
          supabase.from('vw_custo_ciclo').select('*').in('ciclo_id', ids),
          supabase.from('despescas').select('id, ciclo_id, biomassa_kg, previsao_id, preco_kg').in('ciclo_id', ids),
          supabase.from('previsoes_despesca').select('id, preco_kg_prev').in('ciclo_id', ids),
          supabase.from('vw_imposto_ciclo').select('*').in('ciclo_id', ids),
        ])
        const e1 = [cus, desp, prev, impC].find((r) => r.error)?.error
        if (e1) throw e1
        const dIds = desp.data.map((d) => d.id)
        const nf = dIds.length ? await supabase.from('notas_fiscais').select('numero, serie, despesca_id, valor_total, valor_icms')
          .eq('status', 'autorizada').eq('ambiente', 1).in('despesca_id', dIds) : { data: [] }
        if (nf.error) throw nf.error
        setLinhas(res.data.map((r) => {
          const c = cus.data.find((x) => x.ciclo_id === r.ciclo_id) || {}
          const n = (k) => Number(c[k] || 0)
          const custo = n('racao') + n('insumos') + n('pos_larva') + n('comum') + n('direto')
          let venda = 0, icms = 0, estimada = false
          const notas = []
          desp.data.filter((d) => d.ciclo_id === r.ciclo_id).forEach((d) => {
            const ns = nf.data.filter((x) => x.despesca_id === d.id)
            if (ns.length) ns.forEach((x) => { venda += Number(x.valor_total); icms += Number(x.valor_icms || 0); notas.push(x.numero) })
            else {
              const p = prev.data.find((x) => x.id === d.previsao_id)
              const pr = d.preco_kg ?? p?.preco_kg_prev
              if (pr) { venda += Number(pr) * Number(d.biomassa_kg); estimada = true }
            }
          })
          const kg = Number(r.biomassa_despescada_kg || 0)
          // impostos por nota: guia real do mês das vendas quando já classificada; senão estimativa por imposto (Configurações)
          const ic = impC.data.find((x) => x.ciclo_id === r.ciclo_id)
          const imp = ic ? Number(ic.imposto || 0) : venda * impostoPct / 100
          const impReal = ic ? Number(ic.imposto_real || 0) : 0
          return { r, c, custo, venda, icms, estimada, notas, kg, imp, impReal, tiposReais: ic?.tipos_reais, res: venda ? venda - imp - custo : null }
        }))
      } catch (e) { setErro(e.message || String(e)) }
    })()
  }, [online, impostoPct])
  if (MODO_DEMO || !linhas?.length && !erro) return null
  const porKg = (v, kg) => (kg ? reais2(v / kg) : '–')
  return (
    <section className="p-bloco">
      <h2>Ciclos encerrados — resultado</h2>
      {erro && <p className="p-erro">Não foi possível carregar: {erro}</p>}
      {linhas?.length > 0 && <div className="p-tabela"><table>
        <thead><tr><th>Ciclo</th><th /><th className="n">Dias (cult.)</th><th className="n">Despescado</th><th className="n">Sobrev.</th><th className="n">FCA</th>
          <th className="n">Venda</th><th className="n">R$/kg</th><th className="n">Ração</th><th className="n">Insumos</th><th className="n">Pós-larva</th>
          <th className="n">Comum</th><th className="n">Direto</th><th className="n">Custo</th><th className="n">Custo/kg</th>
          <th className="n">Impostos</th><th className="n">ICMS na NF</th><th className="n">Resultado est.</th><th className="n">Result./kg</th></tr></thead>
        <tbody>{linhas.map(({ r, c, custo, venda, icms, estimada, notas, kg, imp, impReal, tiposReais, res }) => (
          <tr key={r.ciclo_id}>
            <td><b>{r.viveiro}</b> <small className="fonte">{dataBR(r.data_inicio)} a {dataBR(r.data_fim)}</small>
              {c.custo_provisorio && <span className="selo-prov" title={`Aguardando nota: ${c.aguardando_nota}`}>provisório</span>}</td>
            <td><BotaoFechamento cicloId={r.ciclo_id} /></td>
            <td className="n">{r.dias_ciclo} ({r.dias_cultivo})</td>
            <td className="n">{kg.toLocaleString('pt-BR')} kg</td>
            <td className="n">{r.sobrevivencia_real_pct != null ? `${Number(r.sobrevivencia_real_pct).toLocaleString('pt-BR')}%` : '–'}</td>
            <td className="n">{r.fca != null ? Number(r.fca).toLocaleString('pt-BR') : '–'}</td>
            <td className="n">{venda ? reais(venda) : '–'}<br /><small className="fonte">{notas.length ? `NF ${notas.join(', ')}` : estimada ? 'pela previsão' : 'sem venda'}</small></td>
            <td className="n">{porKg(venda, kg)}</td>
            <td className="n">{reais(c.racao)}</td><td className="n">{reais(c.insumos)}</td><td className="n">{reais(c.pos_larva)}</td>
            <td className="n">{reais(c.comum)}</td><td className="n">{Number(c.direto) ? reais(c.direto) : '–'}</td>
            <td className="n"><b>{reais(custo)}</b></td><td className="n">{porKg(custo, kg)}</td>
            <td className="n">{venda ? reais(imp) : '–'}{venda > 0 && <><br /><small className="fonte">{(imp / venda * 100).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}% · {impReal
              ? `real: ${tiposReais}${impReal < imp - 0.5 ? '; resto estimado' : ''}` : 'estimado (guias ainda não pagas)'}</small></>}</td><td className="n">{icms ? reais(icms) : '–'}</td>
            <td className={`n ${res == null ? '' : res >= 0 ? 'pos' : 'neg'}`}><b>{res == null ? '–' : reais(res)}</b></td>
            <td className="n">{res == null ? '–' : porKg(res, kg)}</td>
          </tr>))}</tbody>
      </table></div>}
      <p className="p-nota">Ciclos encerrados neste sistema (a partir de 24/11/2026; os anteriores estão no Painel, com os números do Meu Pescado).
        Venda = notas fiscais autorizadas das despescas do ciclo (sem nota: preço da previsão × kg despescado). Custo = ração e insumos pelo custo
        médio móvel, pós-larva, despesas do Apresenta.me rateadas por hectare × dia enquanto o ciclo esteve aberto e custos diretos.
        <b> Atenção:</b> o Apresenta.me só tem despesas a partir de 01/10/2026 — ciclos que começaram antes ficam com a despesa comum incompleta.
        Impostos = guias do Apresenta.me classificadas como "Imposto da venda", divididas entre as vendas do mês a que se referem; enquanto a
        guia não existe, estimativa por imposto (Configurações › Impostos). Resultado est. = venda − impostos − custo; o ICMS destacado na nota é
        mostrado para comparar.</p>
    </section>
  )
}
