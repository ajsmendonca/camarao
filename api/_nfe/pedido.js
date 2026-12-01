// Pedido de venda em PDF, a partir de uma previsão de despesca (quantidade estimada; o faturamento é pelo peso real da despesca).
import PDFDocument from 'pdfkit'

const brl = (n, d = 2) => Number(n || 0).toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d })
const reais = (n) => 'R$ ' + brl(n)
const so = (s) => String(s ?? '').replace(/\D/g, '')
const doc14 = (s) => { const d = so(s); return d.length === 14 ? d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5') : d.length === 11 ? d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4') : (s || '') }
const cep = (s) => { const d = so(s); return d.length === 8 ? `${d.slice(0, 5)}-${d.slice(5)}` : d }
const dataBR = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '')
const fone = (s) => { const d = so(s); return d.length === 11 ? d.replace(/(\d{2})(\d{5})(\d{4})/, '($1) $2-$3') : d.length === 10 ? d.replace(/(\d{2})(\d{4})(\d{4})/, '($1) $2-$3') : (s || '') }

export async function pedidoPdf({ previsao: p, cliente: c, viveiro, produto, cfg }) {
  const em = cfg.emitente || {}
  const doc = new PDFDocument({ size: 'A4', margin: 0, info: { Title: `Pedido de venda ${p.numero}`, Author: em.razao || '' } })
  const partes = []
  doc.on('data', (x) => partes.push(x))
  const fim = new Promise((r) => doc.on('end', () => r(Buffer.concat(partes))))
  const M = 36, W = 595.28 - 2 * M
  const AZ = '#0f4c5c'
  const cx = (x, y, w, h, rot, val, o = {}) => {
    doc.lineWidth(0.6).strokeColor('#999').rect(x, y, w, h).stroke()
    doc.font('Helvetica').fontSize(6.5).fillColor('#555').text(rot.toUpperCase(), x + 4, y + 3, { width: w - 8, lineBreak: false })
    doc.font(o.negrito ? 'Helvetica-Bold' : 'Helvetica').fontSize(o.tam || 10).fillColor('#000').text(String(val ?? ''), x + 4, y + 12, { width: w - 8, align: o.alinha || 'left', height: h - 13 })
  }

  // cabeçalho
  let y = M
  doc.rect(M, y, W, 64).fill(AZ)
  doc.fillColor('#fff').font('Helvetica-Bold').fontSize(15).text(em.razao || '', M + 14, y + 12, { width: W * 0.6 })
  doc.font('Helvetica').fontSize(8).text(`CNPJ ${doc14(em.cnpj)} · IE ${em.ie || ''}\n${em.logradouro || ''}, ${em.numero || 'S/N'}${em.complemento ? ' - ' + em.complemento : ''} · ${em.municipio || ''}/${em.uf || ''} · CEP ${cep(em.cep)}${em.fone ? ' · ' + fone(em.fone) : ''}`,
    M + 14, y + 32, { width: W * 0.62 })
  doc.font('Helvetica-Bold').fontSize(16).text('PEDIDO DE VENDA', M + W * 0.62, y + 12, { width: W * 0.38 - 14, align: 'right' })
  doc.font('Helvetica-Bold').fontSize(20).text(`Nº ${String(p.numero ?? '').padStart(4, '0')}`, M + W * 0.62, y + 32, { width: W * 0.38 - 14, align: 'right' })
  y += 74
  doc.fillColor('#000')
  if (p.status === 'cancelada') {
    doc.rect(M, y, W, 20).fill('#fbe0dd'); doc.fillColor('#b3261e').font('Helvetica-Bold').fontSize(10).text('PEDIDO CANCELADO', M, y + 5, { width: W, align: 'center' }); doc.fillColor('#000'); y += 26
  }
  const w3 = W / 3
  cx(M, y, w3, 32, 'Data do pedido', dataBR(p.criado_em))
  cx(M + w3, y, w3, 32, 'Previsão de despesca / entrega', dataBR(p.data_prevista), { negrito: true })
  cx(M + 2 * w3, y, w3, 32, 'Origem', viveiro ? `Viveiro ${viveiro}` : '')
  y += 42

  // cliente
  doc.font('Helvetica-Bold').fontSize(9).fillColor(AZ).text('CLIENTE', M, y); y += 12; doc.fillColor('#000')
  if (!c) { cx(M, y, W, 32, 'Cliente', 'Não definido'); y += 42 }
  else {
    cx(M, y, W * 0.65, 32, 'Nome / razão social', c.nome, { negrito: true })
    cx(M + W * 0.65, y, W * 0.35, 32, 'CNPJ / CPF', doc14(c.documento))
    y += 32
    const end = [c.logradouro, c.numero, c.complemento].filter(Boolean).join(', ')
    cx(M, y, W * 0.65, 32, 'Endereço', [end, c.bairro].filter(Boolean).join(' - '))
    cx(M + W * 0.65, y, W * 0.35, 32, 'Município / UF', [c.cidade, c.uf].filter(Boolean).join(' / ') + (c.cep ? ` · ${cep(c.cep)}` : ''))
    y += 32
    cx(M, y, w3, 32, 'Inscrição estadual', Number(c.ind_ie) === 1 ? c.ie : Number(c.ind_ie) === 2 ? 'Isento' : '')
    cx(M + w3, y, w3, 32, 'Telefone', fone(c.telefone))
    cx(M + 2 * w3, y, w3, 32, 'E-mail', c.email || '')
    y += 42
  }

  // item
  doc.font('Helvetica-Bold').fontSize(9).fillColor(AZ).text('PRODUTO', M, y); y += 12; doc.fillColor('#000')
  const cols = [['Produto', 0.34], ['Quantidade estimada', 0.15], ['Peso médio', 0.11], ['Camarões/kg', 0.11], ['Preço por kg', 0.13], ['Valor estimado', 0.16]]
  const kg = Number(p.biomassa_prev_kg), g = Number(p.peso_medio_prev_g), pr = p.preco_kg_prev == null ? null : Number(p.preco_kg_prev)
  const vals = [produto?.descricao || 'Camarão in natura', `${brl(kg, 0)} kg`, `${brl(g, 1)} g`, g > 0 ? brl(1000 / g, 0) : '', pr != null ? reais(pr) : 'a combinar', pr != null ? reais(kg * pr) : '—']
  let x = M
  doc.rect(M, y, W, 26).fill('#e8eef0'); doc.fillColor('#000')
  cols.forEach(([r, f], i) => { doc.font('Helvetica-Bold').fontSize(7.5).text(r.toUpperCase(), x + 4, y + 5, { width: W * f - 8, align: i ? 'right' : 'left' }); x += W * f })
  y += 26; x = M
  doc.lineWidth(0.6).strokeColor('#999').rect(M, y, W, 36).stroke()
  cols.forEach(([, f], i) => { doc.font(i === 5 ? 'Helvetica-Bold' : 'Helvetica').fontSize(10).text(vals[i], x + 4, y + 8, { width: W * f - 8, align: i ? 'right' : 'left' }); x += W * f })
  y += 36
  doc.rect(M + W * 0.6, y, W * 0.4, 26).fill('#e8eef0'); doc.fillColor('#000')
  doc.font('Helvetica-Bold').fontSize(9).text('TOTAL ESTIMADO', M + W * 0.6 + 6, y + 9)
  doc.fontSize(13).text(pr != null ? reais(kg * pr) : '—', M + W * 0.6, y + 7, { width: W * 0.4 - 8, align: 'right' })
  y += 38

  // observações e condições
  doc.font('Helvetica-Bold').fontSize(9).fillColor(AZ).text('OBSERVAÇÕES', M, y); y += 12; doc.fillColor('#000')
  const obs = p.observacao || ''
  const hObs = Math.max(44, doc.font('Helvetica').fontSize(9.5).heightOfString(obs, { width: W - 12 }) + 14)
  doc.lineWidth(0.6).strokeColor('#999').rect(M, y, W, hObs).stroke()
  doc.font('Helvetica').fontSize(9.5).text(obs, M + 6, y + 7, { width: W - 12 })
  y += hObs + 10
  doc.font('Helvetica').fontSize(8.5).fillColor('#333').text(
    'Quantidade e peso médio são estimativas da despesca. O faturamento (nota fiscal) será feito pela quantidade efetivamente ' +
    'despescada e pesada na entrega, ao preço por kg acima. Camarão in natura, com cabeça.', M, y, { width: W, align: 'justify' })
  y += 30
  doc.font('Helvetica').fontSize(9).fillColor('#000').text('Condições de pagamento: ______________________________________________   Frete: ________________________', M, y)

  // assinaturas
  const ya = 842 - M - 70
  doc.lineWidth(0.6).strokeColor('#000').moveTo(M, ya).lineTo(M + W * 0.42, ya).stroke().moveTo(M + W * 0.58, ya).lineTo(M + W, ya).stroke()
  doc.font('Helvetica').fontSize(8.5).text(em.razao || 'Vendedor', M, ya + 4, { width: W * 0.42, align: 'center' })
  doc.text(c?.nome || 'Comprador', M + W * 0.58, ya + 4, { width: W * 0.42, align: 'center' })
  doc.fontSize(7).fillColor('#777').text(`Pedido gerado pelo sistema de produção · lançado por ${p.lancado_por || ''}`, M, 842 - M - 12, { width: W, align: 'center' })
  doc.end()
  return fim
}
