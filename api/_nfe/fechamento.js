// Fechamento do ciclo em PDF (03/12/2026, pedido do Antônio): o "boletim" do lote — dados do ciclo, produção, despescas,
// curva de crescimento, ração, custos, venda e resultado. Ciclo em andamento sai como "parcial até hoje" (biomassa esperada).
import PDFDocument from 'pdfkit'

const num = (n, d = 0) => (n == null || Number.isNaN(Number(n)) ? '–' : (Math.abs(Number(n)) < 0.5 / 10 ** d ? 0 : Number(n)).toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d }))
const reais = (n, d = 2) => (n == null ? '–' : (Number(n) < -0.005 ? '-R$ ' : 'R$ ') + num(Math.abs(n), d))
const dataBR = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '–')
const MES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']

export async function fechamentoPdf(d) {
  const { cfg, ciclo: c, resumo: r, custo: k, povoamentos, despescas, biometrias, racaoProdutos, racaoMeses, impostoPct, imposto, avisos, usuario } = d
  const em = cfg?.emitente || {}
  const aberto = c.status !== 'encerrado'
  const doc = new PDFDocument({ size: 'A4', margin: 0, bufferPages: true, info: { Title: `Fechamento do ciclo ${c.codigo}`, Author: em.razao || '' } })
  const partes = []
  doc.on('data', (x) => partes.push(x))
  const fim = new Promise((ok) => doc.on('end', () => ok(Buffer.concat(partes))))
  const M = 36, W = 595.28 - 2 * M, H = 841.89, AZ = '#0f4c5c', CINZA = '#666'
  let y = M
  const quebra = (alt) => { if (y + alt > H - 46) { doc.addPage(); y = M } }
  const titulo = (t) => { quebra(40); doc.font('Helvetica-Bold').fontSize(9.5).fillColor(AZ).text(t.toUpperCase(), M, y, { lineBreak: false }); y += 13; doc.moveTo(M, y).lineTo(M + W, y).lineWidth(0.8).strokeColor(AZ).stroke(); y += 6; doc.fillColor('#000') }
  // grade de caixinhas (rótulo pequeno + valor)
  const grade = (itens, cols = 4, h = 30) => {
    const w = W / cols
    for (let i = 0; i < itens.length; i += cols) {
      quebra(h)
      itens.slice(i, i + cols).forEach(([rot, val, o = {}], j) => {
        const x = M + j * w
        doc.lineWidth(0.5).strokeColor('#bbb').rect(x, y, w, h).stroke()
        doc.font('Helvetica').fontSize(6.5).fillColor(CINZA).text(rot.toUpperCase(), x + 4, y + 3, { width: w - 8, height: 8, ellipsis: true })
        doc.font(o.b ? 'Helvetica-Bold' : 'Helvetica').fontSize(o.t || 10).fillColor(o.cor || '#000').text(String(val ?? '–'), x + 4, y + 13, { width: w - 8, height: (o.t || 10) + 2, ellipsis: true })
      })
      y += h
    }
    y += 8
  }
  // tabela simples: cols = [{t, w (fração), a}]
  const tabela = (cols, linhas, o = {}) => {
    const ws = cols.map((cl) => cl.w * W)
    const cab = () => {
      quebra(18)
      doc.rect(M, y, W, 15).fill('#e8eef0'); let x = M
      cols.forEach((cl, i) => { doc.font('Helvetica-Bold').fontSize(7).fillColor('#333').text(cl.t, x + 3, y + 4, { width: ws[i] - 6, height: 9, align: cl.a || 'left', ellipsis: true }); x += ws[i] })
      y += 15
    }
    if (linhas.length <= 14) quebra(15 + 14 * linhas.length + 4)
    cab()
    linhas.forEach((ln, li) => {
      if (y + 14 > H - 46) { doc.addPage(); y = M; cab() }
      const tot = o.total && li === linhas.length - 1
      if (tot) doc.rect(M, y, W, 14).fill('#f3f3f3')
      let x = M
      ln.forEach((v, i) => { doc.font(tot ? 'Helvetica-Bold' : 'Helvetica').fontSize(8).fillColor('#000').text(String(v ?? '–'), x + 3, y + 3.5, { width: ws[i] - 6, height: 10, align: cols[i].a || 'left', ellipsis: true }); x += ws[i] })
      doc.moveTo(M, y + 14).lineTo(M + W, y + 14).lineWidth(0.3).strokeColor('#ddd').stroke()
      y += 14
    })
    y += 10
  }

  // ---------- cabeçalho ----------
  doc.rect(M, y, W, 58).fill(AZ)
  doc.fillColor('#fff').font('Helvetica-Bold').fontSize(13).text(em.razao || 'Barra Maricultura', M + 12, y + 10, { width: W * 0.55 })
  doc.font('Helvetica').fontSize(8).text(`${em.municipio || ''}${em.uf ? '/' + em.uf : ''}`, M + 12, y + 28, { width: W * 0.55 })
  doc.font('Helvetica-Bold').fontSize(14).text('FECHAMENTO DO CICLO', M + W * 0.45, y + 9, { width: W * 0.55 - 12, align: 'right' })
  doc.fontSize(17).text(`${r.viveiro} · ${c.codigo}`, M + W * 0.45, y + 27, { width: W * 0.55 - 12, align: 'right' })
  y += 64
  doc.rect(M, y, W, 18).fill(aberto ? '#fff6dc' : '#e6f4ea')
  doc.fillColor(aberto ? '#7a5a00' : '#1e6b34').font('Helvetica-Bold').fontSize(9)
    .text(aberto ? `CICLO EM ANDAMENTO — PARCIAL ATÉ ${dataBR(d.hoje)} (biomassa esperada, sem venda realizada)` : `CICLO ENCERRADO EM ${dataBR(c.data_fim)}`, M, y + 5, { width: W, align: 'center' })
  y += 26; doc.fillColor('#000')

  // ---------- ciclo ----------
  const pl = Number(r.pl_quantidade || 0)
  const labs = [...new Set(povoamentos.map((p) => p.fornecedor).filter(Boolean))].join(', ')
  const estagio = [...new Set(povoamentos.map((p) => p.estagio).filter(Boolean))].join(', ')
  const pm = povoamentos.filter((p) => p.preco_milheiro != null)
  titulo('Ciclo')
  grade([
    ['Viveiro / área', `${r.viveiro} · ${num(r.area_ha, 2)} ha`, { b: true }],
    ['Início (preparação)', dataBR(c.data_inicio)],
    ['Povoamento', dataBR(c.data_povoamento) + (povoamentos.length > 1 ? ` (+${povoamentos.length - 1})` : '')],
    [aberto ? 'Hoje' : 'Despesca final', dataBR(aberto ? d.hoje : c.data_fim)],
    ['Dias de preparação', num(r.dias_preparacao)],
    ['Dias de cultivo', num(r.dias_cultivo), { b: true }],
    ['Dias do ciclo', num(r.dias_ciclo)],
    ['PL povoadas', num(pl)],
    ['Densidade', r.densidade_m2 != null ? `${num(r.densidade_m2, 1)} PL/m²` : '–'],
    ['Laboratório', labs || '–'],
    ['Estágio', estagio || '–'],
    ['Preço da PL', pm.length ? `${reais(pm[0].preco_milheiro)}/milheiro` : (pl && Number(k.pos_larva) ? `${reais(Number(k.pos_larva) / pl * 1000)}/milheiro` : '–')],
  ])

  // ---------- produção ----------
  const kgDesp = Number(r.biomassa_despescada_kg || 0)
  const kgProd = aberto ? Number(r.biomassa_prevista_kg || 0) + kgDesp : kgDesp
  const ultDesp = despescas.filter((x) => x.tipo !== 'perda_total').slice(-1)[0]
  const pesoFinal = aberto ? r.ultimo_peso_g : ultDesp?.peso_medio_g
  const consumida = Number(r.racao_consumida_kg || 0)
  const fca = aberto ? (kgProd ? consumida / kgProd : null) : r.fca
  const area = Number(r.area_ha || 0)
  titulo('Produção')
  grade([
    [aberto ? (kgDesp ? 'Biomassa esperada + despescada' : 'Biomassa esperada') : 'Biomassa despescada', `${num(kgProd)} kg`, { b: true }],
    [aberto ? 'Último peso' : 'Peso médio final', pesoFinal != null ? `${num(pesoFinal, 2)} g` : '–'],
    ['Camarões despescados', num(r.populacao_despescada)],
    [aberto ? 'Sobrevivência estimada' : 'Sobrevivência real', aberto ? (r.sobrevivencia_est_pct != null ? `${num(r.sobrevivencia_est_pct, 1)}%` : '–') : (r.sobrevivencia_real_pct != null ? `${num(r.sobrevivencia_real_pct, 1)}%` : '–'), { b: true }],
    [aberto ? 'FCA parcial' : 'FCA', fca != null ? num(fca, 2) : '–', { b: true }],
    ['Ração consumida', `${num(consumida)} kg`],
    ['Produtividade', area ? `${num(kgProd / area)} kg/ha` : '–'],
    ['Crescimento médio', pesoFinal && r.dias_cultivo ? `${num(Number(pesoFinal) / Number(r.dias_cultivo) * 7, 2)} g/sem` : '–'],
  ])

  // ---------- despescas ----------
  if (despescas.length) {
    titulo('Despescas')
    const tipo = { parcial: 'Parcial', total: 'Total', perda_total: 'Perda total' }
    const linhas = despescas.map((x) => [dataBR(x.data), tipo[x.tipo] || x.tipo, `${num(x.biomassa_kg)} kg`, `${num(x.peso_medio_g, 2)} g`, num(x.populacao),
      x.cliente || '–', x.nf || '–', x.valor != null ? reais(x.valor) + (x.estimado ? '*' : '') : '–', x.valor != null && Number(x.biomassa_kg) ? num(x.valor / x.biomassa_kg, 2) : '–'])
    if (despescas.length > 1) {
      const tv = despescas.reduce((s, x) => s + (x.valor || 0), 0)
      linhas.push(['Total', '', `${num(kgDesp)} kg`, '', num(r.populacao_despescada), '', '', reais(tv), kgDesp ? num(tv / kgDesp, 2) : '–'])
    }
    tabela([{ t: 'Data', w: 0.09 }, { t: 'Tipo', w: 0.08 }, { t: 'Biomassa', w: 0.1, a: 'right' }, { t: 'Peso', w: 0.08, a: 'right' }, { t: 'Camarões', w: 0.1, a: 'right' },
      { t: 'Cliente', w: 0.25 }, { t: 'NF', w: 0.08 }, { t: 'Valor', w: 0.13, a: 'right' }, { t: 'R$/kg', w: 0.09, a: 'right' }], linhas, { total: despescas.length > 1 })
    if (despescas.some((x) => x.estimado)) { doc.font('Helvetica').fontSize(7).fillColor(CINZA).text('* sem nota fiscal: preço da previsão × kg despescado.', M, y - 6); y += 6; doc.fillColor('#000') }
  }

  // ---------- curva de crescimento ----------
  const pts = biometrias.filter((b) => c.data_povoamento && Number(b.peso_medio_g) > 0)
    .map((b) => ({ x: Math.round((new Date(b.data) - new Date(c.data_povoamento)) / 864e5), y: Number(b.peso_medio_g) })).filter((p) => p.x >= 0)
  if (pts.length >= 2) {
    titulo('Curva de crescimento (peso médio × dias de cultivo)')
    quebra(170)
    const gx = M + 30, gw = W - 40, gh = 140, gy = y
    const xMax = Math.max(Number(r.dias_cultivo || 0), ...pts.map((p) => p.x), 30)
    const yMax = Math.ceil(Math.max(...pts.map((p) => p.y)) * 1.08 / 2) * 2 || 2
    const X = (v) => gx + (v / xMax) * gw, Y = (v) => gy + gh - (v / yMax) * gh
    doc.lineWidth(0.3).strokeColor('#ddd')
    for (let v = 0; v <= yMax; v += yMax > 12 ? 4 : 2) {
      doc.moveTo(gx, Y(v)).lineTo(gx + gw, Y(v)).stroke()
      doc.font('Helvetica').fontSize(6.5).fillColor(CINZA).text(`${num(v)} g`, M, Y(v) - 3, { width: 26, align: 'right' })
    }
    for (let v = 0; v <= xMax; v += 15) doc.font('Helvetica').fontSize(6.5).fillColor(CINZA).text(`${v} d`, X(v) - 12, gy + gh + 3, { width: 24, align: 'center' })
    if (xMax >= 90) { doc.lineWidth(0.6).strokeColor('#c77700').dash(3, { space: 3 }).moveTo(X(90), gy).lineTo(X(90), gy + gh).stroke().undash(); doc.fontSize(6.5).fillColor('#c77700').text('90 d', X(90) - 22, gy + 2, { width: 20, align: 'right' }) }
    doc.lineWidth(0.6).strokeColor('#999').moveTo(gx, gy).lineTo(gx, gy + gh).lineTo(gx + gw, gy + gh).stroke()
    doc.lineWidth(1.6).strokeColor(AZ)
    pts.forEach((p, i) => (i ? doc.lineTo(X(p.x), Y(p.y)) : doc.moveTo(X(p.x), Y(p.y))))
    doc.stroke()
    pts.forEach((p) => doc.circle(X(p.x), Y(p.y), 1.8).fill(AZ))
    const u = pts[pts.length - 1]
    doc.font('Helvetica-Bold').fontSize(7.5).fillColor(AZ).text(`${num(u.y, 2)} g`, X(u.x) - 46, Y(u.y) + 4, { width: 40, align: 'right' })
    y = gy + gh + 18; doc.fillColor('#000')
    doc.font('Helvetica').fontSize(7).fillColor(CINZA).text(`${pts.length} biometrias por peso total.`, M, y); y += 14; doc.fillColor('#000')
  }

  // ---------- ração ----------
  if (racaoProdutos.length || racaoMeses.length) {
    titulo('Ração e insumos')
    if (racaoProdutos.length) {
      const tq = racaoProdutos.filter((p) => p.categoria === 'racao').reduce((s, p) => s + p.kg, 0)
      const linhas = racaoProdutos.map((p) => [p.nome, p.categoria === 'racao' ? 'Ração' : p.categoria === 'pos_larva' ? 'Pós-larva' : 'Insumo',
        `${num(p.kg, p.kg < 100 ? 1 : 0)} ${p.unidade || ''}`, p.valor != null ? reais(p.valor) : 'sem preço', p.valor != null && p.kg ? num(p.valor / p.kg, 2) : '–',
        p.categoria === 'racao' && tq ? `${num(p.kg / tq * 100, 0)}%` : ''])
      const tv = racaoProdutos.reduce((s, p) => s + (p.valor || 0), 0)
      linhas.push(['Total', '', '', reais(tv), '', ''])
      tabela([{ t: 'Produto', w: 0.42 }, { t: 'Tipo', w: 0.1 }, { t: 'Quantidade', w: 0.15, a: 'right' }, { t: 'Custo', w: 0.15, a: 'right' }, { t: 'R$/un.', w: 0.1, a: 'right' }, { t: '% ração', w: 0.08, a: 'right' }], linhas, { total: true })
    }
    if (racaoMeses.length) {
      const linhas = racaoMeses.map((m) => [`${MES[Number(m.mes.slice(5, 7)) - 1]}/${m.mes.slice(0, 4)}`, `${num(m.colocado)} kg`, `${num(m.sobra)} kg`, `${num(m.consumido)} kg`, num(m.dias), num(m.consumido / (m.dias || 1), 1)])
      tabela([{ t: 'Mês', w: 0.2 }, { t: 'Colocada', w: 0.16, a: 'right' }, { t: 'Sobra (bandejas)', w: 0.16, a: 'right' }, { t: 'Consumida', w: 0.16, a: 'right' }, { t: 'Dias com trato', w: 0.16, a: 'right' }, { t: 'kg/dia', w: 0.16, a: 'right' }], linhas)
    }
  }

  // ---------- resultado ----------
  const custos = [['Ração', k.racao], ['Insumos', k.insumos], ['Pós-larva', k.pos_larva], ['Despesas comuns (rateio por ha × dia)', k.comum], ['Custos diretos do ciclo', k.direto]].map(([a, b]) => [a, Number(b || 0)])
  const custo = custos.reduce((s, x) => s + x[1], 0)
  const venda = aberto ? Number(d.vendaEstimada || 0) : despescas.reduce((s, x) => s + (x.valor || 0), 0)
  const imp = imposto ? imposto.valor : venda * impostoPct / 100
  const res = venda - imp - custo
  const kgBase = kgProd || null
  titulo(aberto ? 'Custos até hoje e resultado estimado' : 'Custos e resultado')
  const pct = (v) => (venda ? `${num(v / venda * 100, 1)}%` : '')
  const porKg = (v) => (kgBase ? num(v / kgBase, 2) : '–')
  const linhas = [
    [aberto ? 'Venda estimada (biomassa × preço)' : 'Venda (notas fiscais)', reais(venda), porKg(venda), venda ? '100%' : ''],
    [imposto ? `(-) Impostos (${imposto.real ? (imposto.real < imp - 0.5 ? 'reais + estimados' : 'reais') : 'estimados'})` : `(-) Impostos estimados (${num(impostoPct, 1)}%)`, reais(imp), porKg(imp), pct(imp)],
    ...custos.map(([a, v]) => [`(-) ${a}`, reais(v), porKg(v), pct(v)]),
    ['Custo total', reais(custo), porKg(custo), pct(custo)],
    [aberto ? 'Resultado estimado' : 'Resultado', reais(res), porKg(res), pct(res)],
  ]
  tabela([{ t: '', w: 0.52 }, { t: 'R$', w: 0.2, a: 'right' }, { t: 'R$/kg', w: 0.14, a: 'right' }, { t: '% da venda', w: 0.14, a: 'right' }], linhas, { total: true })
  grade([
    ['Custo por kg', kgBase ? reais(custo / kgBase) : '–', { b: true }],
    ['Resultado por kg', kgBase ? reais(res / kgBase) : '–', { b: true, cor: res >= 0 ? '#1e6b34' : '#b3261e' }],
    ['Resultado por hectare', area ? reais(res / area, 0) : '–'],
    ['Resultado por dia do ciclo', r.dias_ciclo ? reais(res / Number(r.dias_ciclo), 0) : '–'],
  ])
  if (d.icms) { doc.font('Helvetica').fontSize(7.5).fillColor(CINZA).text(`ICMS destacado nas notas: ${reais(d.icms)} (${venda ? num(d.icms / venda * 100, 1) : '–'}% da venda) — compare com o percentual de impostos configurado.`, M, y - 4, { width: W }); y += 10 }

  // ---------- observações ----------
  if (avisos.length) {
    titulo('Observações')
    avisos.forEach((a) => { quebra(14); doc.font('Helvetica').fontSize(8).fillColor('#333').text(`• ${a}`, M, y, { width: W }); y = doc.y + 3 })
  }

  // rodapé em todas as páginas
  const pags = doc.bufferedPageRange()
  for (let i = 0; i < pags.count; i++) {
    doc.switchToPage(i)
    doc.font('Helvetica').fontSize(7).fillColor(CINZA)
      .text(`Gerado em ${d.geradoEm} por ${usuario || ''} · Sistema de produção — Barra Maricultura`, M, H - 30, { width: W * 0.8, lineBreak: false })
      .text(`Página ${i + 1} de ${pags.count}`, M + W * 0.8, H - 30, { width: W * 0.2, align: 'right', lineBreak: false })
  }
  doc.end()
  return fim
}
