// Montagem do XML da NF-e 4.00 (modelo 55) — leiaute da NT 2025.002 (pacote PL_010 v1.30), com o grupo IBS/CBS da reforma
// tributária como na NF 48 emitida pela Focus NFe (CST 000, cClassTrib 000001, IBS UF 0,1% e CBS 0,9% — alíquotas de teste de 2026).
// Só o que a Barra Maricultura usa: venda de produção própria, um ou mais itens, ICMS 00 (tributado integralmente),
// PIS/COFINS por CST (alíquota ou não tributado), frete, volumes, pagamento e informações complementares.
import crypto from 'node:crypto'

export const NS = 'http://www.portalfiscal.inf.br/nfe'
export const UF_COD = { RO: 11, AC: 12, AM: 13, RR: 14, PA: 15, AP: 16, TO: 17, MA: 21, PI: 22, CE: 23, RN: 24, PB: 25, PE: 26, AL: 27, SE: 28, BA: 29,
  MG: 31, ES: 32, RJ: 33, SP: 35, PR: 41, SC: 42, RS: 43, MS: 50, MT: 51, GO: 52, DF: 53 }
export const HOMOLOG_DEST = 'NF-E EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL'
export const VER_PROC = 'BarraMaricultura 1.0'

const so = (s) => String(s ?? '').replace(/\D/g, '')
export const esc = (s) => String(s ?? '').replace(/\s+/g, ' ').trim()
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
const d2 = (n) => (Math.round(Number(n) * 100) / 100).toFixed(2)
const d4 = (n) => (Math.round(Number(n) * 10000) / 10000).toFixed(4)
const tag = (nome, valor) => (valor === undefined || valor === null || valor === '' ? '' : `<${nome}>${valor}</${nome}>`)

// data/hora no fuso de Brasília (a SEFAZ exige o deslocamento): 2026-12-01T10:15:00-03:00
export function dataHoraBR(d = new Date()) {
  const b = new Date(d.getTime() - 3 * 3600e3)
  return b.toISOString().slice(0, 19) + '-03:00'
}

// dígito verificador da chave (módulo 11, pesos 2 a 9 da direita para a esquerda)
export function digitoChave(chave43) {
  let soma = 0, peso = 2
  for (let i = chave43.length - 1; i >= 0; i--) { soma += Number(chave43[i]) * peso; peso = peso === 9 ? 2 : peso + 1 }
  const r = soma % 11
  return r < 2 ? 0 : 11 - r
}

export function montaChave({ cUF, dhEmi, cnpj, mod = 55, serie, nNF, tpEmis = 1, cNF }) {
  const aamm = dhEmi.slice(2, 4) + dhEmi.slice(5, 7)
  const c43 = `${String(cUF).padStart(2, '0')}${aamm}${so(cnpj).padStart(14, '0')}${String(mod).padStart(2, '0')}` +
    `${String(serie).padStart(3, '0')}${String(nNF).padStart(9, '0')}${tpEmis}${String(cNF).padStart(8, '0')}`
  return c43 + digitoChave(c43)
}

// código numérico aleatório de 8 dígitos, diferente do número da nota e sem sequências óbvias
export function codigoNumerico(nNF) {
  for (;;) {
    const c = String(crypto.randomInt(10000000, 99999999))
    if (Number(c) !== Number(nNF) && !/^(\d)\1{7}$/.test(c) && c !== '12345678' && c !== '87654321') return c
  }
}

const endereco = (nome, e) => `<${nome}>` +
  tag('xLgr', esc(e.logradouro)) + tag('nro', esc(e.numero || 'S/N')) + tag('xCpl', esc(e.complemento)) + tag('xBairro', esc(e.bairro)) +
  tag('cMun', so(e.cod_municipio)) + tag('xMun', esc(e.municipio)) + tag('UF', e.uf) + tag('CEP', so(e.cep)) +
  '<cPais>1058</cPais><xPais>BRASIL</xPais>' + tag('fone', so(e.fone).length >= 6 ? so(e.fone) : '') + `</${nome}>`

// PIS ou COFINS por CST: 01/02 com alíquota; 04 a 09 não tributado
function pisCofins(nome, cst, aliq, base) {
  const c = String(cst).padStart(2, '0')
  if (['01', '02'].includes(c)) {
    if (!(Number(aliq) > 0)) base = 0   // alíquota zero: base zero (como na NF 48)
    const v = base * Number(aliq) / 100
    return { xml: `<${nome}><${nome}Aliq><CST>${c}</CST><vBC>${d2(base)}</vBC><p${nome}>${d4(aliq)}</p${nome}><v${nome}>${d2(v)}</v${nome}></${nome}Aliq></${nome}>`, valor: Math.round(v * 100) / 100 }
  }
  if (['04', '05', '06', '07', '08', '09'].includes(c)) return { xml: `<${nome}><${nome}NT><CST>${c}</CST></${nome}NT></${nome}>`, valor: 0 }
  throw new Error(`CST de ${nome} ${c} não suportado (use 01, 02 ou 04 a 09)`)
}

/**
 * dados = { ambiente, serie, numero, dhEmi, emitente, destinatario, itens, pagamento, transporte, padroes, info_complementar, resp_tecnico }
 * itens: [{ codigo, descricao, ncm, cfop, unidade, quantidade, valor_unit, orig, cst_icms, aliq_icms, pis_cst, pis_aliq, cofins_cst, cofins_aliq }]
 * Devolve { xml (sem assinatura), chave, totais }.
 */
export function montaNFe(dados) {
  const { ambiente, serie, numero, emitente: em, destinatario: de, itens } = dados
  const padroes = dados.padroes || {}
  const dhEmi = dados.dhEmi || dataHoraBR()
  const cUF = UF_COD[em.uf]
  if (!cUF) throw new Error('UF do emitente inválida')
  if (!UF_COD[de.uf]) throw new Error('UF do destinatário inválida')
  if (!itens?.length) throw new Error('A nota precisa de pelo menos um item')
  const idDest = de.uf === em.uf ? 1 : 2
  const indIEDest = Number(de.ind_ie || (de.ie ? 1 : 9))
  const indFinal = indIEDest === 9 ? 1 : 0
  if (idDest === 2 && indFinal === 1) throw new Error('Venda para consumidor final de outro estado (DIFAL) ainda não é suportada — fale com o contador')
  const cNF = dados.cNF || codigoNumerico(numero)
  const chave = montaChave({ cUF, dhEmi, cnpj: em.cnpj, serie, nNF: numero, cNF })
  const doc = so(de.documento)
  if (![11, 14].includes(doc.length)) throw new Error('CPF/CNPJ do destinatário inválido')

  let vProd = 0, vBC = 0, vICMS = 0, vPIS = 0, vCOFINS = 0, vIBSUF = 0, vIBSMun = 0, vCBS = 0
  const rf = dados.reforma === undefined ? { pIBSUF: 0.1, pIBSMun: 0, pCBS: 0.9 } : dados.reforma   // null = não informa o grupo IBS/CBS
  const det = itens.map((it, i) => {
    const q = Number(it.quantidade), vu = Number(it.valor_unit)
    if (!(q > 0) || !(vu > 0)) throw new Error(`Item ${i + 1}: quantidade e valor unitário precisam ser maiores que zero`)
    const v = Math.round(q * vu * 100) / 100
    const cfop = it.cfop || (idDest === 1 ? '5101' : '6101')
    const aliq = Number(it.aliq_icms ?? 0)
    const cst = String(it.cst_icms || '00').padStart(2, '0')
    if (cst !== '00') throw new Error(`Item ${i + 1}: CST de ICMS ${cst} ainda não suportado (só 00)`)
    const icms = Math.round(v * aliq) / 100
    vProd += v; vBC += v; vICMS += icms
    const pis = pisCofins('PIS', it.pis_cst ?? '06', it.pis_aliq ?? 0, v)
    const cof = pisCofins('COFINS', it.cofins_cst ?? '06', it.cofins_aliq ?? 0, v)
    vPIS += pis.valor; vCOFINS += cof.valor
    let ibscbs = ''
    if (rf) {
      const iu = Math.round(v * Number(rf.pIBSUF)) / 100, im = Math.round(v * Number(rf.pIBSMun)) / 100, cb = Math.round(v * Number(rf.pCBS)) / 100
      vIBSUF += iu; vIBSMun += im; vCBS += cb
      ibscbs = `<IBSCBS><CST>${String(it.cst_ibscbs || '000').padStart(3, '0')}</CST><cClassTrib>${String(it.cclass_trib || '000001').padStart(6, '0')}</cClassTrib>` +
        `<gIBSCBS><vBC>${d2(v)}</vBC><gIBSUF><pIBSUF>${d4(rf.pIBSUF)}</pIBSUF><vIBSUF>${d2(iu)}</vIBSUF></gIBSUF>` +
        `<gIBSMun><pIBSMun>${d4(rf.pIBSMun)}</pIBSMun><vIBSMun>${d2(im)}</vIBSMun></gIBSMun><vIBS>${d2(iu + im)}</vIBS>` +
        `<gCBS><pCBS>${d4(rf.pCBS)}</pCBS><vCBS>${d2(cb)}</vCBS></gCBS></gIBSCBS></IBSCBS>`
    }
    const un = esc(it.unidade || 'kg')
    return `<det nItem="${i + 1}"><prod>` +
      tag('cProd', esc(it.codigo)) + '<cEAN>SEM GTIN</cEAN>' + tag('xProd', esc(it.descricao)) + tag('NCM', so(it.ncm)) +
      tag('CFOP', so(cfop)) + tag('uCom', un) + tag('qCom', d4(q)) + tag('vUnCom', d4(vu)) + tag('vProd', d2(v)) +
      '<cEANTrib>SEM GTIN</cEANTrib>' + tag('uTrib', un) + tag('qTrib', d4(q)) + tag('vUnTrib', d4(vu)) + '<indTot>1</indTot>' +
      '</prod><imposto>' +
      `<ICMS><ICMS00><orig>${Number(it.orig ?? 0)}</orig><CST>00</CST><modBC>3</modBC><vBC>${d2(v)}</vBC><pICMS>${d4(aliq)}</pICMS><vICMS>${d2(icms)}</vICMS></ICMS00></ICMS>` +
      pis.xml + cof.xml + ibscbs + '</imposto></det>'
  }).join('')
  vProd = Math.round(vProd * 100) / 100; vBC = Math.round(vBC * 100) / 100; vICMS = Math.round(vICMS * 100) / 100
  const vNF = vProd

  const ide = '<ide>' + tag('cUF', cUF) + tag('cNF', cNF) + tag('natOp', esc(padroes.natureza || 'VENDA')) + '<mod>55</mod>' +
    tag('serie', serie) + tag('nNF', numero) + tag('dhEmi', dhEmi) + tag('dhSaiEnt', dados.dhSaiEnt || dhEmi) + '<tpNF>1</tpNF>' +
    tag('idDest', idDest) + tag('cMunFG', so(em.cod_municipio)) + '<tpImp>1</tpImp><tpEmis>1</tpEmis>' + tag('cDV', chave.slice(-1)) +
    tag('tpAmb', ambiente) + '<finNFe>1</finNFe>' + tag('indFinal', indFinal) + tag('indPres', Number(padroes.ind_pres ?? 9)) +
    ([2, 3, 4, 9].includes(Number(padroes.ind_pres ?? 9)) ? '<indIntermed>0</indIntermed>' : '') +
    '<procEmi>0</procEmi>' + tag('verProc', VER_PROC) + '</ide>'

  const emit = '<emit>' + tag('CNPJ', so(em.cnpj)) + tag('xNome', esc(em.razao)) + tag('xFant', esc(em.fantasia)) +
    endereco('enderEmit', em) + tag('IE', so(em.ie)) + tag('CRT', em.crt || 3) + '</emit>'

  const nomeDest = Number(ambiente) === 2 ? HOMOLOG_DEST : esc(de.nome)
  const dest = '<dest>' + (doc.length === 14 ? tag('CNPJ', doc) : tag('CPF', doc)) + tag('xNome', nomeDest) +
    endereco('enderDest', de) + tag('indIEDest', indIEDest) + (indIEDest === 1 ? tag('IE', so(de.ie)) : '') + tag('email', esc(de.email)) + '</dest>'

  const total = '<total><ICMSTot>' + tag('vBC', d2(vBC)) + tag('vICMS', d2(vICMS)) + '<vICMSDeson>0.00</vICMSDeson><vFCP>0.00</vFCP>' +
    '<vBCST>0.00</vBCST><vST>0.00</vST><vFCPST>0.00</vFCPST><vFCPSTRet>0.00</vFCPSTRet>' + tag('vProd', d2(vProd)) +
    '<vFrete>0.00</vFrete><vSeg>0.00</vSeg><vDesc>0.00</vDesc><vII>0.00</vII><vIPI>0.00</vIPI><vIPIDevol>0.00</vIPIDevol>' +
    tag('vPIS', d2(vPIS)) + tag('vCOFINS', d2(vCOFINS)) + '<vOutro>0.00</vOutro>' + tag('vNF', d2(vNF)) + '</ICMSTot>' +
    (rf ? `<IBSCBSTot><vBCIBSCBS>${d2(vBC)}</vBCIBSCBS><gIBS><gIBSUF><vDif>0.00</vDif><vDevTrib>0.00</vDevTrib><vIBSUF>${d2(vIBSUF)}</vIBSUF></gIBSUF>` +
      `<gIBSMun><vDif>0.00</vDif><vDevTrib>0.00</vDevTrib><vIBSMun>${d2(vIBSMun)}</vIBSMun></gIBSMun><vIBS>${d2(vIBSUF + vIBSMun)}</vIBS>` +
      '<vCredPres>0.00</vCredPres><vCredPresCondSus>0.00</vCredPresCondSus></gIBS>' +
      `<gCBS><vDif>0.00</vDif><vDevTrib>0.00</vDevTrib><vCBS>${d2(vCBS)}</vCBS><vCredPres>0.00</vCredPres><vCredPresCondSus>0.00</vCredPresCondSus></gCBS></IBSCBSTot>` : '') +
    '</total>'

  const tr = dados.transporte || {}
  const vol = tr.volumes || tr.peso_bruto || tr.peso_liquido
    ? '<vol>' + tag('qVol', tr.volumes ? Math.round(Number(tr.volumes)) : '') + tag('esp', esc(tr.especie || (tr.volumes ? 'VOLUMES' : ''))) +
      tag('pesoL', tr.peso_liquido ? Number(tr.peso_liquido).toFixed(3) : '') + tag('pesoB', tr.peso_bruto ? Number(tr.peso_bruto).toFixed(3) : '') + '</vol>'
    : ''
  const transp = '<transp>' + tag('modFrete', Number(tr.mod_frete ?? padroes.mod_frete ?? 9)) + vol + '</transp>'

  const pg = dados.pagamento || {}
  const tPag = String(pg.forma || padroes.forma_pagamento || '90').padStart(2, '0')
  // vencimento (09/12/2026): grupo de cobrança com uma duplicata e pagamento a prazo
  const dEmi = String(dhEmi).slice(0, 10)
  const venc = /^\d{4}-\d{2}-\d{2}$/.test(pg.vencimento || '') && pg.vencimento >= dEmi && tPag !== '90' ? pg.vencimento : null
  const cobr = venc ? '<cobr><fat>' + tag('nFat', String(numero)) + tag('vOrig', d2(vNF)) + '<vDesc>0.00</vDesc>' + tag('vLiq', d2(vNF)) + '</fat>' +
    '<dup><nDup>001</nDup>' + tag('dVenc', venc) + tag('vDup', d2(vNF)) + '</dup></cobr>' : ''
  const pag = '<pag><detPag>' + (venc ? tag('indPag', venc > dEmi ? 1 : 0) : '') + tag('tPag', tPag) + (tPag === '99' ? tag('xPag', esc(pg.descricao || 'Outros')) : '') +
    tag('vPag', tPag === '90' ? '0.00' : d2(vNF)) + '</detPag></pag>'

  const infCpl = esc(dados.info_complementar)
  const infAdic = infCpl ? `<infAdic><infCpl>${infCpl}</infCpl></infAdic>` : ''
  const rt = dados.resp_tecnico
  const respTec = rt?.cnpj && rt?.contato && rt?.email && rt?.fone
    ? '<infRespTec>' + tag('CNPJ', so(rt.cnpj)) + tag('xContato', esc(rt.contato)) + tag('email', esc(rt.email)) + tag('fone', so(rt.fone)) + '</infRespTec>'
    : ''

  const xml = `<NFe xmlns="${NS}"><infNFe versao="4.00" Id="NFe${chave}">` + ide + emit + dest + det + total + transp + cobr + pag + infAdic + respTec + '</infNFe></NFe>'
  return { xml, chave, cNF, dhEmi, totais: { vProd, vBC, vICMS, vPIS: Math.round(vPIS * 100) / 100, vCOFINS: Math.round(vCOFINS * 100) / 100, vNF,
    vIBS: Math.round((vIBSUF + vIBSMun) * 100) / 100, vCBS: Math.round(vCBS * 100) / 100 } }
}

// pedido de evento (cancelamento 110111 ou carta de correção 110110), sem assinatura
export function montaEvento({ ambiente, cnpj, chave, tipo, seq = 1, nProt, texto, dhEvento }) {
  const tp = tipo === 'cancelamento' ? '110111' : '110110'
  const id = `ID${tp}${chave}${String(seq).padStart(2, '0')}`
  const det = tipo === 'cancelamento'
    ? `<detEvento versao="1.00"><descEvento>Cancelamento</descEvento>${tag('nProt', nProt)}${tag('xJust', esc(texto))}</detEvento>`
    : `<detEvento versao="1.00"><descEvento>Carta de Correcao</descEvento>${tag('xCorrecao', esc(texto))}` +
      '<xCondUso>A Carta de Correcao e disciplinada pelo paragrafo 1o-A do art. 7o do Convenio S/N, de 15 de dezembro de 1970 e pode ser utilizada para regularizacao de erro ocorrido na emissao de documento fiscal, desde que o erro nao esteja relacionado com: I - as variaveis que determinam o valor do imposto tais como: base de calculo, aliquota, diferenca de preco, quantidade, valor da operacao ou da prestacao; II - a correcao de dados cadastrais que implique mudanca do remetente ou do destinatario; III - a data de emissao ou de saida.</xCondUso></detEvento>'
  const xml = `<evento xmlns="${NS}" versao="1.00"><infEvento Id="${id}">` + tag('cOrgao', chave.slice(0, 2)) + tag('tpAmb', ambiente) +
    tag('CNPJ', so(cnpj)) + tag('chNFe', chave) + tag('dhEvento', dhEvento || dataHoraBR()) + tag('tpEvento', tp) + tag('nSeqEvento', seq) +
    '<verEvento>1.00</verEvento>' + det + '</infEvento></evento>'
  return { xml, id }
}

// pedido de inutilização de numeração, sem assinatura
export function montaInutilizacao({ ambiente, cUF, cnpj, serie, ini, fim, justificativa, ano }) {
  const aa = String(ano ?? new Date().getFullYear()).slice(-2)
  const id = `ID${cUF}${aa}${so(cnpj)}55${String(serie).padStart(3, '0')}${String(ini).padStart(9, '0')}${String(fim).padStart(9, '0')}`
  const xml = `<inutNFe xmlns="${NS}" versao="4.00"><infInut Id="${id}">` + tag('tpAmb', ambiente) + '<xServ>INUTILIZAR</xServ>' + tag('cUF', cUF) +
    tag('ano', aa) + tag('CNPJ', so(cnpj)) + '<mod>55</mod>' + tag('serie', serie) + tag('nNFIni', ini) + tag('nNFFin', fim) +
    tag('xJust', esc(justificativa)) + '</infInut></inutNFe>'
  return { xml, id }
}
