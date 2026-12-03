// Resumo do Painel em PDF (03/12/2026): A4 deitado com indicadores, tabela dos viveiros, alertas, crescimento e ração
// por viveiro, previsões de despesca e estoque. Os números vêm prontos do app (os mesmos da tela do Painel); aqui só se monta o documento.
import { criarPdf, num, reais, dataBR, AZ, CINZA, VERMELHO, LARANJA } from './pdfbase.js'

const n = (v) => (v == null || v === '' || Number.isNaN(Number(v)) ? null : Number(v))

export async function painelPdf({ cfg, d, usuario, geradoEm }) {
  const P = criarPdf({ titulo: 'Resumo da produção', subtitulo: `Painel de ${dataBR(d.data)}`, emitente: cfg?.emitente, paisagem: true })
  const { doc, M, W } = P
  const viv = Array.isArray(d.viveiros) ? d.viveiros : []

  // ---------- indicadores ----------
  const kpis = (d.kpis || []).slice(0, 8).map(([t, v, nota]) => [t, v, { b: true, t: 12, nota }])
  if (kpis.length) P.grade(kpis, kpis.length, 40)

  // ---------- viveiros ----------
  P.titulo('Viveiros')
  const cols = [
    { t: 'Viveiro', w: 0.05 }, { t: 'Situação', w: 0.06 }, { t: 'Dias', w: 0.04, a: 'right' }, { t: 'PL/m²', w: 0.045, a: 'right' },
    { t: 'Peso (g)', w: 0.05, a: 'right' }, { t: 'g/semana', w: 0.055, a: 'right' }, { t: 'Sobrev.', w: 0.05, a: 'right' },
    { t: 'Biomassa', w: 0.065, a: 'right' }, { t: 'R$/kg', w: 0.055, a: 'right' }, { t: 'Venda est.', w: 0.075, a: 'right' },
    { t: 'Custo', w: 0.07, a: 'right' }, { t: 'Resultado', w: 0.075, a: 'right' }, { t: 'Consumida', w: 0.065, a: 'right' },
    { t: 'FCA', w: 0.04, a: 'right' }, { t: 'Ração 7 d', w: 0.055, a: 'right' }, { t: 'Hoje/plano', w: 0.06, a: 'right' },
    { t: 'Bandejas', w: 0.055 }, { t: 'OD', w: 0.035, a: 'right' },
  ]
  const neg = (v) => (n(v) != null && n(v) < 0 ? { cor: VERMELHO } : {})
  const linhas = viv.map((v) => {
    if (v.situacao !== 'Em cultivo') {
      const c = [{ v: v.codigo, b: true }, v.situacao + (v.diasCiclo ? ` (${v.diasCiclo} d)` : ''), '', '', '', '', '', '', '', '', n(v.custo) != null ? reais(v.custo, 0) : '', '', '', '', '', '', '', '']
      return { cels: c, fundo: v.situacao === 'Vazio' ? '#fafafa' : null }
    }
    const fundo = v.nivel === 'critico' ? '#fdecea' : v.nivel === 'atencao' ? '#fff6dc' : null
    return {
      fundo,
      cels: [{ v: v.codigo, b: true }, 'Em cultivo', num(v.dias), num(v.plm2, 1), num(v.peso, 2), num(v.ganho, 2),
        n(v.sobrev) != null ? `${num(v.sobrev, 0)}%` : '–', n(v.biomassa) != null ? `${num(v.biomassa, 0)} kg` : '–',
        n(v.preco) != null ? `${num(v.preco, 2)}${v.fontePreco === 'previsão' ? ' prev.' : ' tab.'}` : '–',
        { v: n(v.venda) != null ? reais(v.venda, 0) : '–', b: true }, n(v.custo) != null ? reais(v.custo, 0) : '–',
        { v: n(v.resultado) != null ? reais(v.resultado, 0) : '–', b: true, ...neg(v.resultado) },
        `${num(v.consumida, 0)} kg`, num(v.fca, 2), n(v.racao7) != null ? `${num(v.racao7, 0)} kg` : '–',
        `${num(v.racaoHoje, 0)}${n(v.plano) != null ? ' / ' + num(v.plano, 0) : ''}`, v.bandejas || '–',
        { v: num(v.od, 1), ...(n(v.od) != null && n(v.od) < 3 ? { cor: VERMELHO, b: true } : {}) }],
    }
  })
  const t = d.total || {}
  linhas.push(['Total', '', '', '', '', '', '', `${num(t.biomassa, 0)} kg`, '', reais(t.venda, 0), reais(t.custo, 0), { v: reais(t.resultado, 0), ...neg(t.resultado) },
    `${num(t.consumida, 0)} kg`, '', `${num(t.racao7, 0)} kg`, `${num(t.racaoHoje, 0)} / ${num(t.plano, 0)}`, '', ''])
  P.tabela(cols, linhas, { total: true, fs: 7.5 })
  if (d.nota) P.nota(d.nota, { fs: 6.5 })
  P.y += 4

  // ---------- alertas (duas colunas) ----------
  const alertas = Array.isArray(d.alertas) ? d.alertas : []
  P.titulo(`Alertas (${alertas.length})`)
  if (!alertas.length) P.nota('Nenhum alerta.', { fs: 8 })
  else {
    const cw = (W - 16) / 2, rot = { critico: ['CRÍTICO', VERMELHO], atencao: ['ATENÇÃO', LARANJA], info: ['INFO', AZ] }
    const meio = Math.ceil(alertas.length / 2)
    let y0 = P.y, yMax = P.y
    alertas.forEach((a, i) => {
      const col = i < meio ? 0 : 1
      if (i === meio) { yMax = Math.max(yMax, P.y); P.y = y0 }
      const x = M + col * (cw + 16)
      const alt = doc.font('Helvetica').fontSize(7.5).heightOfString(String(a.texto || ''), { width: cw - 46 }) + 3
      if (P.quebra(alt)) { y0 = P.y; yMax = P.y }
      const [r, cor] = rot[a.nivel] || rot.info
      doc.font('Helvetica-Bold').fontSize(6.5).fillColor(cor).text(r, x, P.y + 0.5, { width: 42, lineBreak: false })
      doc.font('Helvetica').fontSize(7.5).fillColor('#222').text(String(a.texto || '').replace(/−/g, '-'), x + 44, P.y, { width: cw - 46 })
      P.y += alt
    })
    P.y = Math.max(yMax, P.y) + 8
    doc.fillColor('#000')
  }

  // ---------- crescimento e ração por viveiro ----------
  const cult = viv.filter((v) => v.situacao === 'Em cultivo')
  if (cult.length) {
    doc.addPage(); P.y = M
    P.titulo('Crescimento e ração por viveiro')
    const ncol = 4, gap = 10, cw = (W - gap * (ncol - 1)) / ncol, ch = 228
    cult.forEach((v, i) => {
      const col = i % ncol
      if (col === 0 && i) P.y += ch + gap
      if (col === 0) P.quebra(ch)
      const x = M + col * (cw + gap), y = P.y
      doc.lineWidth(0.5).strokeColor('#ccc').rect(x, y, cw, ch).stroke()
      doc.font('Helvetica-Bold').fontSize(10).fillColor(AZ).text(v.codigo, x + 6, y + 6, { lineBreak: false })
      doc.font('Helvetica').fontSize(7.5).fillColor('#333').text(`${num(v.dias)} dias · ${n(v.peso) != null ? num(v.peso, 2) + ' g' : 'sem biometria'}${n(v.ganho) != null ? ' · +' + num(v.ganho, 2) + ' g/sem' : ''}`, x + 34, y + 8, { width: cw - 40, align: 'right', lineBreak: false })
      doc.font('Helvetica').fontSize(6.5).fillColor(CINZA).text('Peso médio (g) × dias de cultivo', x + 6, y + 22, { lineBreak: false })
      P.curva(x + 4, y + 31, cw - 8, 92, (v.curva || []).filter((p) => n(p.x) != null && n(p.y) != null), { xMax: Math.max(100, n(v.dias) || 0), yMin: 10 })
      doc.font('Helvetica').fontSize(6.5).fillColor(CINZA).text(`Ração colocada por dia, 30 dias (kg)${n(v.plano) != null ? ' · - - previsto ' + num(v.plano, 0) + ' kg' : ''}`, x + 6, y + 130, { width: cw - 12, lineBreak: false })
      P.barras(x + 4, y + 139, cw - 8, 66, (v.racao30 || []).map((r) => ({ i: n(r.i), v: n(r.v) || 0 })), 30, n(v.plano), [[0, d.inicio30 || ''], [29, 'hoje']])
      doc.font('Helvetica').fontSize(7).fillColor('#333').text(`7 dias: ${num(v.racao7, 0)} kg · consumida: ${num(v.consumida, 0)} kg · FCA ${num(v.fca, 2)}`, x + 6, y + ch - 13, { width: cw - 12, lineBreak: false })
    })
    P.y += ch + 14
    doc.fillColor('#000')
  }

  // ---------- previsões e estoque ----------
  const prev = Array.isArray(d.previsoes) ? d.previsoes : []
  P.titulo(`Previsões de despesca (${prev.length})`)
  if (!prev.length) P.nota('Nenhuma prevista.', { fs: 8 })
  else {
    const tl = prev.map((p) => ({ fundo: p.atrasada ? '#fdecea' : null, cels: [dataBR(p.data) + (p.atrasada ? ' (atrasada)' : ''), p.viveiro, p.cliente || '–', `${num(p.kg, 0)} kg`, num(p.g, 1), n(p.preco) != null ? num(p.preco, 2) : '–', n(p.valor) != null ? reais(p.valor, 0) : '–'] }))
    tl.push(['Total', '', '', `${num(prev.reduce((s, p) => s + (n(p.kg) || 0), 0), 0)} kg`, '', '', reais(prev.reduce((s, p) => s + (n(p.valor) || 0), 0), 0)])
    P.tabela([{ t: 'Data', w: 0.14 }, { t: 'Viveiro', w: 0.08 }, { t: 'Cliente', w: 0.36 }, { t: 'Biomassa', w: 0.11, a: 'right' }, { t: 'Peso (g)', w: 0.09, a: 'right' }, { t: 'R$/kg', w: 0.09, a: 'right' }, { t: 'Valor', w: 0.13, a: 'right' }], tl, { total: true, w: W * 0.62 })
  }
  const est = Array.isArray(d.estoque) ? d.estoque : []
  if (est.length) {
    P.titulo('Estoque')
    const comDias = est.some((p) => p.dias)
    const ce = [{ t: 'Produto', w: 0.46 }, { t: 'Saldo', w: 0.18, a: 'right' }, { t: 'Mínimo', w: 0.14, a: 'right' }]
    if (comDias) ce.push({ t: 'Dias pelo plano', w: 0.22, a: 'right' }); else ce[0].w = 0.68
    P.tabela(ce, est.map((p) => ({ fundo: p.nivel === 'critico' ? '#fdecea' : p.nivel === 'atencao' ? '#fff6dc' : null,
      cels: [p.nome, p.saldo, p.minimo ?? '–', ...(comDias ? [p.dias ?? ''] : [])] })), { w: W * (comDias ? 0.62 : 0.5), fs: 7.5 })
  }
  return P.fim({ usuario, geradoEm })
}
