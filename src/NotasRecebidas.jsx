// Escritório › Notas recebidas (22/12/2026, pedido do Antônio): NF-e emitidas contra o CNPJ da empresa, buscadas na SEFAZ
// (Distribuição DF-e do Ambiente Nacional) pelo servidor api/nfe.js com o certificado A1. Primeiro chega o resumo; a "ciência da
// operação" libera o XML completo (itens, quantidades e preços). Mostra se a nota já está no Apresenta.me e se o recebimento foi lançado.
import { useEffect, useState, useCallback, useMemo, Fragment } from 'react'
import { supabase, MODO_DEMO, nfe, baixarArquivo } from './data'

const fmt = (n, d = 2) => n == null || Number.isNaN(Number(n)) ? '–'
  : Number(n).toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d })
const reais = (n) => n == null ? '–' : Number(n).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const dia = (iso) => (iso ? new Date(iso).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : '')
const diaHora = (iso) => (iso ? new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '')
const hora = (iso) => (iso ? new Date(iso).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' }) : '')
const docFmt = (s) => { const d = String(s ?? '').replace(/\D/g, ''); return d.length === 14 ? d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5') : d }
const MANIF = { ciencia: 'Ciência', confirmada: 'Confirmada', desconhecida: 'Desconhecida', nao_realizada: 'Não realizada' }
const SIT = { autorizada: '', cancelada: '🚫 Cancelada', denegada: '⛔ Denegada' }

export default function NotasRecebidas({ online }) {
  const [lista, setLista] = useState(null)
  const [dist, setDist] = useState(null)
  const [erro, setErro] = useState(null)
  const [msg, setMsg] = useState(null)
  const [ocupado, setOcupado] = useState(null)
  const [confCiencia, setConfCiencia] = useState(false)
  const [periodo, setPeriodo] = useState(90)
  const [filtro, setFiltro] = useState('todas')
  const [busca, setBusca] = useState('')
  const [aberta, setAberta] = useState(null)

  const carregar = useCallback(async () => {
    if (MODO_DEMO) { setLista([]); return }
    setErro(null)
    const [l, d] = await Promise.all([
      supabase.from('vw_nfe_recebidas').select('*').order('emissao', { ascending: false }).limit(1000),
      supabase.from('nfe_dist').select('*').eq('id', 1).maybeSingle(),
    ])
    if (l.error || d.error) return setErro((l.error || d.error).message)
    setLista(l.data); setDist(d.data)
  }, [])
  useEffect(() => { if (online || MODO_DEMO) carregar() }, [online, carregar])

  const bloqueada = dist?.proxima_em && new Date(dist.proxima_em) > new Date()
  // consulta sozinha ao abrir a tela, quando a SEFAZ já permite (a Barra precisa consultar sempre: em 22/12/2026 os resumos só
  // voltaram a ser gerados depois que a empresa passou a consultar)
  const [auto, setAuto] = useState(false)
  const [chaveDig, setChaveDig] = useState('')
  useEffect(() => {
    if (auto || !dist || !online || MODO_DEMO) return
    setAuto(true)
    if (!(dist.proxima_em && new Date(dist.proxima_em) > new Date())) consultar()
  }, [dist, online]) // eslint-disable-line
  const consultar = async () => {
    setOcupado('consulta'); setMsg(null)
    try {
      const r = await nfe('recebidas_consultar')
      const partes = [r.novas ? `${r.novas} nota(s) nova(s)` : 'nenhuma nota nova', r.completas ? `${r.completas} completa(s)` : '', r.canceladas ? `${r.canceladas} cancelada(s) pelo fornecedor` : '',
        r.ciencia?.registradas ? `ciência automática em ${r.ciencia.registradas} (o XML completo chega numa próxima consulta)` : '',
        r.ciencia?.falhas?.length ? `ciência não registrada em ${r.ciencia.falhas.length}: ${r.ciencia.falhas.map((f) => f.motivo).join('; ')}` : ''].filter(Boolean)
      setMsg({ ok: true, texto: `SEFAZ: ${partes.join(', ')}.` + (r.falta ? ' Ainda há documentos: consulte de novo.' : r.proxima_em ? ` Próxima consulta a partir das ${hora(r.proxima_em)}.` : '') })
    } catch (e) { setMsg({ ok: false, texto: e.message }) }
    setOcupado(null); carregar()
  }
  const pendentes = (lista || []).filter((n) => !n.completa && !n.manifestacao && n.situacao === 'autorizada')
  const aguardandoXml = (lista || []).filter((n) => !n.completa && n.manifestacao && n.situacao === 'autorizada')
  const buscarPendentes = async () => {
    setOcupado('pendentes'); setMsg(null)
    try {
      const r = await nfe('recebidas_buscar_pendentes')
      setMsg({ ok: true, texto: `Buscadas ${r.tentadas} nota(s) pela chave: ${r.completas} chegaram completas` + (r.aguardando ? `, ${r.aguardando} a SEFAZ ainda está preparando (tente mais tarde).` : '.') })
    } catch (e) { setMsg({ ok: false, texto: e.message }) }
    setOcupado(null); carregar()
  }
  // com a tela aberta, consulta sozinha assim que a SEFAZ libera
  useEffect(() => {
    if (!dist?.proxima_em || !online || MODO_DEMO) return
    const falta = new Date(dist.proxima_em) - new Date()
    if (falta <= 0 || falta > 2 * 3600e3) return
    const t = setTimeout(() => consultar(), falta + 5000)
    return () => clearTimeout(t)
  }, [dist?.proxima_em, online]) // eslint-disable-line
  const ciencia = async (chaves) => {
    if (!chaves && !confCiencia) return setConfCiencia(true)
    setOcupado('ciencia'); setMsg(null); setConfCiencia(false)
    try {
      const r = await nfe('recebidas_manifestar', { tipo: 'ciencia', chaves: chaves || undefined })
      setMsg({ ok: !r.falhas.length, texto: `Ciência registrada em ${r.registradas} nota(s).` + (r.falhas.length ? ` Não registrada em ${r.falhas.length}: ${r.falhas.map((f) => `${f.cStat} ${f.motivo}`).join('; ')}.` : '') +
        (r.registradas ? ' O XML completo chega na próxima consulta (ou use "Baixar agora" na nota).' : '') })
    } catch (e) { setMsg({ ok: false, texto: e.message }) }
    setOcupado(null); carregar()
  }

  const desde = periodo ? new Date(Date.now() - periodo * 864e5) : null
  const vis = useMemo(() => (lista || []).filter((n) => (!desde || new Date(n.emissao) >= desde)
    && (filtro === 'todas' || (filtro === 'conferir' && n.situacao === 'autorizada' && !n.apresentame_id) || (filtro === 'resumo' && !n.completa))
    && (!busca || `${n.emit_nome} ${n.emit_cnpj} ${n.numero}`.toLowerCase().includes(busca.toLowerCase()))), [lista, periodo, filtro, busca]) // eslint-disable-line
  const total = vis.filter((n) => n.situacao === 'autorizada').reduce((s, n) => s + Number(n.valor || 0), 0)

  if (MODO_DEMO) return <div className="painel"><section className="p-bloco"><h2>Notas recebidas</h2><p className="p-nota">Na demonstração não há consulta à SEFAZ.</p></section></div>
  if (!online) return <div className="painel"><section className="p-bloco"><p className="p-msg">Precisa de internet para consultar as notas.</p></section></div>
  return (
    <div className="painel">
      <section className="p-bloco">
        <h2>Consulta na SEFAZ</h2>
        <p className="p-nota">Notas fiscais emitidas contra o CNPJ da Barra Maricultura por qualquer fornecedor, buscadas no Ambiente Nacional com o certificado digital.
          A SEFAZ guarda só os <b>últimos 90 dias</b> e, quando não há nada novo, só aceita outra consulta <b>1 hora depois</b> (regra da SEFAZ; antes disso ela bloqueia o certificado). Com esta tela aberta, a consulta é feita sozinha na hora liberada.
          Enquanto isso, as notas já manifestadas podem ser buscadas uma a uma pela chave, sem esperar.</p>
        <div className="e-acoes">
          <button className="e-primario" onClick={consultar} disabled={!!ocupado || bloqueada}>{ocupado === 'consulta' ? 'Consultando a SEFAZ…' : bloqueada ? `Próxima consulta às ${hora(dist.proxima_em)}` : '🔎 Consultar notas novas'}</button>
          {aguardandoXml.length > 0 && <button onClick={buscarPendentes} disabled={!!ocupado}>{ocupado === 'pendentes' ? 'Buscando…' : `⬇️ Buscar agora as notas já manifestadas (${aguardandoXml.length})`}</button>}
          {pendentes.length > 0 && <button onClick={() => ciencia()} disabled={!!ocupado} className={confCiencia ? 'e-primario' : ''}>
            {ocupado === 'ciencia' ? 'Registrando…' : confCiencia ? `Confirmar ciência de ${Math.min(pendentes.length, 20)} nota(s)` : `📥 Baixar notas completas (${pendentes.length} só com resumo)`}</button>}
          <button onClick={carregar} disabled={!!ocupado}>Atualizar lista</button>
        </div>
        <div className="e-acoes">
          <input className="e-busca" style={{ flex: 1, minWidth: 280 }} inputMode="numeric" placeholder="Nota que não apareceu? Digite ou cole a chave de acesso (44 dígitos)"
            value={chaveDig} onChange={(e) => setChaveDig(e.target.value.replace(/\D/g, '').slice(-44))} />
          <button disabled={!!ocupado || chaveDig.length !== 44} onClick={() => { ciencia([chaveDig]); setChaveDig('') }}>Dar ciência e baixar</button>
        </div>
        {confCiencia && <p className="p-nota">A <b>ciência da operação</b> só informa à SEFAZ que a empresa sabe da nota e libera o XML com os itens. Não aceita nem recusa a nota.
          Vai em lotes de até 20.</p>}
        {dist?.consultado_em && <p className="p-nota">Última consulta: {diaHora(dist.consultado_em)}{dist.consultado_por ? ` por ${dist.consultado_por}` : ''} — {dist.cstat} {dist.motivo}
          {dist.novas ? ` (${dist.novas} nova(s))` : ''}.</p>}
        {msg && <p className={`p-msg ${msg.ok ? '' : 'ruim'}`}>{msg.texto}</p>}
        {erro && <p className="p-msg ruim">{erro}</p>}
      </section>

      <section className="p-bloco">
        <h2>Notas recebidas</h2>
        <div className="p-filtros">
          {[[30, '30 dias'], [90, '90 dias'], [0, 'Tudo']].map(([v, n]) => <button key={v} className={periodo === v ? 'sel' : ''} onClick={() => setPeriodo(v)}>{n}</button>)}
          <span className="sep" />
          {[['todas', 'Todas'], ['conferir', 'Sem lançamento no Apresenta.me'], ['resumo', 'Só resumo']].map(([v, n]) => <button key={v} className={filtro === v ? 'sel' : ''} onClick={() => setFiltro(v)}>{n}</button>)}
          <input className="e-busca" placeholder="Fornecedor, CNPJ ou nº" value={busca} onChange={(e) => setBusca(e.target.value)} />
        </div>
        {lista == null ? <p className="p-nota">Carregando…</p> : !lista.length ? <p className="p-nota">Nenhuma nota ainda. Toque em "Consultar notas novas".</p> : (
          <div className="p-tabela"><table className="e-plano nf-receb">
            <thead><tr><th>Emissão</th><th>Fornecedor</th><th className="n">NF</th><th className="n">Valor</th><th>Nota</th><th>Apresenta.me</th><th>Recebimento</th><th /></tr></thead>
            <tbody>{vis.map((n) => (
              <Fragment key={n.chave}>
                <tr className={n.situacao !== 'autorizada' ? 'riscada' : ''} onClick={() => setAberta(aberta === n.chave ? null : n.chave)} style={{ cursor: 'pointer' }}>
                  <td>{dia(n.emissao)}</td>
                  <td><b>{n.emit_nome}</b><br /><small>{docFmt(n.emit_cnpj)}</small></td>
                  <td className="n">{n.numero}<br /><small>série {n.serie}</small></td>
                  <td className="n">{reais(n.valor)}</td>
                  <td>{SIT[n.situacao] || (n.completa ? '✅ Completa' : n.manifestacao ? '⏳ Aguardando XML' : '📄 Só resumo')}
                    {n.manifestacao && <><br /><small>{MANIF[n.manifestacao]}</small></>}
                    {n.manifest_motivo && <><br /><small className="erro">{n.manifest_motivo}</small></>}</td>
                  <td>{n.apresentame_id ? <>#{n.apresentame_id}<br /><small>{n.apresentame_plano || ''}{n.apresentame_como === 'fornecedor e valor' ? ' · pelo valor' : ''}</small></>
                    : n.situacao === 'autorizada' ? <span className="erro">não lançada</span> : '–'}</td>
                  <td>{n.recebimentos ? '✅ lançado' : '–'}</td>
                  <td onClick={(e) => e.stopPropagation()}><Arquivos n={n} onAlterado={carregar} /></td>
                </tr>
                {aberta === n.chave && <tr><td colSpan={8}><Detalhe n={n} onAlterado={carregar} /></td></tr>}
              </Fragment>))}</tbody>
            <tfoot><tr><td colSpan={3}><b>{vis.length} nota(s)</b> (canceladas fora do total)</td><td className="n"><b>{reais(total)}</b></td><td colSpan={4} /></tr></tfoot>
          </table></div>)}
      </section>
    </div>
  )
}

function Arquivos({ n, onAlterado }) {
  const [msg, setMsg] = useState(null)
  const [oc, setOc] = useState(false)
  const pdf = async () => {
    setMsg(null)
    try { const r = await nfe('recebidas_danfe', { chave: n.chave }); baixarArquivo(r.nome, new Blob([Uint8Array.from(atob(r.pdf_base64), (c) => c.charCodeAt(0))], { type: 'application/pdf' })) }
    catch (e) { setMsg(e.message) }
  }
  const xml = async () => { setMsg(null); try { const r = await nfe('recebidas_xml', { chave: n.chave }); baixarArquivo(r.nome, r.xml, 'application/xml') } catch (e) { setMsg(e.message) } }
  const baixar = async () => {
    setOc(true); setMsg(null)
    try { await nfe('recebidas_baixar', { chave: n.chave }); onAlterado() } catch (e) { setMsg(e.message) }
    setOc(false)
  }
  return <div className="e-acoes">
    {n.completa ? <><button onClick={pdf}>📄 DANFE</button><button onClick={xml}>XML</button></>
      : n.manifestacao && n.situacao === 'autorizada' ? <button onClick={baixar} disabled={oc}>{oc ? 'Buscando…' : 'Baixar agora'}</button> : null}
    {msg && <small className="erro">{msg}</small>}
  </div>
}

function Detalhe({ n, onAlterado }) {
  const [tipo, setTipo] = useState(null)
  const [just, setJust] = useState('')
  const [msg, setMsg] = useState(null)
  const [oc, setOc] = useState(false)
  const manifestar = async (t) => {
    setOc(true); setMsg(null)
    try {
      const r = await nfe('recebidas_manifestar', { tipo: t, chaves: [n.chave], justificativa: just })
      if (r.falhas.length) setMsg({ ok: false, texto: r.falhas.map((f) => `${f.cStat} ${f.motivo}`).join('; ') })
      else { setMsg({ ok: true, texto: 'Registrado na SEFAZ.' }); setTipo(null); onAlterado() }
    } catch (e) { setMsg({ ok: false, texto: e.message }) }
    setOc(false)
  }
  const final = ['confirmada', 'desconhecida', 'nao_realizada'].includes(n.manifestacao)
  return (
    <div className="nf-detalhe">
      <p className="p-nota">Chave {n.chave}{n.natureza ? ` · ${n.natureza}` : ''}{n.protocolo ? ` · protocolo ${n.protocolo}` : ''}
        {n.manifestado_em ? ` · ${MANIF[n.manifestacao]} em ${diaHora(n.manifestado_em)}${n.manifestado_por ? ' por ' + n.manifestado_por : ''}` : ''}</p>
      {n.itens?.length ? (
        <table className="e-plano"><thead><tr><th>Código</th><th>Produto</th><th>NCM</th><th>CFOP</th><th className="n">Quantidade</th><th className="n">Valor unit.</th><th className="n">Valor</th></tr></thead>
          <tbody>{n.itens.map((it, i) => <tr key={i}><td>{it.codigo}</td><td>{it.descricao}</td><td>{it.ncm}</td><td>{it.cfop}</td>
            <td className="n">{fmt(it.quantidade, 3)} {it.unidade}</td><td className="n">{fmt(it.valor_unit, 4)}</td><td className="n">{reais(it.valor)}</td></tr>)}</tbody></table>)
        : <p className="p-nota">Os itens aparecem quando o XML completo chegar (depois da ciência da operação).</p>}
      {n.situacao === 'autorizada' && !final && (
        <div className="e-acoes">
          <span className="p-nota">Manifestação do destinatário:</span>
          {!n.manifestacao && <button onClick={() => manifestar('ciencia')} disabled={oc}>Ciência da operação</button>}
          <button onClick={() => tipo === 'confirmada' ? manifestar('confirmada') : setTipo('confirmada')} disabled={oc} className={tipo === 'confirmada' ? 'e-primario' : ''}>
            {tipo === 'confirmada' ? 'Confirmar: a mercadoria chegou' : 'Confirmar operação'}</button>
          <button onClick={() => tipo === 'desconhecida' ? manifestar('desconhecida') : setTipo('desconhecida')} disabled={oc} className={tipo === 'desconhecida' ? 'e-primario' : ''}>
            {tipo === 'desconhecida' ? 'Confirmar: não reconheço esta nota' : 'Desconhecer'}</button>
          <button onClick={() => setTipo('nao_realizada')} disabled={oc}>Operação não realizada</button>
        </div>)}
      {tipo === 'nao_realizada' && <div className="e-acoes">
        <input className="e-busca" style={{ flex: 1 }} placeholder="Motivo (ex.: mercadoria devolvida, pedido cancelado)" value={just} onChange={(e) => setJust(e.target.value)} maxLength={255} />
        <button className="e-primario" onClick={() => manifestar('nao_realizada')} disabled={oc || just.trim().length < 15}>Registrar</button></div>}
      {tipo && <p className="p-nota">A confirmação, o desconhecimento e a operação não realizada são definitivos na SEFAZ (o fornecedor vê). Toque de novo para confirmar.</p>}
      {msg && <p className={`p-msg ${msg.ok ? '' : 'ruim'}`}>{msg.texto}</p>}
    </div>
  )
}
