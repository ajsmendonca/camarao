// NF-e recebidas (22/12/2026): notas emitidas contra o CNPJ da empresa, pela Distribuição DF-e do Ambiente Nacional,
// e a manifestação do destinatário (ciência, confirmação, desconhecimento, operação não realizada).
import zlib from 'node:zlib'
import { NS, dataHoraBR } from './xml.js'

const so = (s) => String(s ?? '').replace(/\D/g, '')
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const des = (s) => s == null ? null : String(s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
// lê a 1ª ocorrência de uma tag (com ou sem atributos) dentro de um trecho
export const tg = (xml, nome) => { const m = String(xml ?? '').match(new RegExp(`<${nome}(?:\\s[^>]*)?>([^<]*)</${nome}>`)); return m ? des(m[1]) : null }
export const bl = (xml, nome) => (String(xml ?? '').match(new RegExp(`<${nome}(?:\\s[^>]*)?>[\\s\\S]*?</${nome}>`)) || [])[0] ?? null
const num = (v) => v == null || v === '' ? null : Number(v)

// pedido à Distribuição DF-e: pelo último NSU (lote de até 50 documentos) ou por uma chave
export function montaDist({ ambiente, cUF, cnpj, ultNSU, chave, nsu }) {
  const pedido = chave ? `<consChNFe><chNFe>${chave}</chNFe></consChNFe>`
    : nsu ? `<consNSU><NSU>${String(nsu).padStart(15, '0')}</NSU></consNSU>`
    : `<distNSU><ultNSU>${String(ultNSU || 0).padStart(15, '0')}</ultNSU></distNSU>`
  return `<distDFeInt xmlns="${NS}" versao="1.01"><tpAmb>${ambiente}</tpAmb><cUFAutor>${cUF}</cUFAutor><CNPJ>${so(cnpj)}</CNPJ>${pedido}</distDFeInt>`
}

// documentos do lote: cada docZip é um XML compactado (gzip) em base64
export function lerLote(ret) {
  const docs = []
  const re = /<docZip\s+([^>]*)>([^<]*)<\/docZip>/g
  let m
  while ((m = re.exec(ret))) {
    const nsu = Number((m[1].match(/NSU="(\d+)"/) || [])[1] || 0)
    const schema = (m[1].match(/schema="([^"]+)"/) || [])[1] || ''
    let xml = ''
    try { xml = zlib.gunzipSync(Buffer.from(m[2], 'base64')).toString('utf8') } catch { continue }
    docs.push({ nsu, schema, xml })
  }
  return docs
}

const SIT = { 1: 'autorizada', 2: 'denegada', 3: 'cancelada' }

// resumo da NF-e (antes da ciência)
export function deResumo(xml, nsu) {
  return { chave: tg(xml, 'chNFe'), nsu, emit_cnpj: so(tg(xml, 'CNPJ') || tg(xml, 'CPF')), emit_nome: tg(xml, 'xNome'), emit_ie: tg(xml, 'IE'),
    emissao: tg(xml, 'dhEmi'), valor: num(tg(xml, 'vNF')), tipo_nf: num(tg(xml, 'tpNF')), situacao: SIT[tg(xml, 'cSitNFe')] || 'autorizada',
    protocolo: tg(xml, 'nProt') }
}

// itens da nota completa
export function itensDe(xml) {
  const itens = []
  const re = /<det\s[^>]*>([\s\S]*?)<\/det>/g
  let m
  while ((m = re.exec(xml))) {
    const d = m[1], icms = bl(d, 'ICMS') || ''
    itens.push({ codigo: tg(d, 'cProd'), descricao: tg(d, 'xProd'), ncm: tg(d, 'NCM'), cfop: tg(d, 'CFOP'), unidade: tg(d, 'uCom'),
      quantidade: num(tg(d, 'qCom')), valor_unit: num(tg(d, 'vUnCom')), valor: num(tg(d, 'vProd')),
      orig: tg(icms, 'orig'), cst_icms: tg(icms, 'CST') || tg(icms, 'CSOSN'), aliq_icms: num(tg(icms, 'pICMS')) })
  }
  return itens
}

// nota completa (procNFe)
export function deCompleta(xml, nsu) {
  const inf = bl(xml, 'infNFe') || xml, emit = bl(inf, 'emit') || '', ide = bl(inf, 'ide') || ''
  const chave = (inf.match(/Id="NFe(\d{44})"/) || [])[1] || tg(bl(xml, 'protNFe'), 'chNFe')
  const prot = bl(xml, 'protNFe') || ''
  return { chave, nsu, emit_cnpj: so(tg(emit, 'CNPJ') || tg(emit, 'CPF')), emit_nome: tg(emit, 'xNome'), emit_ie: tg(emit, 'IE'),
    emissao: tg(ide, 'dhEmi') || tg(ide, 'dEmi'), valor: num(tg(bl(inf, 'ICMSTot'), 'vNF')), tipo_nf: num(tg(ide, 'tpNF')),
    natureza: tg(ide, 'natOp'), protocolo: tg(prot, 'nProt'), xml, itens: itensDe(inf) }
}

// eventos de interesse (resEvento / procEventoNFe): cancelamento pelo emitente e as manifestações da própria empresa
export function deEvento(xml) {
  return { chave: tg(xml, 'chNFe'), tipo: tg(xml, 'tpEvento'), cnpj: so(tg(xml, 'CNPJ')), quando: tg(xml, 'dhEvento') || tg(xml, 'dhRegEvento'),
    cstat: tg(bl(xml, 'retEvento') || '', 'cStat') }
}

export const MANIF = {
  ciencia:       { tp: '210210', desc: 'Ciencia da Operacao' },
  confirmada:    { tp: '210200', desc: 'Confirmacao da Operacao' },
  desconhecida:  { tp: '210220', desc: 'Desconhecimento da Operacao' },
  nao_realizada: { tp: '210240', desc: 'Operacao nao Realizada' },
}
export const MANIF_POR_TP = Object.fromEntries(Object.entries(MANIF).map(([k, v]) => [v.tp, k]))

// evento de manifestação do destinatário (órgão 91 = Ambiente Nacional), sem assinatura
export function montaManifestacao({ ambiente, cnpj, chave, tipo, justificativa, dhEvento }) {
  const e = MANIF[tipo]
  const id = `ID${e.tp}${chave}01`
  const det = `<detEvento versao="1.00"><descEvento>${e.desc}</descEvento>` + (tipo === 'nao_realizada' ? `<xJust>${esc(justificativa)}</xJust>` : '') + '</detEvento>'
  const xml = `<evento xmlns="${NS}" versao="1.00"><infEvento Id="${id}"><cOrgao>91</cOrgao><tpAmb>${ambiente}</tpAmb><CNPJ>${so(cnpj)}</CNPJ>` +
    `<chNFe>${chave}</chNFe><dhEvento>${dhEvento || dataHoraBR()}</dhEvento><tpEvento>${e.tp}</tpEvento><nSeqEvento>1</nSeqEvento>` +
    `<verEvento>1.00</verEvento>${det}</infEvento></evento>`
  return { xml, id }
}

const MOD_FRETE = (v) => (v == null ? 9 : Number(v))

// monta os dados que o DANFE usa a partir do XML de uma nota recebida (o emitente é o fornecedor)
export function danfeDeXml(xml, situacao) {
  const inf = bl(xml, 'infNFe') || '', emit = bl(inf, 'emit') || '', dest = bl(inf, 'dest') || '', ide = bl(inf, 'ide') || ''
  const ee = bl(emit, 'enderEmit') || '', ed = bl(dest, 'enderDest') || '', tr = bl(inf, 'transp') || '', vol = bl(tr, 'vol') || ''
  const prot = bl(xml, 'protNFe') || '', tot = bl(inf, 'ICMSTot') || ''
  const chave = (inf.match(/Id="NFe(\d{44})"/) || [])[1]
  const cfg = {
    emitente: { razao: tg(emit, 'xNome'), cnpj: tg(emit, 'CNPJ') || tg(emit, 'CPF'), ie: tg(emit, 'IE'), logradouro: tg(ee, 'xLgr'), numero: tg(ee, 'nro'),
      complemento: tg(ee, 'xCpl'), bairro: tg(ee, 'xBairro'), municipio: tg(ee, 'xMun'), uf: tg(ee, 'UF'), cep: tg(ee, 'CEP'), fone: tg(ee, 'fone') },
    padroes: { natureza: tg(ide, 'natOp'), mod_frete: MOD_FRETE(tg(tr, 'modFrete')) },
  }
  const nota = {
    chave, numero: Number(tg(ide, 'nNF')), serie: Number(tg(ide, 'serie')), tipo_nf: tg(ide, 'tpNF') ?? 1, ambiente: Number(tg(ide, 'tpAmb') || 1),
    status: situacao === 'cancelada' ? 'cancelada' : 'autorizada', protocolo: tg(prot, 'nProt'), autorizada_em: tg(prot, 'dhRecbto'),
    emitida_em: tg(ide, 'dhEmi') || tg(ide, 'dEmi'), valor_total: num(tg(tot, 'vNF')), valor_icms: num(tg(tot, 'vICMS')),
    destinatario: { nome: tg(dest, 'xNome'), documento: tg(dest, 'CNPJ') || tg(dest, 'CPF'), logradouro: tg(ed, 'xLgr'), numero: tg(ed, 'nro'),
      complemento: tg(ed, 'xCpl'), bairro: tg(ed, 'xBairro'), cep: tg(ed, 'CEP'), municipio: tg(ed, 'xMun'), uf: tg(ed, 'UF'), fone: tg(ed, 'fone'),
      ie: tg(dest, 'IE'), ind_ie: tg(dest, 'indIEDest') },
    transporte: { mod_frete: MOD_FRETE(tg(tr, 'modFrete')), volumes: num(tg(vol, 'qVol')), especie: tg(vol, 'esp'), peso_bruto: num(tg(vol, 'pesoB')),
      peso_liquido: num(tg(vol, 'pesoL')) },
    itens: itensDe(inf), info_complementar: tg(bl(inf, 'infAdic') || '', 'infCpl'), xml,
  }
  return { nota, cfg }
}
