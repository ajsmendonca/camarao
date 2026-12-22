// DANFE retrato (A4), no modelo do Manual de Orientação do Contribuinte — mesmo desenho da NF 48 emitida pelo Meu Pescado.
// Gerado a partir da linha de notas_fiscais (dados usados na emissão) e da configuração do emitente.
import PDFDocument from 'pdfkit'
import bwipjs from 'bwip-js'

const brl = (n, d = 2) => Number(n || 0).toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d })
const so = (s) => String(s ?? '').replace(/\D/g, '')
const cnpjFmt = (s) => { const d = so(s); return d.length === 14 ? d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5') : d.length === 11 ? d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4') : d }
const cepFmt = (s) => { const d = so(s); return d.length === 8 ? `${d.slice(0, 2)}.${d.slice(2, 5)}-${d.slice(5)}` : d }
const dataBR = (iso) => { if (!iso) return ''; const d = new Date(iso); return d.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }) }
const horaBR = (iso) => { if (!iso) return ''; return new Date(iso).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo' }) }
const chaveFmt = (c) => String(c || '').replace(/(\d{4})(?=\d)/g, '$1 ')
const FRETE = { 0: '0-Por conta do Remetente', 1: '1-Do destinatário', 2: '2-Por conta de Terceiros', 3: '3-Próprio Remetente', 4: '4-Próprio Destinatário', 9: '9-Sem Transporte' }

export async function danfePdf(nota, cfg) {
  const em = cfg.emitente || {}
  const de = nota.destinatario || {}
  const tr = nota.transporte || {}
  const itens = nota.itens || []
  const amb = Number(nota.ambiente)
  const barras = await bwipjs.toBuffer({ bcid: 'code128', text: nota.chave, scale: 2, height: 10, includetext: false })

  const doc = new PDFDocument({ size: 'A4', margin: 0, info: { Title: `DANFE ${nota.serie}-${nota.numero}`, Author: em.razao || '' } })
  const partes = []
  doc.on('data', (c) => partes.push(c))
  const fim = new Promise((r) => doc.on('end', () => r(Buffer.concat(partes))))

  const M = 22, W = 595.28 - 2 * M
  // caixa com rótulo pequeno em cima e valor embaixo
  const cx = (x, y, w, h, rot, val, o = {}) => {
    doc.lineWidth(0.6).rect(x, y, w, h).stroke()
    if (rot) doc.font('Helvetica').fontSize(5.5).fillColor('#000').text(rot.toUpperCase(), x + 2, y + 1.5, { width: w - 4, lineBreak: false, ellipsis: true })
    if (val !== undefined && val !== null && val !== '') {
      doc.font(o.negrito ? 'Helvetica-Bold' : 'Helvetica').fontSize(o.tam || 8.5)
        .text(String(val), x + 2, y + (rot ? 8 : 2), { width: w - 4, align: o.alinha || 'left', lineBreak: !!o.quebra, ellipsis: !o.quebra, height: h - (rot ? 9 : 3) })
    }
  }
  const titulo = (t, y) => doc.font('Helvetica-Bold').fontSize(6.5).text(t, M, y, { lineBreak: false })

  let y = M
  // ---- canhoto
  cx(M, y, W - 110, 22, '', null)
  doc.font('Helvetica').fontSize(6.5).text(`RECEBEMOS DE ${String(em.razao || '').toUpperCase()} OS PRODUTOS E/OU SERVIÇOS CONSTANTES NA NOTA FISCAL ELETRÔNICA INDICADA AO LADO. ` +
    `DESTINATÁRIO: ${String(de.nome || '').toUpperCase()}. VALOR TOTAL: R$ ${brl(nota.valor_total)}`, M + 3, y + 3, { width: W - 116 })
  cx(M, y + 22, 110, 20, 'Data de recebimento', '')
  cx(M + 110, y + 22, W - 220, 20, 'Identificação e assinatura do recebedor', '')
  doc.lineWidth(0.6).rect(M + W - 110, y, 110, 42).stroke()
  doc.font('Helvetica-Bold').fontSize(11).text('NF-e', M + W - 110, y + 4, { width: 110, align: 'center' })
  doc.font('Helvetica').fontSize(9).text(`Nº ${String(nota.numero).padStart(9, '0').replace(/(\d{3})(\d{3})(\d{3})/, '$1.$2.$3')}`, M + W - 110, y + 18, { width: 110, align: 'center' })
  doc.text(`Série ${String(nota.serie).padStart(3, '0')}`, M + W - 110, y + 29, { width: 110, align: 'center' })
  y += 46
  doc.dash(2, { space: 2 }).moveTo(M, y).lineTo(M + W, y).stroke().undash()
  y += 6

  // ---- emitente / DANFE / chave
  const hTopo = 118
  cx(M, y, 220, hTopo, '', null)
  doc.font('Helvetica-Bold').fontSize(11).text(em.razao || '', M + 6, y + 14, { width: 208, align: 'center' })
  doc.font('Helvetica').fontSize(7.5).text(`${em.logradouro || ''}, ${em.numero || 'S/N'}${em.complemento ? ' - ' + em.complemento : ''}\n${em.bairro || ''}\n` +
    `${em.municipio || ''} - ${em.uf || ''}\nCEP: ${cepFmt(em.cep)}${em.fone ? ' - Tel.: ' + em.fone : ''}`, M + 6, y + 44, { width: 208, align: 'center' })
  cx(M + 220, y, 92, hTopo, '', null)
  doc.font('Helvetica-Bold').fontSize(12).text('DANFE', M + 220, y + 6, { width: 92, align: 'center' })
  doc.font('Helvetica').fontSize(6.5).text('DOCUMENTO AUXILIAR DA NOTA FISCAL ELETRÔNICA', M + 224, y + 22, { width: 84, align: 'center' })
  doc.fontSize(8).text('0 - ENTRADA\n1 - SAÍDA', M + 226, y + 44, { width: 60 })
  doc.lineWidth(0.6).rect(M + 286, y + 45, 16, 16).stroke().font('Helvetica-Bold').fontSize(10).text(String(nota.tipo_nf ?? 1), M + 286, y + 49, { width: 16, align: 'center' })
  doc.font('Helvetica-Bold').fontSize(9).text(`Nº ${String(nota.numero).padStart(9, '0').replace(/(\d{3})(\d{3})(\d{3})/, '$1.$2.$3')}`, M + 220, y + 70, { width: 92, align: 'center' })
  doc.text(`SÉRIE ${String(nota.serie).padStart(3, '0')}`, M + 220, y + 82, { width: 92, align: 'center' })
  doc.font('Helvetica').fontSize(8).text('FOLHA 1/1', M + 220, y + 96, { width: 92, align: 'center' })
  const xd = M + 312, wd = W - 312
  cx(xd, y, wd, 40, '', null)
  doc.image(barras, xd + 8, y + 5, { width: wd - 16, height: 30 })
  cx(xd, y + 40, wd, 22, 'Chave de acesso', chaveFmt(nota.chave), { negrito: true, tam: 8, alinha: 'center' })
  cx(xd, y + 62, wd, 56, '', null)
  doc.font('Helvetica-Bold').fontSize(8).text('Consulta de autenticidade no portal nacional da NF-e www.nfe.fazenda.gov.br/portal ou no site da Sefaz Autorizadora',
    xd + 6, y + 72, { width: wd - 12, align: 'center' })
  y += hTopo

  cx(M, y, 312, 20, 'Natureza da operação', cfg.padroes?.natureza || 'VENDA')
  const prot = nota.status === 'autorizada' || nota.status === 'cancelada'
    ? `${nota.protocolo || ''} ${nota.autorizada_em ? dataBR(nota.autorizada_em) + ' ' + horaBR(nota.autorizada_em) : ''}` : 'SEM PROTOCOLO DE AUTORIZAÇÃO'
  cx(M + 312, y, W - 312, 20, 'Protocolo de autorização de uso', prot, { negrito: true, alinha: 'center' })
  y += 20
  cx(M, y, 200, 20, 'Inscrição estadual', em.ie)
  cx(M + 200, y, 150, 20, 'Inscr. estadual do subst. trib.', '')
  cx(M + 350, y, W - 350, 20, 'CNPJ', cnpjFmt(em.cnpj))
  y += 24

  // ---- destinatário
  titulo('DESTINATÁRIO / REMETENTE', y); y += 8
  cx(M, y, 330, 20, 'Nome / razão social', de.nome)
  cx(M + 330, y, 125, 20, 'CNPJ / CPF', cnpjFmt(de.documento))
  cx(M + 455, y, W - 455, 20, 'Data da emissão', dataBR(nota.emitida_em))
  y += 20
  cx(M, y, 250, 20, 'Endereço', `${de.logradouro || ''}${de.numero ? ', ' + de.numero : ''}${de.complemento ? ' - ' + de.complemento : ''}`)
  cx(M + 250, y, 140, 20, 'Bairro / distrito', de.bairro)
  cx(M + 390, y, 65, 20, 'CEP', cepFmt(de.cep))
  cx(M + 455, y, W - 455, 20, 'Data da saída', dataBR(nota.emitida_em))
  y += 20
  cx(M, y, 200, 20, 'Município', de.municipio)
  cx(M + 200, y, 100, 20, 'Fone / fax', de.fone)
  cx(M + 300, y, 35, 20, 'UF', de.uf)
  cx(M + 335, y, 120, 20, 'Inscrição estadual', Number(de.ind_ie) === 1 ? de.ie : Number(de.ind_ie) === 2 ? 'ISENTO' : '')
  cx(M + 455, y, W - 455, 20, 'Hora da saída', horaBR(nota.emitida_em))
  y += 24

  // ---- fatura / duplicata (vencimento)
  // só quando a duplicata está no XML (forma "Sem pagamento" não leva cobrança)
  const venc = nota.xml ? (String(nota.xml).match(/<dVenc>([\d-]+)<\/dVenc>/) || [])[1] : nota.pagamento?.vencimento
  if (venc) {
    titulo('FATURA / DUPLICATA', y); y += 8
    cx(M, y, 110, 20, 'Número', '001')
    cx(M + 110, y, 110, 20, 'Vencimento', String(venc).split('-').reverse().join('/'))
    cx(M + 220, y, 120, 20, 'Valor', brl(nota.valor_total), { alinha: 'right' })
    cx(M + 340, y, W - 340, 20, 'Forma de pagamento', nota.pagamento?.forma_nome || '')
    y += 24
  }

  // ---- cálculo do imposto
  const vProd = itens.reduce((s, i) => s + Math.round(i.quantidade * i.valor_unit * 100) / 100, 0)
  titulo('CÁLCULO DO IMPOSTO', y); y += 8
  const lin1 = [['Base de cálculo do ICMS', brl(vProd)], ['Valor do ICMS', brl(nota.valor_icms)], ['Base de cálculo ICMS ST', '0,00'], ['Valor do ICMS ST', '0,00'],
    ['Valor aprox. dos tributos', '0,00'], ['Valor total dos produtos', brl(vProd)]]
  const lin2 = [['Valor do frete', '0,00'], ['Valor do seguro', '0,00'], ['Desconto', '0,00'], ['Outras despesas', '0,00'], ['Valor do IPI', '0,00'], ['Valor total da nota', brl(nota.valor_total)]]
  // reforma tributária (IBS/CBS): valores destacados no XML autorizado; em 2026 não somam no total da nota
  const xv = (t) => { const m = String(nota.xml || '').match(new RegExp(`<${t}>([\\d.]+)</${t}>`)); return m ? Number(m[1]) : null }
  const linhas = [lin1, lin2]
  if (xv('vBCIBSCBS') != null) {
    const pc = (t) => xv(t) != null ? ` (${brl(xv(t), 2).replace(/,00$/, '')}%)` : ''
    linhas.push([['Base de cálculo IBS/CBS', brl(xv('vBCIBSCBS'))], ['IBS estadual' + pc('pIBSUF'), brl(xv('vIBSUF') ?? 0)],
      ['IBS municipal' + pc('pIBSMun'), brl(xv('vIBSMun') ?? 0)], ['Valor total do IBS', brl(xv('vIBS') ?? 0)],
      ['CBS' + pc('pCBS'), brl(xv('vCBS') ?? 0)], ['Valor do PIS / COFINS', `${brl(xv('vPIS') ?? 0)} / ${brl(xv('vCOFINS') ?? 0)}`]])
  }
  for (const lin of linhas) {
    const w = W / lin.length
    lin.forEach(([r, v], i) => cx(M + i * w, y, w, 20, r, v, { alinha: 'right', negrito: i === lin.length - 1 }))
    y += 20
  }
  y += 4

  // ---- transportador
  titulo('TRANSPORTADOR / VOLUMES TRANSPORTADOS', y); y += 8
  cx(M, y, 230, 20, 'Nome / razão social', '')
  cx(M + 230, y, 110, 20, 'Frete por conta', FRETE[Number(tr.mod_frete ?? cfg.padroes?.mod_frete ?? 9)] || '')
  cx(M + 340, y, 60, 20, 'Código ANTT', '')
  cx(M + 400, y, 70, 20, 'Placa do veículo', '')
  cx(M + 470, y, 25, 20, 'UF', '')
  cx(M + 495, y, W - 495, 20, 'CNPJ / CPF', '')
  y += 20
  const vw = W / 6
  ;[['Quantidade', tr.volumes ? brl(tr.volumes, 0) : ''], ['Espécie', tr.volumes ? (tr.especie || 'VOLUMES') : ''], ['Marca', ''], ['Numeração', ''],
    ['Peso bruto', tr.peso_bruto ? brl(tr.peso_bruto, 3) : ''], ['Peso líquido', tr.peso_liquido ? brl(tr.peso_liquido, 3) : '']]
    .forEach(([r, v], i) => cx(M + i * vw, y, vw, 20, r, v, { alinha: i === 0 || i >= 4 ? 'right' : 'left' }))
  y += 24

  // ---- produtos
  titulo('DADOS DOS PRODUTOS / SERVIÇOS', y); y += 8
  const cols = [['Cód. prod.', 46, 'left'], ['Descrição do produto / serviço', 128, 'left'], ['NCM/SH', 42, 'center'], ['CST', 24, 'center'], ['CFOP', 28, 'center'],
    ['Unid.', 24, 'center'], ['Quant.', 46, 'right'], ['Valor unit.', 42, 'right'], ['Valor total', 50, 'right'], ['BC ICMS', 50, 'right'], ['Valor ICMS', 42, 'right']]
  const usado = cols.reduce((s, c) => s + c[1], 0)
  cols.push(['Alíq. ICMS', W - usado, 'right'])
  let x = M
  for (const [r, w] of cols) { doc.lineWidth(0.6).rect(x, y, w, 18).stroke(); doc.font('Helvetica-Bold').fontSize(5.5).text(r.toUpperCase(), x + 1, y + 2.5, { width: w - 2, align: 'center', height: 16 }); x += w }
  y += 18
  const yIni = y, hMax = 842 - M - 110 - yIni
  doc.lineWidth(0.6).rect(M, yIni, W, hMax).stroke()
  for (const it of itens) {
    const v = Math.round(it.quantidade * it.valor_unit * 100) / 100
    const vals = [it.codigo, it.descricao, it.ncm, `${it.orig ?? 0}${String(it.cst_icms || '00').padStart(2, '0')}`, it.cfop, it.unidade, brl(it.quantidade, 4),
      brl(it.valor_unit, 4), brl(v), brl(v), brl(Math.round(v * Number(it.aliq_icms || 0)) / 100), brl(it.aliq_icms)]
    x = M
    const hLin = Math.max(12, doc.font('Helvetica').fontSize(6.5).heightOfString(String(it.descricao), { width: cols[1][1] - 2 }) + 4)
    cols.forEach(([, w, al], i) => { doc.font('Helvetica').fontSize(6.5).text(String(vals[i] ?? ''), x + 1, y + 2, { width: w - 2, align: al }); x += w })
    y += hLin
  }
  x = M
  for (const [, w] of cols.slice(0, -1)) { x += w; doc.moveTo(x, yIni).lineTo(x, yIni + hMax).stroke() }
  y = yIni + hMax + 4

  // ---- dados adicionais
  titulo('DADOS ADICIONAIS', y); y += 8
  const infos = [nota.info_complementar, amb === 2 ? 'NF-e emitida em ambiente de homologação — sem valor fiscal.' : ''].filter(Boolean).join('\n')
  cx(M, y, W * 0.65, 842 - M - y, 'Informações complementares', infos, { quebra: true, tam: 7 })
  cx(M + W * 0.65, y, W * 0.35, 842 - M - y, 'Reservado ao fisco', '')

  // marcas d'água
  const marca = nota.status === 'cancelada' ? 'NF-e CANCELADA' : amb === 2 ? 'SEM VALOR FISCAL' : nota.status !== 'autorizada' ? 'SEM VALOR FISCAL' : ''
  if (marca) {
    doc.save().rotate(-35, { origin: [297, 470] }).font('Helvetica-Bold').fontSize(54).fillColor('#c0392b').opacity(0.18)
      .text(marca, 0, 440, { width: 595, align: 'center' }).restore()
  }
  doc.end()
  return fim
}

// Comprovante de evento: carta de correção (DACCe) ou cancelamento, para imprimir junto com o DANFE
export async function eventoPdf(evento, nota, cfg) {
  const em = cfg.emitente || {}
  const de = nota.destinatario || {}
  const xml = evento.xml || ''
  const pega = (t) => (xml.match(new RegExp(`<${t}>([^<]*)</${t}>`)) || [])[1] || ''
  const dhReg = pega('dhRegEvento') || evento.criado_em
  const cce = evento.tipo === 'cce'
  const doc = new PDFDocument({ size: 'A4', margin: 0, info: { Title: cce ? `Carta de correção ${evento.seq} - NF-e ${nota.numero}` : `Cancelamento NF-e ${nota.numero}` } })
  const partes = []
  doc.on('data', (c) => partes.push(c))
  const fim = new Promise((r) => doc.on('end', () => r(Buffer.concat(partes))))
  const M = 32, W = 595.28 - 2 * M
  const cx = (x, y, w, h, rot, val, o = {}) => {
    doc.lineWidth(0.6).rect(x, y, w, h).stroke()
    doc.font('Helvetica').fontSize(6).fillColor('#000').text(rot.toUpperCase(), x + 3, y + 2.5, { width: w - 6, lineBreak: false })
    doc.font(o.negrito ? 'Helvetica-Bold' : 'Helvetica').fontSize(o.tam || 9.5).text(String(val ?? ''), x + 3, y + 11, { width: w - 6, height: h - 12 })
  }
  let y = M
  doc.font('Helvetica-Bold').fontSize(14).text(cce ? 'CARTA DE CORREÇÃO ELETRÔNICA' : 'EVENTO DE CANCELAMENTO DE NF-e', M, y, { width: W, align: 'center' })
  y += 18
  doc.font('Helvetica').fontSize(8).text(cce ? 'Documento auxiliar da carta de correção eletrônica (CC-e) — não substitui a NF-e' : 'Comprovante do registro do cancelamento na SEFAZ', M, y, { width: W, align: 'center' })
  y += 18
  cx(M, y, W * 0.6, 34, 'Emitente', `${em.razao || ''} — CNPJ ${cnpjFmt(em.cnpj)} — IE ${em.ie || ''}`)
  cx(M + W * 0.6, y, W * 0.4, 34, 'Endereço', `${em.municipio || ''} - ${em.uf || ''}`)
  y += 34
  cx(M, y, W * 0.6, 34, 'Destinatário', `${de.nome || ''} — ${cnpjFmt(de.documento)}`)
  cx(M + W * 0.6, y, W * 0.4, 34, 'NF-e', `Nº ${nota.numero} · Série ${nota.serie} · emitida em ${dataBR(nota.emitida_em)}`)
  y += 34
  cx(M, y, W, 30, 'Chave de acesso da NF-e', chaveFmt(nota.chave), { negrito: true })
  y += 30
  const w4 = W / 4
  cx(M, y, w4, 34, 'Evento', cce ? `110110 — Carta de correção` : '110111 — Cancelamento', { tam: 8.5 })
  cx(M + w4, y, w4, 34, cce ? 'Sequência' : 'Protocolo da NF-e', cce ? String(evento.seq) : nota.protocolo)
  cx(M + 2 * w4, y, w4, 34, 'Protocolo do evento', evento.protocolo, { negrito: true })
  cx(M + 3 * w4, y, w4, 34, 'Registrado na SEFAZ em', `${dataBR(dhReg)} ${horaBR(dhReg)}`)
  y += 34
  cx(M, y, W, 30, 'Situação', `${evento.cstat || ''} — ${evento.motivo || ''}${Number(nota.ambiente) === 2 ? '  (ambiente de homologação — sem valor fiscal)' : ''}`)
  y += 38
  doc.font('Helvetica-Bold').fontSize(9).text(cce ? 'CORREÇÃO' : 'JUSTIFICATIVA DO CANCELAMENTO', M, y); y += 12
  const hTxt = Math.max(80, doc.font('Helvetica').fontSize(10.5).heightOfString(evento.texto || '', { width: W - 12 }) + 16)
  doc.lineWidth(0.6).rect(M, y, W, hTxt).stroke()
  doc.font('Helvetica').fontSize(10.5).text(evento.texto || '', M + 6, y + 8, { width: W - 12 })
  y += hTxt + 12
  if (cce) {
    doc.font('Helvetica-Bold').fontSize(9).text('CONDIÇÕES DE USO', M, y); y += 12
    doc.font('Helvetica').fontSize(8).text('A Carta de Correção é disciplinada pelo § 1º-A do art. 7º do Convênio S/N, de 15 de dezembro de 1970, e pode ser utilizada para regularização de erro ocorrido na emissão de documento fiscal, desde que o erro não esteja relacionado com: I - as variáveis que determinam o valor do imposto, tais como base de cálculo, alíquota, diferença de preço, quantidade, valor da operação ou da prestação; II - a correção de dados cadastrais que implique mudança do remetente ou do destinatário; III - a data de emissão ou de saída.', M, y, { width: W, align: 'justify' })
  }
  doc.font('Helvetica').fontSize(7).fillColor('#555').text(`Lançado por ${evento.lancado_por || ''} · ${dataBR(evento.criado_em)} ${horaBR(evento.criado_em)}`, M, 842 - M - 10, { width: W, align: 'right' })
  if (Number(nota.ambiente) === 2) {
    doc.save().rotate(-35, { origin: [297, 470] }).font('Helvetica-Bold').fontSize(54).fillColor('#c0392b').opacity(0.15).text('SEM VALOR FISCAL', 0, 440, { width: 595, align: 'center' }).restore()
  }
  doc.end()
  return fim
}
