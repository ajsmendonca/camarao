// Escritório › Notas fiscais (NF-e de produto). Emite a partir de uma despesca (cliente, kg e preço da previsão) ou avulsa;
// lista as notas com DANFE, XML, consulta, reenvio/inutilização (rejeitada), cancelamento e carta de correção (autorizada).
// Quem fala com a SEFAZ é o servidor (api/nfe.js); aqui só chamamos nfe(acao, …).
import { useEffect, useState, useCallback, useMemo, Fragment } from 'react'
import { supabase, MODO_DEMO, nfe, baixarArquivo, hoje, apresentameFn } from './data'

const fmt = (n, d = 2) => n == null || Number.isNaN(Number(n)) ? '–'
  : Number(n).toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d })
const reais = (n) => n == null ? '–' : Number(n).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
// número digitado ou vindo do banco: 1.234,56 / 1234,56 / 0,1 / 0.1 / número (o ponto só é milhar quando há vírgula ou grupos de 3 dígitos)
const num = (s) => {
  if (s === '' || s == null) return null
  if (typeof s === 'number') return Number.isFinite(s) ? s : NaN
  let t = String(s).trim()
  if (t === '') return null
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.')
  else if (/^-?\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '')
  const n = Number(t); return Number.isFinite(n) ? n : NaN
}
const txt = (n) => (n == null ? '' : String(n).replace('.', ','))
const dataBR = (iso) => (iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '')
const so = (s) => String(s ?? '').replace(/\D/g, '')
const docFmt = (s) => { const d = so(s); return d.length === 14 ? d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5') : d.length === 11 ? d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4') : s || '' }
const STATUS = { processando: ['⏳', 'Processando'], autorizada: ['✅', 'Autorizada'], rejeitada: ['⛔', 'Rejeitada'], cancelada: ['🚫', 'Cancelada'], denegada: ['⛔', 'Denegada'], inutilizada: ['➖', 'Inutilizada'] }
export const FORMAS_PAG = { '15': 'Boleto bancário', '16': 'Depósito bancário', '18': 'Transferência (TED/DOC)', '17': 'PIX', '01': 'Dinheiro', '03': 'Cartão de crédito', '05': 'Crédito loja', '90': 'Sem pagamento', '99': 'Outros' }
export const FRETES = { 1: 'Por conta do destinatário (FOB)', 0: 'Por conta do remetente (CIF)', 9: 'Sem transporte' }
const UFS = 'AC AL AM AP BA CE DF ES GO MA MG MS MT PA PB PE PI PR RJ RN RO RR RS SC SE SP TO'.split(' ')

export default function NotasFiscais({ viveiros, online, admin }) {
  const [info, setInfo] = useState(null)
  const [notas, setNotas] = useState(null)
  const [clientes, setClientes] = useState([])
  const [produtos, setProdutos] = useState([])
  const [despescas, setDespescas] = useState([])
  const [erro, setErro] = useState(null)
  const [nova, setNova] = useState(false)
  const carregar = useCallback(async () => {
    if (MODO_DEMO || !online) return
    setErro(null)
    try {
      const [i, n, c, p, d] = await Promise.all([
        nfe('info'),
        supabase.from('notas_fiscais').select('id, ambiente, serie, numero, chave, status, cliente_id, despesca_id, destinatario, itens, valor_total, valor_icms, emitida_em, autorizada_em, protocolo, cstat, motivo, lancado_por, pagamento, apresentame_id, apresentame_em, apresentame_por').order('criado_em', { ascending: false }).limit(200),
        supabase.from('clientes').select('*').eq('ativo', true).order('nome'),
        supabase.from('produtos_fiscais').select('*').eq('ativo', true).order('descricao'),
        supabase.from('despescas').select('id, ciclo_id, data, tipo, biomassa_kg, peso_medio_g, previsao_id, preco_kg, previsoes_despesca(cliente_id, preco_kg_prev, vencimento)')
          .gte('data', new Date(Date.now() - 60 * 864e5).toISOString().slice(0, 10)).neq('tipo', 'perda_total').order('data', { ascending: false }),
      ])
      for (const r of [n, c, p, d]) if (r.error) throw r.error
      setInfo(i); setNotas(n.data); setClientes(c.data); setProdutos(p.data); setDespescas(d.data || [])
    } catch (e) { setErro(e.message || String(e)) }
  }, [online])
  useEffect(() => { carregar() }, [carregar])

  if (MODO_DEMO) return <div className="painel"><p className="p-vazio">A emissão de nota fiscal só existe no sistema real (não na demonstração).</p></div>
  if (!online) return <div className="painel"><p className="p-erro">Sem internet: as notas fiscais precisam de sinal.</p></div>
  const cfg = info?.config
  const homolog = cfg?.ambiente === 2
  const semCert = info && !info.certificado
  const codViveiro = (cicloId) => viveiros.find((v) => v.ciclo?.id === cicloId)?.codigo || ''
  return (
    <div className="painel">
      {erro && <p className="p-erro">{erro}</p>}
      {!info && !erro && <p className="p-vazio">Carregando…</p>}
      {info && (
        <div className={`nf-faixa ${homolog ? 'homolog' : 'producao'}`}>
          <b>{homolog ? '🧪 Ambiente de TESTES (homologação) — as notas não têm valor fiscal' : '🏛️ Ambiente de PRODUÇÃO — notas com valor fiscal'}</b>
          <span>Série {cfg.serie} · próximo nº {homolog ? cfg.proximo_numero_homolog : cfg.proximo_numero}
            {info.certificado ? ` · certificado de ${info.certificado.titular} válido até ${new Date(info.certificado.valido_ate).toLocaleDateString('pt-BR')}` : ''}</span>
        </div>
      )}
      {semCert && <p className="p-erro">Nenhum certificado digital cadastrado. {admin ? 'Envie o certificado A1 em Configurações › Nota fiscal.' : 'Peça ao administrador para enviar o certificado A1 em Configurações.'}</p>}
      {info && !semCert && (nova
        ? <NovaNota cfg={cfg} clientes={clientes} produtos={produtos} despescas={despescas} notas={notas || []} codViveiro={codViveiro}
            onCliente={(c) => setClientes((l) => l.map((x) => (x.id === c.id ? c : x)))}
            onFim={() => { setNova(false); carregar() }} />
        : <div className="e-acoes"><button className="e-primario" onClick={() => setNova(true)}>＋ Emitir nota fiscal</button><button onClick={carregar}>Atualizar</button></div>)}
      {notas && <ListaNotas notas={notas} clientes={clientes} despescas={despescas} codViveiro={codViveiro} onAlterado={carregar} />}
    </div>
  )
}

// ---------------- nova nota ----------------
function NovaNota({ cfg, clientes, produtos, despescas, notas, codViveiro, onCliente, onFim }) {
  const comNota = new Set(notas.filter((n) => ['autorizada', 'processando'].includes(n.status)).map((n) => n.despesca_id))
  const livres = despescas.filter((d) => !comNota.has(d.id))
  const [desp, setDesp] = useState('')
  const [clienteId, setClienteId] = useState('')
  const [itens, setItens] = useState([{ codigo: produtos[0]?.codigo || '', quantidade: '', valor_unit: '' }])
  const [frete, setFrete] = useState(String(cfg.padroes?.mod_frete ?? 1))
  const [volumes, setVolumes] = useState('')
  const [pesoB, setPesoB] = useState('')
  const [forma, setForma] = useState(cfg.padroes?.forma_pagamento || '15')
  const [venc, setVenc] = useState('')
  const [info, setInfo] = useState(cfg.padroes?.info_complementar || '')
  const [conf, setConf] = useState(false)
  const [enviando, setEnviando] = useState(false)
  const [res, setRes] = useState(null)
  const cli = clientes.find((c) => c.id === clienteId)
  const escolheDesp = (id) => {
    setDesp(id); setConf(false)
    const d = despescas.find((x) => x.id === id)
    if (!d) return
    const pv = d.previsoes_despesca
    if (pv?.cliente_id) setClienteId(pv.cliente_id)
    setVenc(pv?.vencimento || '')
    setItens([{ codigo: produtos[0]?.codigo || '', quantidade: txt(Number(d.biomassa_kg)), valor_unit: (d.preco_kg ?? pv?.preco_kg_prev) != null ? txt(Number(d.preco_kg ?? pv.preco_kg_prev)) : '' }])
    setPesoB(txt(Number(d.biomassa_kg)))
    setInfo((x) => x || `Despesca ${codViveiro(d.ciclo_id)} de ${d.data.split('-').reverse().join('/')}.`)
  }
  const muda = (i, k, v) => { setConf(false); setItens((l) => l.map((x, j) => (j === i ? { ...x, [k]: v } : x))) }
  const interna = !cli?.uf || cli.uf === cfg.emitente?.uf
  const calc = itens.map((it) => {
    const p = produtos.find((x) => x.codigo === it.codigo)
    const q = num(it.quantidade), vu = num(it.valor_unit)
    const v = q > 0 && vu > 0 ? Math.round(q * vu * 100) / 100 : 0
    const aliq = p ? Number(interna ? p.aliq_icms : p.aliq_icms_inter) : 0
    return { it, p, q, vu, v, aliq, icms: Math.round(v * aliq) / 100, cfop: p ? (interna ? p.cfop_interna : p.cfop_interestadual) : '' }
  })
  const total = calc.reduce((s, c) => s + c.v, 0), totIcms = calc.reduce((s, c) => s + c.icms, 0)
  // IBS/CBS (reforma tributária): destacados por item, não somam no total em 2026 — mesma conta do XML
  const pad = cfg?.padroes || {}
  const rf = pad.ibscbs === false || pad.ibscbs === 'false' ? null : { uf: Number(pad.p_ibs_uf ?? 0.1), mun: Number(pad.p_ibs_mun ?? 0), cbs: Number(pad.p_cbs ?? 0.9) }
  const somaRf = (k) => calc.reduce((s, c) => s + Math.round(c.v * rf[k]) / 100, 0)
  const faltaCad = cli ? faltandoFiscal(cli) : []
  const problemas = []
  if (!cli) problemas.push('escolha o cliente')
  else if (faltaCad.length) problemas.push(`complete o cadastro fiscal do cliente (${faltaCad.join(', ')})`)
  if (calc.some((c) => !c.p || !(c.q > 0) || !(c.vu > 0))) problemas.push('informe produto, quantidade e preço de cada item')
  // venda não é "Sem pagamento": com essa forma a nota sai sem duplicata/vencimento e com valor pago zero (aconteceu na NF 52)
  if (forma === '90') problemas.push('em venda, escolha a forma de pagamento (boleto, depósito, transferência, PIX…): "Sem pagamento" tira a duplicata e o vencimento da nota')
  const emitir = async () => {
    if (!conf) return setConf(true)
    setEnviando(true); setRes(null)
    try {
      const n = await nfe('emitir', { cliente_id: clienteId, despesca_id: desp || null, previsao_id: despescas.find((d) => d.id === desp)?.previsao_id || null,
        itens: calc.map((c) => ({ codigo: c.p.codigo, quantidade: c.q, valor_unit: c.vu })),
        transporte: { mod_frete: Number(frete), volumes: num(volumes) || null, peso_bruto: num(pesoB) || null, especie: 'VOLUMES' },
        pagamento: { forma, forma_nome: FORMAS_PAG[forma] || null, vencimento: venc || null }, info_complementar: info.trim() || null })
      setRes({ ok: n.status === 'autorizada', nota: n })
    } catch (e) { setRes({ ok: false, erro: e.message }) } finally { setEnviando(false); setConf(false) }
  }
  if (res?.nota?.status === 'autorizada') return (
    <section className="p-bloco nf-ok">
      <h2>Nota autorizada</h2>
      <p>✅ NF-e nº <b>{res.nota.numero}</b> série {res.nota.serie} — {reais(res.nota.valor_total)} — protocolo {res.nota.protocolo}</p>
      <div className="e-acoes"><BotoesArquivo nota={res.nota} /><button onClick={onFim}>Concluir</button></div>
      {res.nota.ambiente === 1 && <ReceitaApresentame nota={res.nota} aberto />}
    </section>
  )
  return (
    <section className="p-bloco">
      <h2>Emitir nota fiscal de produto</h2>
      <div className="nf-grade">
        <label className="nf-campo"><span>A partir da despesca (opcional)</span>
          <select value={desp} onChange={(e) => escolheDesp(e.target.value)}>
            <option value="">— nota avulsa —</option>
            {livres.map((d) => <option key={d.id} value={d.id}>{codViveiro(d.ciclo_id) || 'ciclo encerrado'} · {d.data.split('-').reverse().join('/')} · {fmt(Number(d.biomassa_kg), 0)} kg ({d.tipo})</option>)}
          </select></label>
        <label className="nf-campo"><span>Cliente</span>
          <select value={clienteId} onChange={(e) => { setClienteId(e.target.value); setConf(false) }}>
            <option value="">— escolha —</option>
            {clientes.map((c) => <option key={c.id} value={c.id}>{c.nome}{faltandoFiscal(c).length ? ' (cadastro fiscal incompleto)' : ''}</option>)}
          </select></label>
      </div>
      {cli && <ClienteFiscal key={cli.id} cliente={cli} onSalvo={onCliente} aberto={faltaCad.length > 0} />}

      <div className="p-tabela"><table className="e-plano nf-itens">
        <thead><tr><th>Produto</th><th className="n">Quantidade</th><th className="n">Preço unit. (R$)</th><th className="n">Valor</th><th>CFOP</th><th className="n">ICMS</th><th /></tr></thead>
        <tbody>{calc.map((c, i) => (
          <tr key={i}>
            <td><select value={c.it.codigo} onChange={(e) => muda(i, 'codigo', e.target.value)}>
              {produtos.map((p) => <option key={p.codigo} value={p.codigo}>{p.codigo} · {p.descricao}</option>)}</select></td>
            <td className="n"><input className="e-num" inputMode="decimal" value={c.it.quantidade} onChange={(e) => muda(i, 'quantidade', e.target.value)} /> {c.p?.unidade}</td>
            <td className="n"><input className="e-num" inputMode="decimal" value={c.it.valor_unit} onChange={(e) => muda(i, 'valor_unit', e.target.value)} /></td>
            <td className="n"><b>{reais(c.v)}</b></td><td>{c.cfop}</td><td className="n">{fmt(c.aliq, 0)}% · {reais(c.icms)}</td>
            <td>{itens.length > 1 && <button className="e-link" onClick={() => setItens((l) => l.filter((_, j) => j !== i))}>remover</button>}</td>
          </tr>))}</tbody>
        <tfoot><tr><td><button className="e-link" onClick={() => setItens((l) => [...l, { codigo: produtos[0]?.codigo || '', quantidade: '', valor_unit: '' }])}>+ item</button></td>
          <td colSpan={2} className="n"><b>Total da nota</b></td><td className="n"><b>{reais(total)}</b></td><td /><td className="n">{reais(totIcms)}</td><td /></tr></tfoot>
      </table></div>
      {rf && total > 0 && <p className="p-nota">IBS/CBS destacados na nota (não somam no total em 2026): IBS estadual {fmt(rf.uf, 2)}% = <b>{reais(somaRf('uf'))}</b> ·
        IBS municipal {fmt(rf.mun, 2)}% = <b>{reais(somaRf('mun'))}</b> · CBS {fmt(rf.cbs, 2)}% = <b>{reais(somaRf('cbs'))}</b> · PIS/COFINS CST 01 alíquota zero.</p>}

      <div className="nf-grade">
        <label className="nf-campo"><span>Frete</span><select value={frete} onChange={(e) => setFrete(e.target.value)}>
          {Object.entries(FRETES).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></label>
        <label className="nf-campo"><span>Volumes (caixas)</span><input inputMode="numeric" value={volumes} onChange={(e) => setVolumes(e.target.value)} placeholder="ex.: 197" /></label>
        <label className="nf-campo"><span>Peso bruto (kg)</span><input inputMode="decimal" value={pesoB} onChange={(e) => setPesoB(e.target.value)} /></label>
        <label className="nf-campo"><span>Pagamento</span><select value={forma} onChange={(e) => setForma(e.target.value)}>
          {Object.entries(FORMAS_PAG).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></label>
        <label className="nf-campo"><span>Vencimento{desp && despescas.find((d) => d.id === desp)?.previsoes_despesca?.vencimento ? ' (da previsão)' : ''}</span>
          <input type="date" value={venc} min={hoje()} onChange={(e) => { setVenc(e.target.value); setConf(false) }} /></label>
      </div>
      {!venc && <p className="p-nota">Sem vencimento a nota sai sem duplicata, e o contas a receber no Apresenta.me vence na data da emissão.</p>}
      <label className="nf-campo"><span>Informações complementares (saem no DANFE)</span>
        <textarea rows={2} value={info} onChange={(e) => setInfo(e.target.value)} maxLength={2000} /></label>

      {res && !res.nota?.status && <p className="p-erro">{res.erro}</p>}
      {res?.nota && res.nota.status !== 'autorizada' && <p className="p-erro">NF-e nº {res.nota.numero}: {STATUS[res.nota.status]?.[1]} — {res.nota.motivo}. Corrija e use “Reenviar” na lista, ou inutilize o número.</p>}
      {problemas.length > 0 && <p className="p-msg ruim">Falta: {problemas.join('; ')}.</p>}
      {conf && <p className="p-msg">Confira: {cli?.nome} · {reais(total)}{venc ? ` · vence ${venc.split('-').reverse().join('/')}` : ''} · {cfg.ambiente === 2 ? 'ambiente de TESTES' : 'PRODUÇÃO (vale como nota fiscal)'}. Toque de novo para emitir.</p>}
      <div className="e-acoes">
        <button className="e-primario" disabled={problemas.length > 0 || enviando} onClick={emitir}>{enviando ? 'Enviando à SEFAZ…' : conf ? 'Confirmar e emitir' : 'Emitir NF-e'}</button>
        <button onClick={onFim}>Cancelar</button>
      </div>
    </section>
  )
}

export function faltandoFiscal(c) {
  const f = []
  if (![11, 14].includes(so(c.documento).length)) f.push('CPF/CNPJ')
  if (!c.logradouro) f.push('endereço')
  if (!c.bairro) f.push('bairro')
  if (so(c.cep).length !== 8) f.push('CEP')
  if (!c.cidade) f.push('município')
  if (so(c.cod_municipio).length !== 7) f.push('código IBGE')
  if (!c.uf) f.push('UF')
  if (!c.ind_ie) f.push('situação da IE')
  else if (Number(c.ind_ie) === 1 && !so(c.ie)) f.push('inscrição estadual')
  return f
}

// cadastro fiscal do cliente (busca os dados pelo CNPJ na BrasilAPI, no navegador)
function ClienteFiscal({ cliente, onSalvo, aberto: aberto0 }) {
  const [aberto, setAberto] = useState(aberto0)
  const [d, setD] = useState(() => ({ documento: cliente.documento || '', ie: cliente.ie || '', ind_ie: cliente.ind_ie ? String(cliente.ind_ie) : '',
    logradouro: cliente.logradouro || '', numero: cliente.numero || '', complemento: cliente.complemento || '', bairro: cliente.bairro || '', cep: cliente.cep || '',
    cidade: cliente.cidade || '', cod_municipio: cliente.cod_municipio || '', uf: cliente.uf || '', email: cliente.email || '', telefone: cliente.telefone || '' }))
  const [msg, setMsg] = useState(null)
  const set = (k) => (e) => setD((o) => ({ ...o, [k]: e.target.value }))
  const buscar = async () => {
    setMsg(null)
    const c = so(d.documento)
    if (c.length !== 14) return setMsg('Informe um CNPJ com 14 dígitos para buscar.')
    try {
      const r = await fetch(`https://brasilapi.com.br/api/cnpj/v1/${c}`)
      if (!r.ok) throw new Error(r.status === 404 ? 'CNPJ não encontrado' : `erro ${r.status}`)
      const j = await r.json()
      setD((o) => ({ ...o, logradouro: [j.descricao_tipo_de_logradouro, j.logradouro].filter(Boolean).join(' ') || o.logradouro, numero: j.numero || o.numero,
        complemento: j.complemento || o.complemento, bairro: j.bairro || o.bairro, cep: j.cep || o.cep, cidade: j.municipio || o.cidade,
        cod_municipio: j.codigo_municipio_ibge ? String(j.codigo_municipio_ibge) : o.cod_municipio, uf: j.uf || o.uf, email: o.email || j.email || '' }))
      setMsg('Endereço preenchido pela Receita Federal. A inscrição estadual não vem da Receita: confira e preencha.')
    } catch (e) { setMsg('Não consegui buscar o CNPJ: ' + e.message) }
  }
  const salvar = async () => {
    setMsg(null)
    const dados = { ...d, ind_ie: d.ind_ie ? Number(d.ind_ie) : null, cep: so(d.cep) || null, cod_municipio: so(d.cod_municipio) || null, uf: d.uf || null }
    const { data, error } = await supabase.from('clientes').update(dados).eq('id', cliente.id).select().single()
    if (error) return setMsg('Não foi possível salvar: ' + error.message)
    onSalvo(data); setMsg('Cadastro fiscal salvo.')
  }
  const falta = faltandoFiscal({ ...d, ind_ie: d.ind_ie })
  if (!aberto) return <p className="p-nota">Cadastro fiscal: {docFmt(cliente.documento)} · {cliente.cidade}/{cliente.uf} · <button className="e-link" onClick={() => setAberto(true)}>ver / corrigir</button></p>
  return (
    <div className="nf-cliente">
      <b>Cadastro fiscal de {cliente.nome}</b>
      <div className="nf-grade">
        <label className="nf-campo"><span>CPF/CNPJ</span><span className="nf-linha"><input value={d.documento} onChange={set('documento')} />
          <button type="button" className="e-link" onClick={buscar}>buscar pelo CNPJ</button></span></label>
        <label className="nf-campo"><span>Situação da IE</span><select value={d.ind_ie} onChange={set('ind_ie')}>
          <option value="">— escolha —</option><option value="1">Contribuinte do ICMS (tem IE)</option><option value="2">Contribuinte isento de IE</option><option value="9">Não contribuinte (pessoa física, consumidor)</option></select></label>
        <label className="nf-campo"><span>Inscrição estadual</span><input value={d.ie} onChange={set('ie')} disabled={d.ind_ie !== '1'} /></label>
        <label className="nf-campo nf-largo"><span>Endereço (rua)</span><input value={d.logradouro} onChange={set('logradouro')} /></label>
        <label className="nf-campo"><span>Número</span><input value={d.numero} onChange={set('numero')} /></label>
        <label className="nf-campo"><span>Complemento</span><input value={d.complemento} onChange={set('complemento')} /></label>
        <label className="nf-campo"><span>Bairro</span><input value={d.bairro} onChange={set('bairro')} /></label>
        <label className="nf-campo"><span>CEP</span><input value={d.cep} onChange={set('cep')} inputMode="numeric" /></label>
        <label className="nf-campo"><span>Município</span><input value={d.cidade} onChange={set('cidade')} /></label>
        <label className="nf-campo"><span>Código IBGE do município</span><input value={d.cod_municipio} onChange={set('cod_municipio')} inputMode="numeric" placeholder="7 dígitos" /></label>
        <label className="nf-campo"><span>UF</span><select value={d.uf} onChange={set('uf')}><option value="">—</option>{UFS.map((u) => <option key={u}>{u}</option>)}</select></label>
        <label className="nf-campo"><span>E-mail (recebe a nota)</span><input value={d.email} onChange={set('email')} /></label>
        <label className="nf-campo"><span>Telefone</span><input value={d.telefone} onChange={set('telefone')} /></label>
      </div>
      {falta.length > 0 && <p className="p-msg ruim">Falta: {falta.join(', ')}.</p>}
      {msg && <p className="p-msg">{msg}</p>}
      <div className="e-acoes"><button className="e-primario" onClick={salvar}>Salvar cadastro fiscal</button><button onClick={() => setAberto(false)}>Fechar</button></div>
    </div>
  )
}

function BotoesArquivo({ nota }) {
  const [msg, setMsg] = useState(null)
  const danfe = async () => {
    setMsg(null)
    try {
      const r = await nfe('danfe', { nota_id: nota.id })
      const bin = Uint8Array.from(atob(r.pdf_base64), (c) => c.charCodeAt(0))
      baixarArquivo(r.nome, new Blob([bin], { type: 'application/pdf' }))
    } catch (e) { setMsg(e.message) }
  }
  const xml = async () => {
    setMsg(null)
    try { const r = await nfe('xml', { nota_id: nota.id }); baixarArquivo(r.nome, r.xml, 'application/xml') } catch (e) { setMsg(e.message) }
  }
  return <>
    <button onClick={danfe}>📄 DANFE</button><button onClick={xml}>XML</button>
    {msg && <span className="p-msg ruim">{msg}</span>}
  </>
}

// ---------------- lista ----------------
function ListaNotas({ notas, codViveiro, despescas, onAlterado }) {
  const [aberta, setAberta] = useState(null)
  const [filtro, setFiltro] = useState('todas')
  const lista = notas.filter((n) => filtro === 'todas' || n.status === filtro)
  const desp = useMemo(() => Object.fromEntries(despescas.map((d) => [d.id, d])), [despescas])
  return (
    <section className="p-bloco">
      <h2>Notas emitidas</h2>
      <div className="chips-v">{['todas', 'autorizada', 'rejeitada', 'processando', 'cancelada'].map((f) => (
        <button key={f} className={filtro === f ? 'sel' : ''} onClick={() => setFiltro(f)}>{{ todas: 'Todas', autorizada: 'Autorizadas', rejeitada: 'Rejeitadas', processando: 'Em processamento', cancelada: 'Canceladas' }[f]}</button>))}</div>
      {lista.length === 0 ? <p className="p-vazio">Nenhuma nota.</p> : (
        <div className="p-tabela"><table>
          <thead><tr><th>Nº</th><th>Emissão</th><th>Cliente</th><th>Despesca</th><th className="n">Valor</th><th className="n">ICMS</th><th>Situação</th><th>Ambiente</th><th>Apresenta.me</th><th>Emitida por</th><th /></tr></thead>
          <tbody>{lista.map((n) => (<Fragment key={n.id}>
            <tr className={`clicavel ${aberta === n.id ? 'sel' : ''}`} onClick={() => setAberta(aberta === n.id ? null : n.id)}>
              <td><b>{n.numero}</b><small className="fonte"> s.{n.serie}</small></td><td>{dataBR(n.emitida_em)}</td><td>{n.destinatario?.nome}</td>
              <td>{n.despesca_id && desp[n.despesca_id] ? `${codViveiro(desp[n.despesca_id].ciclo_id)} ${desp[n.despesca_id].data.split('-').reverse().join('/').slice(0, 5)}` : ''}</td>
              <td className="n">{reais(n.valor_total)}</td><td className="n">{reais(n.valor_icms)}</td>
              <td className={n.status === 'rejeitada' || n.status === 'denegada' ? 'ruim' : ''}>{STATUS[n.status]?.[0]} {STATUS[n.status]?.[1]}</td>
              <td>{n.ambiente === 2 ? 'testes' : 'produção'}</td>
              <td>{n.apresentame_id ? <span className="nf-apm">✓ #{n.apresentame_id}</span> : n.ambiente === 1 && n.status === 'autorizada' ? <span className="nf-apm falta">a lançar</span> : ''}</td>
              <td>{n.lancado_por}</td><td><button className="e-link">{aberta === n.id ? 'fechar' : 'abrir'}</button></td>
            </tr>
            {aberta === n.id && <tr><td colSpan={11} className="nf-detalhe"><DetalheNota nota={n} onAlterado={onAlterado} /></td></tr>}
          </Fragment>))}</tbody>
        </table></div>
      )}
    </section>
  )
}

function DetalheNota({ nota, onAlterado }) {
  const [eventos, setEventos] = useState(null)
  useEffect(() => {
    supabase.from('nfe_eventos').select('id, tipo, seq, texto, protocolo, cstat, motivo, lancado_por, criado_em').eq('nota_id', nota.id).order('criado_em')
      .then(({ data }) => setEventos(data || []))
  }, [nota.id, nota.status])
  const [acao, setAcao] = useState(null)       // 'cancelar' | 'cce' | 'inutilizar'
  const [texto, setTexto] = useState('')
  const [msg, setMsg] = useState(null)
  const [ocupado, setOcupado] = useState(false)
  const roda = async (nome, dados, ok) => {
    setOcupado(true); setMsg(null)
    try { const r = await nfe(nome, dados); setMsg({ ok: true, texto: ok(r) }); setAcao(null); setTexto(''); onAlterado() } catch (e) { setMsg({ ok: false, texto: e.message }) } finally { setOcupado(false) }
  }
  const horas = nota.autorizada_em ? (Date.now() - new Date(nota.autorizada_em)) / 36e5 : 0
  return (
    <div className="nf-det">
      <p>Chave <code>{nota.chave}</code>{nota.protocolo ? ` · protocolo ${nota.protocolo}` : ''}{nota.autorizada_em ? ` · autorizada em ${dataBR(nota.autorizada_em)}` : ''}</p>
      {nota.motivo && <p className={nota.status === 'autorizada' ? '' : 'ruim'}>SEFAZ: {nota.cstat ? `${nota.cstat} — ` : ''}{nota.motivo}</p>}
      <p>{(nota.itens || []).map((i) => `${i.descricao}: ${fmt(i.quantidade, 3)} ${i.unidade} × ${reais(i.valor_unit)}`).join(' · ')}</p>
      <div className="e-acoes">
        {nota.status !== 'processando' && <BotoesArquivo nota={nota} />}
        {['processando', 'autorizada'].includes(nota.status) && <button disabled={ocupado} onClick={() => roda('consultar', { nota_id: nota.id }, (r) => `SEFAZ: ${r.cStat || ''} ${r.motivo || r.status}`)}>Consultar na SEFAZ</button>}
        {nota.status === 'rejeitada' && <button disabled={ocupado} onClick={() => roda('emitir', { reenviar_id: nota.id, cliente_id: nota.cliente_id, despesca_id: nota.despesca_id,
          itens: nota.itens.map((i) => ({ codigo: i.codigo, quantidade: i.quantidade, valor_unit: i.valor_unit })) }, (r) => r.status === 'autorizada' ? `Autorizada · protocolo ${r.protocolo}` : `${r.status}: ${r.motivo}`)}>Reenviar (mesmo número)</button>}
        {nota.status === 'rejeitada' && <button onClick={() => setAcao('inutilizar')}>Inutilizar o número</button>}
        {nota.status === 'autorizada' && <button onClick={() => setAcao('cce')}>Carta de correção</button>}
        {nota.status === 'autorizada' && <button onClick={() => setAcao('cancelar')} title={horas > 24 ? 'Passou de 24 h: a SEFAZ pode recusar o cancelamento' : ''}>Cancelar nota</button>}
      </div>
      {nota.ambiente === 1 && nota.status === 'autorizada' && <ReceitaApresentame nota={nota} onAlterado={onAlterado} />}
      {eventos?.length > 0 && (
        <div className="nf-eventos">
          <b>Eventos da nota</b>
          {eventos.map((ev) => <ItemEvento key={ev.id} ev={ev} />)}
        </div>
      )}
      {acao && (
        <div className="nf-evento">
          <label className="nf-campo"><span>{acao === 'cancelar' ? 'Motivo do cancelamento (mín. 15 letras)' : acao === 'cce' ? 'Texto da correção (mín. 15 letras; não pode mudar valores, quantidade, cliente nem data)' : 'Motivo da inutilização (mín. 15 letras)'}</span>
            <textarea rows={2} value={texto} onChange={(e) => setTexto(e.target.value)} /></label>
          {acao === 'cancelar' && horas > 24 && <p className="p-msg ruim">A nota foi autorizada há mais de 24 horas: a SEFAZ pode não aceitar o cancelamento.</p>}
          <div className="e-acoes">
            <button className="e-primario" disabled={ocupado || texto.trim().length < 15} onClick={() => acao === 'cancelar'
              ? roda('cancelar', { nota_id: nota.id, justificativa: texto }, (r) => `Cancelada · protocolo ${r.protocolo}`)
              : acao === 'cce' ? roda('cce', { nota_id: nota.id, texto }, (r) => `Carta de correção nº ${r.seq} registrada · protocolo ${r.protocolo}`)
                : roda('inutilizar', { nota_id: nota.id, justificativa: texto }, (r) => `Número inutilizado · protocolo ${r.protocolo}`)}>
              {ocupado ? 'Enviando…' : acao === 'cancelar' ? 'Cancelar a nota na SEFAZ' : acao === 'cce' ? 'Enviar carta de correção' : 'Inutilizar na SEFAZ'}</button>
            <button onClick={() => { setAcao(null); setTexto('') }}>Voltar</button>
          </div>
        </div>
      )}
      {msg && <p className={`p-msg ${msg.ok ? '' : 'ruim'}`}>{msg.texto}</p>}
    </div>
  )
}

// Contas a receber no Apresenta.me (09/12/2026): receita da Barra Maricultura, plano Venda de camarão, com o cliente, o vencimento
// (da nota/previsão) e o DANFE anexado (o Apresenta.me recusa XML; a chave vai nas observações). Quem grava é a Edge Function "apresentame" (a chave fica no servidor).
const FORMAS_APM = { ticket: 'Boleto', pix: 'PIX', deposit: 'Depósito', ted: 'DOC / TED', cash: 'Dinheiro', check: 'Cheque' }
const PAG_APM = { '15': 'ticket', '16': 'deposit', '18': 'ted', '17': 'pix', '01': 'cash' }
export function ReceitaApresentame({ nota, onAlterado, aberto = false }) {
  const [abrir, setAbrir] = useState(aberto)
  const [contas, setContas] = useState(null)
  const [conta, setConta] = useState('')
  const [forma, setForma] = useState(PAG_APM[nota.pagamento?.forma] || 'ticket')
  const [venc, setVenc] = useState(nota.pagamento?.vencimento || String(nota.emitida_em || '').slice(0, 10))
  const [estado, setEstado] = useState(null)
  const [feito, setFeito] = useState(nota.apresentame_id ? { apresentame_id: nota.apresentame_id } : null)
  useEffect(() => {
    if (!abrir || contas || feito) return
    apresentameFn('contas').then((r) => {
      setContas(r.contas)
      if (!r.pode_gravar) setEstado({ erro: 'A chave do Apresenta.me não pode criar lançamentos: ' + r.motivo })
      const pad = r.padrao?.conta_id && r.contas.some((c) => c.id === r.padrao.conta_id) ? r.padrao.conta_id : r.contas.find((c) => c.tipo !== 'box')?.id
      if (pad) setConta(String(pad))
      if (r.padrao?.forma && !PAG_APM[nota.pagamento?.forma]) setForma(r.padrao.forma)
    }).catch((e) => setEstado({ erro: e.message }))
  }, [abrir]) // eslint-disable-line
  const danfe64 = async () => (await nfe('danfe', { nota_id: nota.id })).pdf_base64
  const lancar = async () => {
    setEstado({ ocupado: true })
    try {
      const r = await apresentameFn('receita', { nota_id: nota.id, conta_id: Number(conta), forma, vencimento: venc, danfe_base64: await danfe64() })
      setFeito(r); setEstado(null); onAlterado?.()
    } catch (e) { setEstado({ erro: e.message }) }
  }
  const reanexar = async () => {
    setEstado({ ocupado: true })
    try { const r = await apresentameFn('anexos', { nota_id: nota.id, danfe_base64: await danfe64() }); setFeito((f) => ({ ...f, anexos: r.anexos })); setEstado(null) }
    catch (e) { setEstado({ erro: e.message }) }
  }
  const link = (id) => `https://a.apresenta.me/v/financial/extract?search[noDate]=1&search[advanced][smart]=${id}&open=${id}`
  if (feito) return (
    <div className="nf-apm-box ok">
      <b>💰 Contas a receber no Apresenta.me</b>
      <p>Lançamento <a href={link(feito.apresentame_id)} target="_blank" rel="noreferrer">#{feito.apresentame_id}</a>
        {feito.vencimento ? ` · vence em ${feito.vencimento.split('-').reverse().join('/')}` : ''}
        {nota.apresentame_por ? ` · lançado por ${nota.apresentame_por}${nota.apresentame_em ? ' em ' + dataBR(nota.apresentame_em) : ''}` : ''}
        {feito.pessoa_nova ? ' · cliente cadastrado no Apresenta.me' : ''}</p>
      {feito.anexos && (feito.anexos.ok ? <p>📎 DANFE (PDF) anexado.</p>
        : <p className="p-msg ruim">Os anexos não foram: {feito.anexos.erro}. <button className="e-link" onClick={reanexar}>Tentar de novo</button></p>)}
      {!feito.anexos && <button className="e-link" onClick={reanexar} disabled={estado?.ocupado}>Reenviar DANFE</button>}
      {estado?.erro && <p className="p-msg ruim">{estado.erro}</p>}
    </div>
  )
  if (!abrir) return <div className="e-acoes"><button onClick={() => setAbrir(true)}>💰 Lançar no Apresenta.me</button></div>
  return (
    <div className="nf-apm-box">
      <b>💰 Lançar contas a receber no Apresenta.me</b>
      <p className="p-nota">Receita da Barra Maricultura · plano Venda de camarão · {nota.destinatario?.nome} · {reais(nota.valor_total)} · com o DANFE (PDF) anexado e a chave da nota nas observações (o Apresenta.me não aceita arquivo XML).</p>
      <div className="nf-grade">
        <label className="nf-campo"><span>Conta onde entra o dinheiro</span>
          <select value={conta} onChange={(e) => setConta(e.target.value)} disabled={!contas}>
            {!contas && <option>carregando…</option>}
            {contas?.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}</select></label>
        <label className="nf-campo"><span>Forma</span><select value={forma} onChange={(e) => setForma(e.target.value)}>
          {Object.entries(FORMAS_APM).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></label>
        <label className="nf-campo"><span>Vencimento</span><input type="date" value={venc} onChange={(e) => setVenc(e.target.value)} /></label>
      </div>
      {estado?.erro && <p className="p-msg ruim">{estado.erro}</p>}
      <div className="e-acoes">
        <button className="e-primario" disabled={!conta || !venc || estado?.ocupado} onClick={lancar}>{estado?.ocupado ? 'Lançando…' : 'Lançar no Apresenta.me'}</button>
        {!aberto && <button onClick={() => setAbrir(false)}>Voltar</button>}
      </div>
    </div>
  )
}

function ItemEvento({ ev }) {
  const [msg, setMsg] = useState(null)
  const ok = ['135', '136', '155'].includes(ev.cstat)
  const baixa = async (formato) => {
    setMsg(null)
    try {
      const r = await nfe('evento', { evento_id: ev.id, formato })
      if (formato === 'xml') return baixarArquivo(r.nome, r.xml, 'application/xml')
      const bin = Uint8Array.from(atob(r.pdf_base64), (c) => c.charCodeAt(0))
      baixarArquivo(r.nome, new Blob([bin], { type: 'application/pdf' }))
    } catch (e) { setMsg(e.message) }
  }
  return (
    <div className="nf-ev">
      <span>{ev.tipo === 'cce' ? `✉️ Carta de correção nº ${ev.seq}` : ev.tipo === 'cancelamento' ? '🚫 Cancelamento' : '➖ Inutilização'} · {dataBR(ev.criado_em)} · {ev.lancado_por}
        {ok ? ` · protocolo ${ev.protocolo}` : <b className="ruim"> · não registrado: {ev.cstat} {ev.motivo}</b>}
        <br /><small>“{ev.texto}”</small></span>
      {ok && <span className="nf-ev-bt"><button onClick={() => baixa('pdf')}>🖨️ Imprimir (PDF)</button><button onClick={() => baixa('xml')}>XML</button></span>}
      {msg && <small className="ruim">{msg}</small>}
    </div>
  )
}

// ---------------- Configurações › Nota fiscal ----------------
export function ConfigFiscal({ online, admin }) {
  const [info, setInfo] = useState(null)
  const [prods, setProds] = useState(null)
  const [erro, setErro] = useState(null)
  const carregar = useCallback(async () => {
    if (MODO_DEMO || !online) return
    try {
      const [i, p] = await Promise.all([nfe('info'), supabase.from('produtos_fiscais').select('*').order('codigo')])
      if (p.error) throw p.error
      setInfo(i); setProds(p.data)
    } catch (e) { setErro(e.message) }
  }, [online])
  useEffect(() => { carregar() }, [carregar])
  if (MODO_DEMO) return null
  return (
    <section className="p-bloco">
      <h2>Nota fiscal (NF-e)</h2>
      {erro && <p className="p-erro">{erro}</p>}
      {!info && !erro && <p className="p-vazio">{online ? 'Carregando…' : 'Sem internet.'}</p>}
      {info && <div className="nf-config">
        <Certificado info={info} admin={admin} onAlterado={carregar} />
        <EmitenteForm cfg={info.config} admin={admin} onAlterado={carregar} />
        {prods && <ProdutosFiscais prods={prods} onAlterado={carregar} />}
      </div>}
    </section>
  )
}

function Certificado({ info, admin, onAlterado }) {
  const [arq, setArq] = useState(null)
  const [senha, setSenha] = useState('')
  const [msg, setMsg] = useState(null)
  const [ocupado, setOcupado] = useState(false)
  const c = info.certificado
  const enviar = async () => {
    setOcupado(true); setMsg(null)
    try {
      const buf = new Uint8Array(await arq.arrayBuffer())
      let bin = ''; buf.forEach((b) => (bin += String.fromCharCode(b)))
      const r = await nfe('certificado', { pfx_base64: btoa(bin), senha })
      setMsg({ ok: true, texto: `Certificado de ${r.titular} (CNPJ ${docFmt(r.cnpj)}) guardado, válido até ${new Date(r.valido_ate).toLocaleDateString('pt-BR')}.` })
      setArq(null); setSenha(''); onAlterado()
    } catch (e) { setMsg({ ok: false, texto: e.message }) } finally { setOcupado(false) }
  }
  const testar = async () => {
    setOcupado(true); setMsg(null)
    try { const r = await nfe('status'); setMsg({ ok: r.cStat === '107', texto: `SEFAZ (${r.ambiente === 2 ? 'testes' : 'produção'}): ${r.cStat} — ${r.motivo} (${r.tempo_ms} ms)` }) }
    catch (e) { setMsg({ ok: false, texto: e.message }) } finally { setOcupado(false) }
  }
  const dias = c ? Math.round((new Date(c.valido_ate) - Date.now()) / 864e5) : null
  return (
    <div className="nf-bloco">
      <b>Certificado digital A1</b>
      {c ? <p>{c.titular} · CNPJ {docFmt(c.cnpj)} · válido até {new Date(c.valido_ate).toLocaleDateString('pt-BR')}
        {dias < 30 && <span className="ruim"> (vence em {dias} dias)</span>} · enviado por {c.enviado_por} em {new Date(c.enviado_em).toLocaleDateString('pt-BR')}</p>
        : <p className="ruim">Nenhum certificado cadastrado.</p>}
      {admin && <div className="nf-grade">
        <label className="nf-campo"><span>{c ? 'Trocar o certificado (.pfx ou .p12)' : 'Arquivo do certificado (.pfx ou .p12)'}</span>
          <input type="file" accept=".pfx,.p12,application/x-pkcs12" onChange={(e) => setArq(e.target.files?.[0] || null)} /></label>
        <label className="nf-campo"><span>Senha do certificado</span><input type="password" value={senha} onChange={(e) => setSenha(e.target.value)} autoComplete="new-password" /></label>
      </div>}
      <div className="e-acoes">
        {admin && <button className="e-primario" disabled={!arq || !senha || ocupado} onClick={enviar}>{ocupado ? 'Enviando…' : 'Guardar certificado'}</button>}
        {c && <button disabled={ocupado} onClick={testar}>Testar conexão com a SEFAZ</button>}
      </div>
      {msg && <p className={`p-msg ${msg.ok ? '' : 'ruim'}`}>{msg.texto}</p>}
      <p className="p-nota">O certificado e a senha vão direto para o servidor, que confere a senha, o CNPJ e a validade e guarda tudo cifrado. Ninguém consegue baixá-lo de volta pelo sistema.</p>
    </div>
  )
}

function EmitenteForm({ cfg, admin, onAlterado }) {
  const [e, setE] = useState(cfg.emitente || {})
  const [p, setP] = useState(cfg.padroes || {})
  const [rt, setRt] = useState(cfg.resp_tecnico || {})
  const [amb, setAmb] = useState(cfg.ambiente)
  const [serie, setSerie] = useState(String(cfg.serie))
  const [prox, setProx] = useState(String(cfg.proximo_numero))
  const [confProd, setConfProd] = useState(false)
  const [msg, setMsg] = useState(null)
  const set = (fn, k) => (ev) => fn((o) => ({ ...o, [k]: ev.target.value }))
  const salvar = async () => {
    if (amb === 1 && cfg.ambiente !== 1 && !confProd) return setConfProd(true)
    setMsg(null)
    const pad = { ...p, ind_pres: Number(p.ind_pres ?? 0), mod_frete: Number(p.mod_frete ?? 1), ibscbs: p.ibscbs !== false && p.ibscbs !== 'false' }
    for (const k of ['p_ibs_uf', 'p_ibs_mun', 'p_cbs']) { const n = num(p[k] ?? 0); if (Number.isNaN(n) || n < 0) return setMsg({ ok: false, texto: 'Alíquota de IBS/CBS inválida' }); pad[k] = n ?? 0 }
    const { error } = await supabase.from('nfe_config').update({ emitente: { ...e, crt: Number(e.crt || 3) }, padroes: pad,
      resp_tecnico: rt.cnpj ? rt : null, ambiente: amb, serie: Number(serie), proximo_numero: Number(prox), atualizado_em: new Date().toISOString() }).eq('id', 1)
    if (error) return setMsg({ ok: false, texto: 'Não foi possível salvar: ' + error.message })
    setConfProd(false); setMsg({ ok: true, texto: 'Configuração salva.' }); onAlterado()
  }
  const campo = (rot, obj, fn, k, o = {}) => <label className={`nf-campo ${o.largo ? 'nf-largo' : ''}`}><span>{rot}</span><input value={obj[k] ?? ''} onChange={set(fn, k)} disabled={!admin} /></label>
  return (
    <div className="nf-bloco">
      <b>Emitente, numeração e padrões</b>
      <div className="nf-grade">
        <label className="nf-campo"><span>Ambiente</span><select value={amb} onChange={(ev) => { setAmb(Number(ev.target.value)); setConfProd(false) }} disabled={!admin}>
          <option value={2}>Testes (homologação) — sem valor fiscal</option><option value={1}>Produção — notas com valor fiscal</option></select></label>
        <label className="nf-campo"><span>Série</span><input value={serie} onChange={(ev) => setSerie(ev.target.value.replace(/\D/g, ''))} disabled={!admin} /></label>
        <label className="nf-campo"><span>Próximo número (produção)</span><input value={prox} onChange={(ev) => setProx(ev.target.value.replace(/\D/g, ''))} disabled={!admin} /></label>
      </div>
      <div className="nf-grade">
        {campo('Razão social', e, setE, 'razao', { largo: true })}{campo('CNPJ', e, setE, 'cnpj')}{campo('Inscrição estadual', e, setE, 'ie')}
        {campo('Endereço', e, setE, 'logradouro', { largo: true })}{campo('Número', e, setE, 'numero')}{campo('Complemento', e, setE, 'complemento')}
        {campo('Bairro', e, setE, 'bairro')}{campo('Município', e, setE, 'municipio')}{campo('Código IBGE', e, setE, 'cod_municipio')}{campo('UF', e, setE, 'uf')}
        {campo('CEP', e, setE, 'cep')}{campo('Telefone', e, setE, 'fone')}
      </div>
      <div className="nf-grade">
        {campo('Natureza da operação', p, setP, 'natureza')}
        <label className="nf-campo"><span>Pagamento padrão</span><select value={p.forma_pagamento || '15'} onChange={set(setP, 'forma_pagamento')} disabled={!admin}>
          {Object.entries(FORMAS_PAG).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></label>
        <label className="nf-campo"><span>Frete padrão</span><select value={p.mod_frete ?? 1} onChange={set(setP, 'mod_frete')} disabled={!admin}>
          {Object.entries(FRETES).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></label>
        {campo('Informações complementares padrão', p, setP, 'info_complementar', { largo: true })}
      </div>
      <div className="nf-grade">
        <label className="nf-campo"><span>Reforma tributária (IBS/CBS)</span><select value={p.ibscbs === false || p.ibscbs === 'false' ? 'false' : 'true'} onChange={set(setP, 'ibscbs')} disabled={!admin}>
          <option value="true">Informar na nota (como a NF 48)</option><option value="false">Não informar</option></select></label>
        <label className="nf-campo"><span>IBS estadual %</span><input value={txt(p.p_ibs_uf ?? 0.1)} onChange={set(setP, 'p_ibs_uf')} disabled={!admin} /></label>
        <label className="nf-campo"><span>IBS municipal %</span><input value={txt(p.p_ibs_mun ?? 0)} onChange={set(setP, 'p_ibs_mun')} disabled={!admin} /></label>
        <label className="nf-campo"><span>CBS %</span><input value={txt(p.p_cbs ?? 0.9)} onChange={set(setP, 'p_cbs')} disabled={!admin} /></label>
      </div>
      <div className="nf-grade">
        {campo('Responsável técnico: CNPJ', rt, setRt, 'cnpj')}{campo('Contato', rt, setRt, 'contato')}{campo('E-mail', rt, setRt, 'email')}{campo('Telefone', rt, setRt, 'fone')}
      </div>
      {confProd && <p className="p-msg ruim">Atenção: em PRODUÇÃO as notas valem como documento fiscal e usam a série {serie} a partir do nº {prox}. Toque de novo em Salvar para confirmar.</p>}
      {admin && <div className="e-acoes"><button className="e-primario" onClick={salvar}>{confProd ? 'Confirmar e salvar' : 'Salvar'}</button></div>}
      {msg && <p className={`p-msg ${msg.ok ? '' : 'ruim'}`}>{msg.texto}</p>}
      <p className="p-nota">IBS/CBS: em 2026 as alíquotas são de teste (0,1% + 0,9%) e não somam no total da nota; mudam até 2033 — o contador avisa. Os testes (homologação) têm numeração própria e não gastam os números de produção. Responsável técnico: o sistema é da própria empresa — preencha se a SEFAZ exigir.</p>
    </div>
  )
}

function ProdutosFiscais({ prods, onAlterado }) {
  const [ed, setEd] = useState({})
  const [msg, setMsg] = useState(null)
  const [novo, setNovo] = useState(null)   // formulário de produto novo
  const NUM = new Set(['aliq_icms', 'aliq_icms_inter', 'pis_aliq', 'cofins_aliq'])
  const v = (p, k) => (ed[p.codigo]?.[k] ?? (NUM.has(k) ? txt(p[k]) : p[k]) ?? '')
  const set = (p, k) => (e) => setEd((o) => ({ ...o, [p.codigo]: { ...o[p.codigo], [k]: e.target.value } }))
  const salvar = async () => {
    setMsg(null)
    for (const [codigo, d] of Object.entries(ed)) {
      const dados = { ...d }
      for (const k of ['aliq_icms', 'aliq_icms_inter', 'pis_aliq', 'cofins_aliq']) if (k in dados) dados[k] = num(dados[k])
      const { error } = await supabase.from('produtos_fiscais').update(dados).eq('codigo', codigo)
      if (error) return setMsg({ ok: false, texto: `${codigo}: ${error.message}` })
    }
    setEd({}); setMsg({ ok: true, texto: 'Produtos salvos.' }); onAlterado()
  }
  const cols = [['descricao', 'Descrição', 'e-txt nf-desc'], ['ncm', 'NCM', 'nf-ncm'], ['unidade', 'Unid.'], ['cfop_interna', 'CFOP SE'], ['cfop_interestadual', 'CFOP outros estados'],
    ['aliq_icms', 'ICMS SE %'], ['aliq_icms_inter', 'ICMS outros %'], ['pis_cst', 'CST PIS'], ['cofins_cst', 'CST COFINS'],
    ['cst_ibscbs', 'CST IBS/CBS'], ['cclass_trib', 'Classif. trib.']]
  return (
    <div className="nf-bloco">
      <b>Produtos da nota (tributação — conferir com o contador)</b>
      <div className="p-tabela"><table className="e-plano">
        <thead><tr><th>Código</th>{cols.map(([, r]) => <th key={r}>{r}</th>)}<th /></tr></thead>
        <tbody>{prods.map((p) => {
          const ativo = (ed[p.codigo]?.ativo ?? p.ativo) !== false
          return <tr key={p.codigo} className={ativo ? '' : 'vazio'}><td><b>{p.codigo}</b>{!ativo && <small className="fonte"> inativo</small>}</td>{cols.map(([k, , c]) => (
            <td key={k}><input className={c || 'e-num'} value={v(p, k)} onChange={set(p, k)} /></td>))}
            <td><button type="button" className="e-link" onClick={() => setEd((o) => ({ ...o, [p.codigo]: { ...o[p.codigo], ativo: !ativo } }))}>{ativo ? 'desativar' : 'reativar'}</button></td></tr>
        })}</tbody>
      </table></div>
      {prods.some((p) => p.observacao) && <p className="p-nota">{prods.map((p) => p.observacao).filter(Boolean).join(' ')}</p>}
      {Object.keys(ed).length > 0 && <div className="e-acoes"><button className="e-primario" onClick={salvar}>Salvar produtos</button><button onClick={() => setEd({})}>Desfazer</button></div>}
      {!novo && <div className="e-acoes"><button onClick={() => {
        const base = prods.find((p) => p.ativo !== false) || {}   // já vem com a tributação do produto atual
        setNovo({ codigo: '', descricao: '', ncm: base.ncm || '', unidade: base.unidade || 'kg', cfop_interna: base.cfop_interna || '5101',
          cfop_interestadual: base.cfop_interestadual || '6101', aliq_icms: txt(base.aliq_icms ?? 19), aliq_icms_inter: txt(base.aliq_icms_inter ?? 12),
          pis_cst: base.pis_cst || '01', cofins_cst: base.cofins_cst || '01', cst_ibscbs: base.cst_ibscbs || '000', cclass_trib: base.cclass_trib || '000001' })
        setMsg(null)
      }}>＋ Novo produto</button></div>}
      {novo && <NovoProdutoFiscal d={novo} setD={setNovo} existentes={prods.map((p) => p.codigo)}
        onSalvo={(cod) => { setNovo(null); setMsg({ ok: true, texto: `Produto ${cod} cadastrado. Ele já aparece na emissão da nota.` }); onAlterado() }} />}
      {msg && <p className={`p-msg ${msg.ok ? '' : 'ruim'}`}>{msg.texto}</p>}
    </div>
  )
}

function NovoProdutoFiscal({ d, setD, existentes, onSalvo }) {
  const [msg, setMsg] = useState(null)
  const set = (k) => (e) => setD((o) => ({ ...o, [k]: e.target.value }))
  const cod = d.codigo.trim().toUpperCase()
  const erros = []
  if (!cod) erros.push('código')
  else if (existentes.map((x) => x.toUpperCase()).includes(cod)) erros.push('código já usado')
  if (!d.descricao.trim()) erros.push('descrição')
  if (!/^\d{8}$/.test(so(d.ncm))) erros.push('NCM com 8 dígitos')
  if (!/^\d{4}$/.test(so(d.cfop_interna)) || !/^\d{4}$/.test(so(d.cfop_interestadual))) erros.push('CFOP com 4 dígitos')
  const salvar = async () => {
    setMsg(null)
    const dados = { codigo: cod, descricao: d.descricao.trim(), ncm: so(d.ncm), unidade: d.unidade.trim() || 'kg', cfop_interna: so(d.cfop_interna),
      cfop_interestadual: so(d.cfop_interestadual), aliq_icms: num(d.aliq_icms) ?? 0, aliq_icms_inter: num(d.aliq_icms_inter) ?? 0,
      pis_cst: d.pis_cst.padStart(2, '0'), cofins_cst: d.cofins_cst.padStart(2, '0'), cst_ibscbs: d.cst_ibscbs.padStart(3, '0'), cclass_trib: d.cclass_trib.padStart(6, '0') }
    const { error } = await supabase.from('produtos_fiscais').insert(dados)
    if (error) return setMsg('Não foi possível salvar: ' + error.message)
    onSalvo(cod)
  }
  const c = (rot, k, o = {}) => <label className={`nf-campo ${o.largo ? 'nf-largo' : ''}`}><span>{rot}</span><input value={d[k]} onChange={set(k)} placeholder={o.ph} inputMode={o.num ? 'decimal' : undefined} /></label>
  return (
    <div className="nf-cliente">
      <b>Novo produto da nota fiscal</b>
      <div className="nf-grade">
        {c('Código', 'codigo', { ph: 'ex.: I0120' })}{c('Descrição (sai na nota)', 'descricao', { largo: true, ph: 'ex.: Camarão Grande in Natura com cabeça' })}
        {c('NCM', 'ncm', { ph: '8 dígitos' })}{c('Unidade', 'unidade', { ph: 'kg' })}
        {c('CFOP dentro de SE', 'cfop_interna')}{c('CFOP outros estados', 'cfop_interestadual')}
        {c('ICMS dentro de SE %', 'aliq_icms', { num: true })}{c('ICMS outros estados %', 'aliq_icms_inter', { num: true })}
        {c('CST PIS', 'pis_cst')}{c('CST COFINS', 'cofins_cst')}{c('CST IBS/CBS', 'cst_ibscbs')}{c('Classificação tributária', 'cclass_trib')}
      </div>
      <p className="p-nota">A tributação vem copiada do produto atual (como na NF 48). Mude só se o contador orientar.</p>
      {erros.length > 0 && <p className="p-msg ruim">Falta: {erros.join(', ')}.</p>}
      {msg && <p className="p-msg ruim">{msg}</p>}
      <div className="e-acoes"><button className="e-primario" disabled={erros.length > 0} onClick={salvar}>Cadastrar produto</button><button onClick={() => setD(null)}>Cancelar</button></div>
    </div>
  )
}
