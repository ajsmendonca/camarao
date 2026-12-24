// Servidor de NF-e (função do Vercel, região São Paulo). O app chama POST /api/nfe com o token do login (Supabase) e
// { acao, ... }. Só gestor e admin. O servidor age COM O LOGIN de quem chama (sem chave de serviço): o banco (RLS) só deixa
// gestor/admin gravar notas e eventos, e só o admin o certificado. O único segredo do servidor é NFE_CHAVE, que decifra o certificado.
import { createClient } from '@supabase/supabase-js'
import { montaNFe, montaEvento, montaInutilizacao, NS, UF_COD, dataHoraBR } from './_nfe/xml.js'
import { lerPfx, assinar, cifrar, decifrar } from './_nfe/certificado.js'
import { chamar, campo, bloco } from './_nfe/sefaz.js'
import { danfePdf, eventoPdf } from './_nfe/danfe.js'
import { pedidoPdf } from './_nfe/pedido.js'
import { fechamentoPdf } from './_nfe/fechamento.js'
import { painelPdf } from './_nfe/painel.js'
import { agoraBR } from './_nfe/pdfbase.js'
import { montaDist, lerLote, deResumo, deCompleta, deEvento, montaManifestacao, danfeDeXml, MANIF, MANIF_POR_TP } from './_nfe/recebidas.js'

export const config = { maxDuration: 60 }

const so = (s) => String(s ?? '').replace(/\D/g, '')
const erro = (msg, status = 400) => Object.assign(new Error(msg), { status })
let _fake = null
export const _testeDb = (fake) => { _fake = fake }   // só para os testes locais
// cliente do Supabase com o token de quem chamou (cada chamada tem o seu)
const clienteDo = (token) => _fake || createClient(process.env.VITE_SUPABASE_URL, process.env.VITE_SUPABASE_ANON_KEY,
  { auth: { persistSession: false, autoRefreshToken: false }, global: { headers: { Authorization: `Bearer ${token}` } } })
const ok = ({ data, error }) => { if (error) throw erro(error.message, 500); return data }
const idLote = () => String(Date.now()).slice(-15)

async function lerConfig(db) {
  return ok(await db.from('nfe_config').select('*').eq('id', 1).single())
}
async function lerCertificado(db) {
  const c = ok(await db.from('nfe_certificado').select('*').eq('id', 1).maybeSingle())
  if (!c) throw erro('Nenhum certificado digital cadastrado. Envie o certificado A1 em Configurações › Nota fiscal.')
  if (new Date(c.valido_ate) < new Date()) throw erro('O certificado digital venceu em ' + new Date(c.valido_ate).toLocaleDateString('pt-BR') + '. Envie o novo.')
  return lerPfx(decifrar(c.pfx_cifrado), decifrar(c.senha_cifrada).toString('utf8'))
}
const semXml = (n) => { if (!n) return n; const { xml, ...resto } = n; return { ...resto, tem_xml: !!xml } }

// ---------------- ações ----------------
const ACOES = {
  async info(b, u) {
    const cfg = await lerConfig(u.db)
    const c = ok(await u.db.from('nfe_certificado').select('titular, cnpj, valido_de, valido_ate, enviado_por, enviado_em').eq('id', 1).maybeSingle())
    return { config: cfg, certificado: c, servidor: { chave: !!process.env.NFE_CHAVE, regiao: process.env.VERCEL_REGION || null } }
  },

  // certificado A1: só o admin envia. Confere senha, CNPJ e validade; guarda cifrado.
  async certificado(b, u) {
    if (u.perfil !== 'admin') throw erro('Só o administrador cadastra o certificado digital', 403)
    if (!b.pfx_base64 || !b.senha) throw erro('Envie o arquivo .pfx e a senha')
    const pfx = Buffer.from(b.pfx_base64, 'base64')
    let c
    try { c = lerPfx(pfx, b.senha) } catch (e) { throw erro(e.message) }
    const cfg = await lerConfig(u.db)
    if (c.cnpj && so(cfg.emitente?.cnpj) && c.cnpj !== so(cfg.emitente.cnpj)) throw erro(`O certificado é do CNPJ ${c.cnpj}, diferente do emitente (${cfg.emitente.cnpj})`)
    if (c.validoAte < new Date()) throw erro('Este certificado já venceu')
    ok(await u.db.from('nfe_certificado').upsert({ id: 1, pfx_cifrado: cifrar(pfx), senha_cifrada: cifrar(b.senha), titular: c.titular, cnpj: c.cnpj,
      valido_de: c.validoDe.toISOString(), valido_ate: c.validoAte.toISOString(), enviado_por: u.nome, enviado_em: new Date().toISOString() }))
    return { titular: c.titular, cnpj: c.cnpj, valido_ate: c.validoAte }
  },

  async status(b, u) {
    const cfg = await lerConfig(u.db)
    const amb = Number(b.ambiente || cfg.ambiente)
    const t0 = Date.now()
    let res
    try {
      const cert = await lerCertificado(u.db)
      const r = await chamar('status', amb, `<consStatServ xmlns="${NS}" versao="4.00"><tpAmb>${amb}</tpAmb><cUF>${UF_COD[cfg.emitente.uf]}</cUF><xServ>STATUS</xServ></consStatServ>`, cert)
      res = { ambiente: amb, cStat: campo(r, 'cStat'), motivo: campo(r, 'xMotivo'), tempo_ms: Date.now() - t0 }
    } catch (e) {
      res = { ambiente: amb, erro: e.message, tempo_ms: Date.now() - t0 }
    }
    // guarda o resultado (só o admin tem permissão; para o gestor, segue sem guardar)
    await u.db.from('nfe_config').update({ ultimo_teste: { ...res, quando: new Date().toISOString(), por: u.nome } }).eq('id', 1)
    if (res.erro) throw erro(res.erro, 502)
    return res
  },

  // emite (ou reenvia uma rejeitada com o mesmo número)
  async emitir(b, u) {
    const cfg = await lerConfig(u.db)
    const amb = Number(cfg.ambiente)
    const cert = await lerCertificado(u.db)
    if (!b.cliente_id) throw erro('Escolha o cliente')
    const cli = ok(await u.db.from('clientes').select('*').eq('id', b.cliente_id).single())
    const destinatario = { nome: cli.nome, documento: cli.documento, ie: cli.ie, ind_ie: cli.ind_ie, logradouro: cli.logradouro, numero: cli.numero,
      complemento: cli.complemento, bairro: cli.bairro, cep: cli.cep, cod_municipio: cli.cod_municipio, municipio: cli.cidade, uf: cli.uf,
      email: cli.email, fone: cli.telefone }
    const faltam = [['documento', 'CPF/CNPJ'], ['logradouro', 'endereço'], ['bairro', 'bairro'], ['cep', 'CEP'],
      ['municipio', 'município'], ['uf', 'UF']].filter(([k]) => !so(destinatario[k]) && !String(destinatario[k] || '').trim()).map(([, n]) => n)
    if (so(destinatario.cod_municipio).length !== 7) faltam.push('código IBGE do município (7 dígitos)')
    if (Number(destinatario.ind_ie) === 1 && !so(destinatario.ie)) faltam.push('inscrição estadual')
    if (faltam.length) throw erro(`Complete o cadastro fiscal de ${cli.nome}: ${[...new Set(faltam)].join(', ')}`)

    const codigos = [...new Set((b.itens || []).map((i) => i.codigo))]
    const prods = ok(await u.db.from('produtos_fiscais').select('*').in('codigo', codigos))
    const interna = destinatario.uf === cfg.emitente.uf
    const itens = (b.itens || []).map((i) => {
      const p = prods.find((x) => x.codigo === i.codigo)
      if (!p) throw erro(`Produto ${i.codigo} não cadastrado`)
      return { codigo: p.codigo, descricao: i.descricao || p.descricao, ncm: p.ncm, unidade: p.unidade, cfop: interna ? p.cfop_interna : p.cfop_interestadual,
        quantidade: Number(i.quantidade), valor_unit: Number(i.valor_unit), orig: p.orig, cst_icms: p.cst_icms,
        aliq_icms: Number(interna ? p.aliq_icms : p.aliq_icms_inter), pis_cst: p.pis_cst, pis_aliq: Number(p.pis_aliq), cofins_cst: p.cofins_cst, cofins_aliq: Number(p.cofins_aliq),
        cst_ibscbs: p.cst_ibscbs, cclass_trib: p.cclass_trib }
    })

    // número: reenvio de rejeitada usa o mesmo; senão reserva o próximo
    let serie, numero, existente = null
    if (b.reenviar_id) {
      existente = ok(await u.db.from('notas_fiscais').select('*').eq('id', b.reenviar_id).single())
      if (existente.status !== 'rejeitada' || existente.ambiente !== amb) throw erro('Só dá para reenviar uma nota rejeitada do mesmo ambiente')
      ;({ serie, numero } = existente)
    } else {
      const r = ok(await u.db.rpc('nfe_reserva_numero', { p_ambiente: amb }))
      ;({ serie, numero } = Array.isArray(r) ? r[0] : r)
    }

    const n = montaNFe({ ambiente: amb, serie, numero, emitente: cfg.emitente, destinatario, itens, padroes: cfg.padroes,
      pagamento: b.pagamento, transporte: b.transporte, info_complementar: b.info_complementar ?? cfg.padroes?.info_complementar,
      resp_tecnico: cfg.resp_tecnico,
      reforma: cfg.padroes?.ibscbs === false ? null : { pIBSUF: Number(cfg.padroes?.p_ibs_uf ?? 0.1), pIBSMun: Number(cfg.padroes?.p_ibs_mun ?? 0), pCBS: Number(cfg.padroes?.p_cbs ?? 0.9) } })
    const assinada = assinar(n.xml, 'infNFe', cert)
    const linha = { ambiente: amb, serie, numero, chave: n.chave, status: 'processando', cliente_id: cli.id, despesca_id: b.despesca_id || null,
      previsao_id: b.previsao_id || null, destinatario, itens, valor_total: n.totais.vNF, valor_icms: n.totais.vICMS, pagamento: b.pagamento || null,
      transporte: b.transporte || null, info_complementar: b.info_complementar || null, emitida_em: new Date().toISOString(), xml: assinada,
      cstat: null, motivo: null, lancado_por: u.nome, atualizado_em: new Date().toISOString() }
    const nota = existente
      ? ok(await u.db.from('notas_fiscais').update(linha).eq('id', existente.id).select().single())
      : ok(await u.db.from('notas_fiscais').insert(linha).select().single())

    let r
    try {
      r = await chamar('autorizacao', amb, `<enviNFe xmlns="${NS}" versao="4.00"><idLote>${idLote()}</idLote><indSinc>1</indSinc>${assinada.replace(/^<\?xml[^>]*\?>/, '')}</enviNFe>`, cert)
    } catch (e) {
      ok(await u.db.from('notas_fiscais').update({ motivo: 'Sem resposta da SEFAZ: ' + e.message + ' — use "Consultar" para saber se foi autorizada.' }).eq('id', nota.id))
      throw erro(`A nota nº ${numero} foi enviada mas a SEFAZ não respondeu (${e.message}). Use "Consultar" daqui a pouco.`, 502)
    }
    let prot = bloco(r, 'protNFe')
    if (!prot && campo(r, 'cStat') === '103') {   // lote recebido: consulta o recibo
      const nRec = campo(r, 'nRec')
      for (let i = 0; i < 5 && !prot; i++) {
        await new Promise((ok_) => setTimeout(ok_, 2000))
        const rr = await chamar('retorno', amb, `<consReciNFe xmlns="${NS}" versao="4.00"><tpAmb>${amb}</tpAmb><nRec>${nRec}</nRec></consReciNFe>`, cert)
        prot = bloco(rr, 'protNFe')
        if (!prot && campo(rr, 'cStat') !== '105') { r = rr; break }
      }
    }
    return semXml(await registraRetorno(u, nota, assinada, prot, r))
  },

  // consulta a situação na SEFAZ pela chave (nota "processando" ou para conferir)
  async consultar(b, u) {
    const nota = ok(await u.db.from('notas_fiscais').select('*').eq('id', b.nota_id).single())
    const cert = await lerCertificado(u.db)
    const r = await chamar('consulta', nota.ambiente, `<consSitNFe xmlns="${NS}" versao="4.00"><tpAmb>${nota.ambiente}</tpAmb><xServ>CONSULTAR</xServ><chNFe>${nota.chave}</chNFe></consSitNFe>`, cert)
    const c = campo(r, 'cStat')
    if (c === '101' || c === '151') {
      ok(await u.db.from('notas_fiscais').update({ status: 'cancelada', cstat: c, motivo: campo(r, 'xMotivo'), atualizado_em: new Date().toISOString() }).eq('id', nota.id))
      return { status: 'cancelada', cStat: c, motivo: campo(r, 'xMotivo') }
    }
    const prot = bloco(r, 'protNFe')
    if (prot) return semXml(await registraRetorno(u, nota, nota.xml.replace(/<nfeProc[^>]*>|<\/nfeProc>|<protNFe[\s\S]*<\/protNFe>/g, ''), prot, r))
    if (c === '217') {   // não consta na base da SEFAZ: não foi recebida
      ok(await u.db.from('notas_fiscais').update({ status: 'rejeitada', cstat: c, motivo: 'Não chegou à SEFAZ: ' + campo(r, 'xMotivo'), atualizado_em: new Date().toISOString() }).eq('id', nota.id))
    }
    return { status: c === '217' ? 'rejeitada' : nota.status, cStat: c, motivo: campo(r, 'xMotivo') }
  },

  async cancelar(b, u) {
    const nota = ok(await u.db.from('notas_fiscais').select('*').eq('id', b.nota_id).single())
    if (nota.status !== 'autorizada') throw erro('Só nota autorizada pode ser cancelada')
    const just = String(b.justificativa || '').trim()
    if (just.length < 15 || just.length > 255) throw erro('A justificativa precisa ter de 15 a 255 caracteres')
    return registraEvento(u, nota, 'cancelamento', just)
  },

  async cce(b, u) {
    const nota = ok(await u.db.from('notas_fiscais').select('*').eq('id', b.nota_id).single())
    if (nota.status !== 'autorizada') throw erro('Carta de correção só em nota autorizada')
    const txt = String(b.texto || '').trim()
    if (txt.length < 15 || txt.length > 1000) throw erro('A correção precisa ter de 15 a 1000 caracteres')
    return registraEvento(u, nota, 'cce', txt)
  },

  // inutiliza a numeração de uma nota rejeitada que não vai ser reenviada (ou uma faixa de números)
  async inutilizar(b, u) {
    const cfg = await lerConfig(u.db)
    const cert = await lerCertificado(u.db)
    let amb = Number(cfg.ambiente), serie = cfg.serie, ini = Number(b.inicio), fim = Number(b.fim || b.inicio), nota = null
    if (b.nota_id) {
      nota = ok(await u.db.from('notas_fiscais').select('*').eq('id', b.nota_id).single())
      if (nota.status !== 'rejeitada') throw erro('Só número de nota rejeitada pode ser inutilizado')
      ;({ ambiente: amb, serie } = nota); ini = fim = nota.numero
    }
    const just = String(b.justificativa || '').trim()
    if (just.length < 15) throw erro('A justificativa precisa ter pelo menos 15 caracteres')
    if (!(ini > 0) || fim < ini) throw erro('Faixa de números inválida')
    const { xml } = montaInutilizacao({ ambiente: amb, cUF: UF_COD[cfg.emitente.uf], cnpj: cfg.emitente.cnpj, serie, ini, fim, justificativa: just })
    const assinada = assinar(xml, 'infInut', cert)
    const r = await chamar('inutilizacao', amb, assinada, cert)
    const c = campo(r, 'cStat')
    ok(await u.db.from('nfe_eventos').insert({ nota_id: nota?.id || null, tipo: 'inutilizacao', texto: just, ambiente: amb, serie, numero_ini: ini, numero_fim: fim,
      xml: c === '102' ? `<procInutNFe xmlns="${NS}" versao="4.00">${assinada}${bloco(r, 'retInutNFe') || ''}</procInutNFe>` : null,
      protocolo: campo(r, 'nProt'), cstat: c, motivo: campo(r, 'xMotivo'), lancado_por: u.nome }))
    if (c !== '102') throw erro(`SEFAZ não inutilizou (${c}): ${campo(r, 'xMotivo')}`)
    if (nota) ok(await u.db.from('notas_fiscais').update({ status: 'inutilizada', motivo: 'Número inutilizado: ' + just, atualizado_em: new Date().toISOString() }).eq('id', nota.id))
    return { cStat: c, motivo: campo(r, 'xMotivo'), protocolo: campo(r, 'nProt') }
  },

  async xml(b, u) {
    const nota = ok(await u.db.from('notas_fiscais').select('chave, xml, status').eq('id', b.nota_id).single())
    return { nome: `${nota.chave}-nfe.xml`, xml: (nota.xml.startsWith('<?xml') ? '' : '<?xml version="1.0" encoding="UTF-8"?>') + nota.xml }
  },

  // pedido de venda (PDF) a partir de uma previsão de despesca
  async pedido(b, u) {
    const previsao = await u.db.from('previsoes_despesca').select('*').eq('id', b.previsao_id).maybeSingle().then(ok)
    if (!previsao) throw erro('Previsão ainda não chegou ao servidor: envie os lançamentos (botão Online) e tente de novo.')
    const [cliente, ciclo, produto, cfg] = await Promise.all([
      previsao.cliente_id ? u.db.from('clientes').select('*').eq('id', previsao.cliente_id).maybeSingle().then(ok) : null,
      u.db.from('ciclos').select('codigo, viveiros(codigo)').eq('id', previsao.ciclo_id).maybeSingle().then(ok),
      u.db.from('produtos_fiscais').select('descricao').eq('ativo', true).order('codigo').limit(1).maybeSingle().then(ok),
      lerConfig(u.db),
    ])
    const pdf = await pedidoPdf({ previsao, cliente, viveiro: ciclo?.viveiros?.codigo, produto, cfg })
    return { nome: `Pedido-${String(previsao.numero ?? '').padStart(4, '0')}${cliente ? '-' + cliente.nome.split(' ')[0] : ''}.pdf`, pdf_base64: pdf.toString('base64') }
  },

  // Fechamento do ciclo (boletim do lote) em PDF — ciclo encerrado ou parcial até hoje
  async fechamento(b, u) {
    const id = b.ciclo_id
    const um = (q) => q.maybeSingle().then(ok)
    const [ciclo, resumo, custo, povoamentos, despescas, biometrias, racaoDia, movel, produtos, conf, finIni, cfg, impC] = await Promise.all([
      um(u.db.from('ciclos').select('*').eq('id', id)),
      um(u.db.from('vw_ciclo_resumo').select('*').eq('ciclo_id', id)),
      um(u.db.from('vw_custo_ciclo').select('*').eq('ciclo_id', id)),
      u.db.from('povoamentos').select('*').eq('ciclo_id', id).order('data').then(ok),
      u.db.from('despescas').select('*').eq('ciclo_id', id).order('data').order('hora').then(ok),
      u.db.from('biometrias').select('data, hora, peso_medio_g').eq('ciclo_id', id).eq('tipo', 'simples').order('data').order('hora').then(ok),
      u.db.from('vw_racao_diaria').select('*').eq('ciclo_id', id).order('data').then(ok),
      u.db.rpc('custo_estoque_movel').eq('ciclo_id', id).eq('conta_custo', true).then(ok),
      u.db.from('produtos').select('id, nome, categoria, unidade').then(ok),
      u.db.from('configuracoes').select('chave, valor').in('chave', ['imposto_venda', 'preco_venda']).then(ok),
      um(u.db.from('financeiro_lancamentos').select('data').order('data').limit(1)),
      lerConfig(u.db),
      um(u.db.from('vw_imposto_ciclo').select('*').eq('ciclo_id', id)),
    ])
    if (!ciclo || !resumo) throw erro('Ciclo não encontrado')
    const cv = Object.fromEntries((conf || []).map((x) => [x.chave, x.valor]))
    const impostoPct = Number(cv.imposto_venda?.pct ?? 0)
    const ids = despescas.map((x) => x.id)
    const [notas, previsoes, hist] = ids.length ? await Promise.all([
      u.db.from('notas_fiscais').select('despesca_id, numero, valor_total, valor_icms, destinatario').in('despesca_id', ids).eq('ambiente', 1).eq('status', 'autorizada').then(ok),
      u.db.from('previsoes_despesca').select('id, despesca_id, preco_kg_prev, clientes(nome)').eq('ciclo_id', id).then(ok),
      u.db.from('vendas_historico').select('despesca_id, nota_fiscal, faturamento, clientes(nome)').in('despesca_id', ids).then(ok),
    ]) : [[], [], []]
    let icms = 0
    const desp = despescas.map((x) => {
      const nf = notas.filter((n) => n.despesca_id === x.id)
      const pv = previsoes.find((p) => p.id === x.previsao_id || p.despesca_id === x.id)
      const h = hist.find((v) => v.despesca_id === x.id)
      let valor = null, estimado = false, nfTxt = null, cliente = pv?.clientes?.nome || h?.clientes?.nome || null
      if (nf.length) {
        valor = nf.reduce((s, n) => s + Number(n.valor_total || 0), 0); icms += nf.reduce((s, n) => s + Number(n.valor_icms || 0), 0)
        nfTxt = nf.map((n) => n.numero).join(', '); cliente = cliente || nf[0].destinatario?.nome || null
      } else if (h?.faturamento != null) { valor = Number(h.faturamento); nfTxt = h.nota_fiscal }
      else if ((x.preco_kg ?? pv?.preco_kg_prev) != null && x.tipo !== 'perda_total') { valor = Number(x.preco_kg ?? pv.preco_kg_prev) * Number(x.biomassa_kg); estimado = true }
      return { ...x, valor, estimado, nf: nfTxt, cliente }
    })
    // ração e insumos por produto (custo médio móvel)
    const pr = Object.fromEntries(produtos.map((p) => [p.id, p]))
    const porProd = {}
    movel.filter((m) => m.tipo !== 'povoamento').forEach((m) => {
      const p = pr[m.produto_id] || { nome: '?', categoria: 'outro' }
      const a = (porProd[m.produto_id] ||= { nome: p.nome, categoria: p.categoria, unidade: p.unidade, kg: 0, valor: 0, semPreco: false })
      a.kg += Number(m.quantidade || 0)
      if (m.custo_unit == null) a.semPreco = true; else a.valor += Number(m.quantidade) * Number(m.custo_unit)
    })
    const racaoProdutos = Object.values(porProd).map((a) => ({ ...a, valor: a.semPreco && !a.valor ? null : a.valor }))
      .sort((a, b) => (a.categoria === 'racao' ? 0 : 1) - (b.categoria === 'racao' ? 0 : 1) || b.kg - a.kg)
    const meses = {}
    racaoDia.forEach((d) => {
      const m = (meses[d.data.slice(0, 7)] ||= { mes: d.data.slice(0, 7), colocado: 0, sobra: 0, consumido: 0, dias: 0 })
      m.colocado += Number(d.colocado_kg || 0); m.sobra += Number(d.sobra_kg || 0); m.consumido += Number(d.consumido_kg || 0); if (Number(d.colocado_kg) > 0) m.dias++
    })
    const aberto = ciclo.status !== 'encerrado'
    let vendaEstimada = null
    if (aberto) {
      const pa = previsoes.find((p) => p.preco_kg_prev != null && !p.despesca_id)
      const pv = cv.preco_venda || { base: 20, peso_ref: 10, passo: 1 }
      const preco = pa ? Number(pa.preco_kg_prev) : (resumo.ultimo_peso_g ? Number(pv.base) + (Number(resumo.ultimo_peso_g) - Number(pv.peso_ref)) * Number(pv.passo) : 0)
      vendaEstimada = Number(resumo.biomassa_prevista_kg || 0) * Math.max(preco, 0) + desp.reduce((s, x) => s + (x.valor || 0), 0)
    }
    const avisos = []
    if (custo?.custo_provisorio) avisos.push(`Custo provisório: há mercadoria recebida sem nota do Apresenta.me (${custo.aguardando_nota || ''}); o custo muda quando a nota for ligada.`)
    if (custo?.sem_preco_produtos) avisos.push(`Consumo sem preço (não entra no custo): ${custo.sem_preco_produtos}.`)
    if (Number(custo?.comum_provisorio) > 0) avisos.push(`Despesas comuns incluem notas de ração/larva/insumo ainda não classificadas (provisório).`)
    if (finIni?.data && ciclo.data_inicio < finIni.data) avisos.push(`As despesas comuns (rateio) só existem no Apresenta.me a partir de ${finIni.data.split('-').reverse().join('/')}; o período anterior do ciclo está sem essas despesas.`)
    if (desp.some((x) => x.estimado)) avisos.push('Despesca sem nota fiscal: valor estimado pelo preço da previsão.')
    if (aberto) avisos.push('Ciclo em andamento: biomassa esperada = PL × sobrevivência estimada × último peso; venda estimada pela previsão de despesca ou pelo preço de tabela.')
    // ciclo encerrado: imposto por nota (guia real do mês das vendas, ou estimativa por imposto); aberto: % sobre a venda estimada
    const imposto = !aberto && impC ? { valor: Number(impC.imposto || 0), real: Number(impC.imposto_real || 0), tipos: impC.tipos_reais || '' } : null
    avisos.push(`${imposto ? (imposto.real ? `Impostos: guias reais (${imposto.tipos}) divididas entre as vendas do mês${imposto.real < imposto.valor - 0.5 ? '; demais impostos estimados' : ''}` : 'Impostos estimados por imposto (guias do mês ainda não pagas)') : `Impostos estimados em ${impostoPct.toLocaleString('pt-BR')}% da venda`} (Configurações › Impostos). Ração e insumos a custo médio móvel na data do consumo; despesas comuns rateadas por hectare × dia entre os ciclos abertos.`)
    const agora = new Date(Date.now() - 3 * 3600e3)
    const pdf = await fechamentoPdf({
      cfg, ciclo, resumo, custo: custo || {}, povoamentos, despescas: desp, biometrias, racaoProdutos, racaoMeses: Object.values(meses),
      impostoPct, imposto, icms: icms || null, vendaEstimada, avisos, usuario: u.nome, hoje: agora.toISOString().slice(0, 10),
      geradoEm: agora.toISOString().slice(0, 16).replace('T', ' ').split(' ').map((s, i) => (i ? s : s.split('-').reverse().join('/'))).join(' '),
    })
    return { nome: `Fechamento-${ciclo.codigo}${aberto ? '-parcial' : ''}.pdf`, pdf_base64: pdf.toString('base64') }
  },

  // Resumo do Painel em PDF: os números vêm prontos do app (os mesmos da tela); o servidor só monta o documento
  async painel(b, u) {
    const d = b.dados
    if (!d || typeof d !== 'object' || !Array.isArray(d.viveiros)) throw erro('Dados do painel ausentes')
    if (JSON.stringify(d).length > 2e6) throw erro('Dados do painel grandes demais')
    const cfg = await lerConfig(u.db)
    const { geradoEm } = agoraBR()
    const pdf = await painelPdf({ cfg, d, usuario: u.nome, geradoEm })
    return { nome: `Painel-${String(d.data || '').slice(0, 10)}.pdf`, pdf_base64: pdf.toString('base64') }
  },

  // comprovante de evento (carta de correção ou cancelamento): PDF ou XML
  async evento(b, u) {
    const ev = ok(await u.db.from('nfe_eventos').select('*').eq('id', b.evento_id).single())
    if (!ev.nota_id) throw erro('Evento sem nota')
    if (b.formato === 'xml') {
      if (!ev.xml) throw erro('Este evento não foi registrado na SEFAZ (sem XML)')
      return { nome: `${ev.tipo === 'cce' ? 'CCe' : 'Cancelamento'}-${ev.seq}-${ev.id.slice(0, 8)}.xml`, xml: '<?xml version="1.0" encoding="UTF-8"?>' + ev.xml }
    }
    const nota = ok(await u.db.from('notas_fiscais').select('*').eq('id', ev.nota_id).single())
    const cfg = await lerConfig(u.db)
    const pdf = await eventoPdf(ev, nota, cfg)
    return { nome: `${ev.tipo === 'cce' ? 'Carta-de-correcao-' + ev.seq : 'Cancelamento'}-NFe-${nota.serie}-${nota.numero}.pdf`, pdf_base64: pdf.toString('base64') }
  },

  async danfe(b, u) {
    const nota = ok(await u.db.from('notas_fiscais').select('*').eq('id', b.nota_id).single())
    const cfg = await lerConfig(u.db)
    const pdf = await danfePdf(nota, cfg)
    return { nome: `DANFE-${nota.serie}-${nota.numero}.pdf`, pdf_base64: pdf.toString('base64') }
  },
}

// grava o resultado da autorização
// ---------------- NF-e recebidas (notas emitidas contra o CNPJ da empresa) ----------------
const UMA_HORA = 3600e3
const horaBr = (d) => new Date(d).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' })

// dígito verificador da chave de acesso (módulo 11)
function dvChave(c) {
  let soma = 0, peso = 2
  for (let i = 42; i >= 0; i--) { soma += Number(c[i]) * peso; peso = peso === 9 ? 2 : peso + 1 }
  const r = soma % 11, dv = r < 2 ? 0 : 11 - r
  return dv === Number(c[43])
}

async function gravaDocs(u, docs, cnpj) {
  const resumos = [], completas = [], eventos = []
  for (const d of docs) {
    if (d.schema.startsWith('resNFe')) resumos.push(deResumo(d.xml, d.nsu))
    else if (d.schema.startsWith('procNFe')) completas.push(deCompleta(d.xml, d.nsu))
    else if (d.schema.startsWith('resEvento') || d.schema.startsWith('procEventoNFe')) eventos.push(deEvento(d.xml))
  }
  // notas da própria empresa (quando ela aparece como emitente) não entram
  const deFora = (r) => r.chave && r.emit_cnpj !== cnpj
  const rs = resumos.filter(deFora), cs = completas.filter(deFora)
  const chaves = [...new Set([...rs, ...cs].map((r) => r.chave))]
  const ja = chaves.length ? ok(await u.db.from('nfe_recebidas').select('chave').in('chave', chaves)).map((r) => r.chave) : []
  const agora = new Date().toISOString()
  if (rs.length) ok(await u.db.from('nfe_recebidas').upsert(rs.map((r) => ({ ...r, atualizado_em: agora })), { onConflict: 'chave' }))
  if (cs.length) ok(await u.db.from('nfe_recebidas').upsert(cs.map((r) => ({ ...r, atualizado_em: agora })), { onConflict: 'chave' }))
  let canceladas = 0
  for (const e of eventos) {
    if (!e.chave) continue
    if (e.tipo === '110111') {   // cancelada pelo fornecedor
      const r = ok(await u.db.from('nfe_recebidas').update({ situacao: 'cancelada', atualizado_em: agora }).eq('chave', e.chave).select('chave'))
      canceladas += r.length
    } else if (MANIF_POR_TP[e.tipo] && e.cnpj === cnpj) {   // manifestação da própria empresa (feita aqui ou em outro sistema)
      ok(await u.db.from('nfe_recebidas').update({ manifestacao: MANIF_POR_TP[e.tipo], manifestado_em: e.quando || agora, atualizado_em: agora })
        .eq('chave', e.chave).is('manifestacao', null))
    }
  }
  return { novas: chaves.filter((c) => !ja.includes(c)).length, completas: cs.length, canceladas }
}

async function contextoRecebidas(u) {
  const cfg = await lerConfig(u.db)
  const cert = await lerCertificado(u.db)
  const cnpj = so(cfg.emitente?.cnpj)
  if (cnpj.length !== 14) throw erro('CNPJ da empresa não configurado (Configurações › Nota fiscal)')
  return { cfg, cert, cnpj, cUF: UF_COD[cfg.emitente?.uf] || 28, amb: 1 }   // notas recebidas: sempre o ambiente de produção
}

const ACOES_RECEBIDAS = {
  // busca na SEFAZ os documentos novos (lotes de até 50) desde o último NSU
  async recebidas_consultar(b, u) {
    const dist = ok(await u.db.from('nfe_dist').select('*').eq('id', 1).single())
    if (dist.proxima_em && new Date(dist.proxima_em) > new Date())
      throw erro(`A SEFAZ só aceita nova consulta a partir das ${horaBr(dist.proxima_em)} (1 hora depois da última sem notas novas). Consultar antes bloqueia o certificado.`, 429)
    const { cert, cnpj, cUF, amb } = await contextoRecebidas(u)
    let ult = Number(dist.ult_nsu || 0), max = dist.max_nsu, cstat = null, motivo = null, proxima = null
    const tot = { novas: 0, completas: 0, canceladas: 0, documentos: 0 }
    const t0 = Date.now()
    for (let i = 0; i < 20 && Date.now() - t0 < 40000; i++) {
      const r = await chamar('distribuicao', amb, montaDist({ ambiente: amb, cUF, cnpj, ultNSU: ult }), cert)
      cstat = campo(r, 'cStat'); motivo = campo(r, 'xMotivo')
      if (campo(r, 'ultNSU')) ult = Number(campo(r, 'ultNSU'))
      if (campo(r, 'maxNSU')) max = Number(campo(r, 'maxNSU'))
      // 137 = nenhum documento neste trecho. Se ainda há NSU à frente (documentos antigos já expiraram), segue; no fim, espera 1 hora
      if (cstat === '137') { if (max != null && ult < max) continue; proxima = new Date(Date.now() + UMA_HORA); break }
      if (cstat !== '138') { if (cstat === '656') proxima = new Date(Date.now() + UMA_HORA); break }
      const docs = lerLote(r)
      tot.documentos += docs.length
      const g = await gravaDocs(u, docs, cnpj)
      tot.novas += g.novas; tot.completas += g.completas; tot.canceladas += g.canceladas
      if (max != null && ult >= max) { proxima = new Date(Date.now() + UMA_HORA); break }   // chegou ao fim: a próxima só daqui a 1 hora
    }
    ok(await u.db.from('nfe_dist').update({ ult_nsu: ult, max_nsu: max, consultado_em: new Date().toISOString(), proxima_em: proxima?.toISOString() || null,
      cstat, motivo, novas: tot.novas, consultado_por: u.nome }).eq('id', 1))
    // ciência automática (22/12/2026, decidido pelo Antônio): a SEFAZ só aceita a ciência até 10 dias da autorização — sem ela o XML não sai.
    // Vale para as notas que chegaram só como resumo, sem manifestação, emitidas nos últimos 9 dias
    let ciencia = null
    try {
      const pend = ok(await u.db.from('nfe_recebidas').select('chave').is('manifestacao', null).is('xml', null).eq('situacao', 'autorizada')
        .gte('emissao', new Date(Date.now() - 9 * 864e5).toISOString()).order('emissao').limit(20)).map((r) => r.chave)
      // 24/12/2026: também as chaves que o Sistema de Vistos grava nas observações do Apresenta.me ([chave=…]) — a SEFAZ às vezes não manda nem o
      // resumo dessas (ex.: NF 970015 da Guaraves); lançamentos com competência nos últimos 10 dias, chave válida, modelo 55, de outro CNPJ
      const lanc = ok(await u.db.from('financeiro_lancamentos').select('observacoes').like('observacoes', '%[chave=%')
        .gte('competencia', new Date(Date.now() - 10 * 864e5).toISOString().slice(0, 10)))
      const doVistos = [...new Set(lanc.flatMap((l) => [...String(l.observacoes).matchAll(/\[chave=(\d+)\]/g)].map((m) => m[1].slice(-44))))]
        .filter((c) => c.length === 44 && c.slice(20, 22) === '55' && c.slice(6, 20) !== cnpj && dvChave(c))
      const ja = doVistos.length ? ok(await u.db.from('nfe_recebidas').select('chave').in('chave', doVistos)).map((r) => r.chave) : []
      for (const c of doVistos) if (!ja.includes(c) && !pend.includes(c) && pend.length < 20) pend.push(c)
      if (pend.length) ciencia = await ACOES_RECEBIDAS.recebidas_manifestar({ tipo: 'ciencia', chaves: pend }, u)
    } catch (e) { ciencia = { registradas: 0, falhas: [{ motivo: e.message }] } }
    if (!['137', '138'].includes(cstat)) throw erro(`A SEFAZ recusou a consulta (${cstat}): ${motivo}`)
    return { ...tot, cstat, motivo, ult_nsu: ult, max_nsu: max, proxima_em: proxima, falta: max != null && ult < max, ciencia }
  },

  // manifestação do destinatário: ciência (libera o XML completo) para várias notas; as outras, uma por vez
  async recebidas_manifestar(b, u) {
    const tipo = b.tipo || 'ciencia'
    if (!MANIF[tipo]) throw erro('Manifestação desconhecida')
    const just = String(b.justificativa || '').trim()
    if (tipo === 'nao_realizada' && (just.length < 15 || just.length > 255)) throw erro('Informe o motivo (15 a 255 caracteres)')
    let chaves = Array.isArray(b.chaves) ? b.chaves.filter((c) => /^\d{44}$/.test(c)) : null
    if (!chaves) chaves = ok(await u.db.from('nfe_recebidas').select('chave').is('manifestacao', null).is('xml', null).eq('situacao', 'autorizada')
      .order('emissao', { ascending: false }).limit(20)).map((r) => r.chave)
    if (!['ciencia', 'confirmada'].includes(tipo) && chaves.length !== 1) throw erro('Escolha uma nota')
    chaves = chaves.slice(0, 20)
    if (!chaves.length) return { registradas: 0, falhas: [] }
    const { cert, cnpj } = await contextoRecebidas(u)
    const eventos = chaves.map((chave) => assinar(montaManifestacao({ ambiente: 1, cnpj, chave, tipo, justificativa: just, dhEvento: dataHoraBR() }).xml, 'infEvento', cert))
    const r = await chamar('eventoAN', 1, `<envEvento xmlns="${NS}" versao="1.00"><idLote>${idLote()}</idLote>${eventos.join('')}</envEvento>`, cert)
    const rets = r.match(/<retEvento[\s\S]*?<\/retEvento>/g) || []
    if (!rets.length) throw erro(`A SEFAZ não registrou (${campo(r, 'cStat')}): ${campo(r, 'xMotivo')}`)
    const agora = new Date().toISOString()
    let registradas = 0
    const falhas = []
    for (const ret of rets) {
      const ch = campo(ret, 'chNFe'), c = campo(ret, 'cStat'), m = campo(ret, 'xMotivo')
      if (!ch) continue
      if (['135', '136', '573'].includes(c)) {   // 573 = já registrada antes
        registradas++
        // upsert: a nota pode ainda não ter vindo na consulta (ciência pela chave) — fica registrada e o resto chega depois
        ok(await u.db.from('nfe_recebidas').upsert({ chave: ch, emit_cnpj: ch.slice(6, 20), manifestacao: tipo, manifestado_em: agora, manifestado_por: u.nome,
          manifest_motivo: null, observacao: tipo === 'nao_realizada' ? just : undefined, atualizado_em: agora }, { onConflict: 'chave' }))
      } else {
        falhas.push({ chave: ch, cStat: c, motivo: m })
        ok(await u.db.from('nfe_recebidas').update({ manifest_motivo: `${c}: ${m}`, atualizado_em: agora }).eq('chave', ch))
      }
    }
    return { registradas, falhas }
  },

  // busca uma nota pela chave (depois da ciência, para não esperar a próxima consulta)
  async recebidas_baixar(b, u) {
    if (!/^\d{44}$/.test(b.chave || '')) throw erro('Chave inválida')
    const { cert, cnpj, cUF, amb } = await contextoRecebidas(u)
    const r = await chamar('distribuicao', amb, montaDist({ ambiente: amb, cUF, cnpj, chave: b.chave }), cert)
    const c = campo(r, 'cStat'), m = campo(r, 'xMotivo')
    if (c === '656') ok(await u.db.from('nfe_dist').update({ proxima_em: new Date(Date.now() + UMA_HORA).toISOString(), cstat: c, motivo: m }).eq('id', 1))
    if (c !== '138') throw erro(c === '632' || c === '640' ? 'A nota completa ainda não está liberada: faça a ciência da operação e tente de novo em alguns minutos.'
      : c === '137' ? 'A SEFAZ ainda está preparando a nota completa depois da ciência (costuma levar de alguns minutos a algumas horas). Ela chega sozinha numa próxima consulta.'
      : `A SEFAZ não devolveu a nota (${c}): ${m}`)
    const g = await gravaDocs(u, lerLote(r), cnpj)
    if (!g.completas) throw erro('A SEFAZ devolveu só o resumo: faça a ciência da operação e tente de novo em alguns minutos.')
    return g
  },

  // busca pela chave as notas já manifestadas que ainda não têm o XML (22/12/2026: a espera de 1 hora da SEFAZ vale só para a consulta
  // por NSU sem documentos novos; a consulta por chave pode ser feita antes). Até 10 por vez; para no 656 (consumo indevido)
  async recebidas_buscar_pendentes(b, u) {
    const pend = ok(await u.db.from('nfe_recebidas').select('chave').not('manifestacao', 'is', null).is('xml', null).eq('situacao', 'autorizada')
      .order('manifestado_em').limit(10)).map((r) => r.chave)
    const { cert, cnpj, cUF, amb } = await contextoRecebidas(u)
    let completas = 0, aguardando = 0, cstat = null, motivo = null
    for (const chave of pend) {
      const r = await chamar('distribuicao', amb, montaDist({ ambiente: amb, cUF, cnpj, chave }), cert)
      cstat = campo(r, 'cStat'); motivo = campo(r, 'xMotivo')
      if (cstat === '656') break
      if (cstat === '138') { const g = await gravaDocs(u, lerLote(r), cnpj); completas += g.completas; if (!g.completas) aguardando++ }
      else aguardando++
    }
    if (cstat === '656') throw erro(`A SEFAZ pediu para esperar (656): ${motivo}. Já vieram ${completas} nota(s).`)
    return { tentadas: pend.length, completas, aguardando }
  },

  // diagnóstico: resposta da SEFAZ sem os documentos (para conferir ambiente, versão e mensagens)
  async recebidas_diagnostico(b, u) {
    const { cert, cnpj, cUF, amb } = await contextoRecebidas(u)
    const pedido = montaDist({ ambiente: amb, cUF, cnpj, chave: /^\d{44}$/.test(b.chave || '') ? b.chave : undefined, nsu: b.nsu, ultNSU: b.ult_nsu })
    const r = await chamar('distribuicao', amb, pedido, cert)
    return { pedido, resposta: r.replace(/(<docZip[^>]*>)[^<]*/g, '$1…').slice(0, 4000) }
  },

  // situação da inscrição estadual no cadastro da SEFAZ (como os fornecedores a veem)
  async cadastro_sefaz(b, u) {
    const { cert, cnpj, cfg } = await contextoRecebidas(u)
    const uf = b.uf || cfg.emitente?.uf || 'SE', doc = so(b.cnpj || cnpj)
    const r = await chamar('cadastro', 1, `<ConsCad xmlns="${NS}" versao="2.00"><infCons><xServ>CONS-CAD</xServ><UF>${uf}</UF><CNPJ>${doc}</CNPJ></infCons></ConsCad>`, cert)
    return { resposta: r.slice(0, 4000) }
  },

  async recebidas_xml(b, u) {
    const n = ok(await u.db.from('nfe_recebidas').select('chave, xml').eq('chave', b.chave).single())
    if (!n.xml) throw erro('Esta nota ainda não tem o XML completo')
    return { nome: `NFe-${n.chave}.xml`, xml: n.xml.startsWith('<?xml') ? n.xml : '<?xml version="1.0" encoding="UTF-8"?>' + n.xml }
  },

  async recebidas_danfe(b, u) {
    const n = ok(await u.db.from('nfe_recebidas').select('chave, xml, situacao, emit_nome, numero').eq('chave', b.chave).single())
    if (!n.xml) throw erro('Esta nota ainda não tem o XML completo')
    const { nota, cfg } = danfeDeXml(n.xml, n.situacao)
    const pdf = await danfePdf(nota, cfg)
    return { nome: `DANFE-${n.numero}-${String(n.emit_nome || '').replace(/[^\w]+/g, '-').slice(0, 30)}.pdf`, pdf_base64: pdf.toString('base64') }
  },
}
Object.assign(ACOES, ACOES_RECEBIDAS)

async function registraRetorno(u, nota, assinada, prot, r) {
  const c = campo(prot || r, 'cStat'), motivo = campo(prot || r, 'xMotivo')
  const agora = new Date().toISOString()
  let upd
  if (prot && ['100', '150'].includes(c)) {
    upd = { status: 'autorizada', cstat: c, motivo, protocolo: campo(prot, 'nProt'), autorizada_em: campo(prot, 'dhRecbto') || agora,
      xml: `<nfeProc xmlns="${NS}" versao="4.00">${assinada.replace(/^<\?xml[^>]*\?>/, '')}${prot}</nfeProc>` }
  } else if (prot && ['110', '301', '302', '303'].includes(c)) {
    upd = { status: 'denegada', cstat: c, motivo, protocolo: campo(prot, 'nProt'), xml: `<nfeProc xmlns="${NS}" versao="4.00">${assinada}${prot}</nfeProc>` }
  } else {
    upd = { status: 'rejeitada', cstat: c, motivo: motivo || 'Sem motivo informado pela SEFAZ' }
  }
  return ok(await u.db.from('notas_fiscais').update({ ...upd, atualizado_em: agora }).eq('id', nota.id).select().single())
}

async function registraEvento(u, nota, tipo, texto) {
  const cfg = await lerConfig(u.db)
  const cert = await lerCertificado(u.db)
  let seq = 1
  if (tipo === 'cce') {
    const ant = ok(await u.db.from('nfe_eventos').select('seq').eq('nota_id', nota.id).eq('tipo', 'cce').eq('cstat', '135'))
    seq = ant.reduce((m, e) => Math.max(m, e.seq), 0) + 1
    if (seq > 20) throw erro('Limite de 20 cartas de correção por nota')
  }
  const { xml } = montaEvento({ ambiente: nota.ambiente, cnpj: cfg.emitente.cnpj, chave: nota.chave, tipo, seq, nProt: nota.protocolo, texto, dhEvento: dataHoraBR() })
  const assinado = assinar(xml, 'infEvento', cert)
  const r = await chamar('evento', nota.ambiente, `<envEvento xmlns="${NS}" versao="1.00"><idLote>${idLote()}</idLote>${assinado}</envEvento>`, cert)
  const ret = bloco(r, 'retEvento') || r
  const c = campo(ret, 'cStat'), motivo = campo(ret, 'xMotivo')
  const valido = ['135', '136', '155'].includes(c)
  ok(await u.db.from('nfe_eventos').insert({ nota_id: nota.id, tipo, seq, texto, ambiente: nota.ambiente, serie: nota.serie, numero_ini: nota.numero,
    numero_fim: nota.numero, xml: valido ? `<procEventoNFe xmlns="${NS}" versao="1.00">${assinado}${ret}</procEventoNFe>` : null,
    protocolo: campo(ret, 'nProt'), cstat: c, motivo, lancado_por: u.nome }))
  if (!valido) throw erro(`SEFAZ não registrou o evento (${c}): ${motivo}`)
  if (tipo === 'cancelamento') ok(await u.db.from('notas_fiscais').update({ status: 'cancelada', motivo: 'Cancelada: ' + texto, atualizado_em: new Date().toISOString() }).eq('id', nota.id))
  return { cStat: c, motivo, protocolo: campo(ret, 'nProt'), seq }
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ erro: 'Use POST' })
  try {
    const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '')
    if (!token) throw erro('Faça login', 401)
    const dbu = clienteDo(token)
    const { data: du, error: eu } = await dbu.auth.getUser(token)
    if (eu || !du?.user) throw erro('Sessão expirada: entre de novo', 401)
    const p = ok(await dbu.from('perfis').select('nome, perfil').eq('user_id', du.user.id).maybeSingle())
    if (!['gestor', 'admin'].includes(p?.perfil)) throw erro('Só gestor ou administrador emite nota fiscal', 403)
    const b = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {})
    const acao = ACOES[b.acao]
    if (!acao) throw erro('Ação desconhecida')
    const r = await acao(b, { ...p, uid: du.user.id, db: dbu })
    res.status(200).json(r ?? {})
  } catch (e) {
    console.error('[nfe]', e.status || 500, e.message)
    res.status(e.status && e.status < 600 ? e.status : 500).json({ erro: e.message || String(e) })
  }
}
