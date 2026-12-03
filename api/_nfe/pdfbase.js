// Peças comuns dos relatórios em PDF (pdfkit): cabeçalho, títulos, caixinhas, tabelas, gráficos e rodapé.
// Uso: const P = criarPdf({ titulo, subtitulo, emitente, paisagem }); P.titulo('…'); P.tabela(…); return P.fim({ usuario, geradoEm })
import PDFDocument from 'pdfkit'

export const num = (n, d = 0) => (n == null || n === '' || Number.isNaN(Number(n)) ? '–'
  : (Math.abs(Number(n)) < 0.5 / 10 ** d ? 0 : Number(n)).toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d }))
export const reais = (n, d = 2) => (n == null || Number.isNaN(Number(n)) ? '–' : (Number(n) < -0.005 ? '-R$ ' : 'R$ ') + num(Math.abs(n), d))
export const dataBR = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '–')
export const AZ = '#0f4c5c', CINZA = '#666', VERDE = '#1e6b34', VERMELHO = '#b3261e', LARANJA = '#c77700'
// o Helvetica do PDF não tem o sinal "−" nem emojis: troca por equivalentes
const limpa = (s) => String(s ?? '–').replace(/−/g, '-').replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}️]/gu, '').trim()

export function criarPdf({ titulo, subtitulo, faixa, emitente = {}, paisagem = false }) {
  const doc = new PDFDocument({ size: 'A4', layout: paisagem ? 'landscape' : 'portrait', margin: 0, bufferPages: true, info: { Title: titulo, Author: emitente.razao || '' } })
  const partes = []
  doc.on('data', (x) => partes.push(x))
  const pronto = new Promise((ok) => doc.on('end', () => ok(Buffer.concat(partes))))
  const M = 30, PW = paisagem ? 841.89 : 595.28, H = paisagem ? 595.28 : 841.89, W = PW - 2 * M
  const P = { doc, M, W, H, y: M }
  P.quebra = (alt) => { if (P.y + alt > H - 40) { doc.addPage(); P.y = M; return true } return false }

  // cabeçalho
  doc.rect(M, P.y, W, 46).fill(AZ)
  doc.fillColor('#fff').font('Helvetica-Bold').fontSize(12).text(emitente.razao || 'Barra Maricultura', M + 12, P.y + 9, { width: W * 0.5, lineBreak: false })
  doc.font('Helvetica').fontSize(8).text(`${emitente.municipio || ''}${emitente.uf ? '/' + emitente.uf : ''}`, M + 12, P.y + 26, { width: W * 0.5, lineBreak: false })
  doc.font('Helvetica-Bold').fontSize(15).text(limpa(titulo).toUpperCase(), M + W * 0.4, P.y + 8, { width: W * 0.6 - 12, align: 'right', lineBreak: false })
  if (subtitulo) doc.font('Helvetica').fontSize(9.5).text(limpa(subtitulo), M + W * 0.4, P.y + 28, { width: W * 0.6 - 12, align: 'right', lineBreak: false })
  P.y += 52
  if (faixa) {
    doc.rect(M, P.y, W, 16).fill(faixa.fundo || '#e6f4ea')
    doc.fillColor(faixa.cor || VERDE).font('Helvetica-Bold').fontSize(8.5).text(limpa(faixa.texto), M, P.y + 4.5, { width: W, align: 'center', lineBreak: false })
    P.y += 22
  }
  doc.fillColor('#000')

  P.titulo = (t, x = M, w = W) => {
    P.quebra(40)
    doc.font('Helvetica-Bold').fontSize(9.5).fillColor(AZ).text(limpa(t).toUpperCase(), x, P.y, { width: w, lineBreak: false })
    P.y += 13; doc.moveTo(x, P.y).lineTo(x + w, P.y).lineWidth(0.8).strokeColor(AZ).stroke(); P.y += 6; doc.fillColor('#000')
  }
  // caixinhas: [rótulo, valor, { b, cor, nota }]
  P.grade = (itens, cols = 4, h = 30, x0 = M, w0 = W) => {
    const w = w0 / cols
    for (let i = 0; i < itens.length; i += cols) {
      P.quebra(h)
      itens.slice(i, i + cols).forEach(([rot, val, o = {}], j) => {
        const x = x0 + j * w
        doc.lineWidth(0.5).strokeColor('#bbb').rect(x, P.y, w, h).stroke()
        doc.font('Helvetica').fontSize(6.5).fillColor(CINZA).text(limpa(rot).toUpperCase(), x + 4, P.y + 3, { width: w - 8, height: 8, ellipsis: true })
        doc.font(o.b ? 'Helvetica-Bold' : 'Helvetica').fontSize(o.t || 10).fillColor(o.cor || '#000').text(limpa(val), x + 4, P.y + 12.5, { width: w - 8, height: (o.t || 10) + 2, ellipsis: true })
        if (o.nota) doc.font('Helvetica').fontSize(6.5).fillColor(CINZA).text(limpa(o.nota), x + 4, P.y + h - 10, { width: w - 8, height: 8, ellipsis: true })
      })
      P.y += h
    }
    P.y += 8
  }
  // tabela: cols = [{ t, w (fração), a }]; célula = valor ou { v, cor, b, fundo }; o.total: última linha em negrito
  P.tabela = (cols, linhas, o = {}) => {
    const x0 = o.x ?? M, w0 = o.w ?? W, fs = o.fs || 8, lh = fs + 6
    const ws = cols.map((cl) => cl.w * w0)
    const cab = () => {
      P.quebra(18)
      doc.rect(x0, P.y, w0, 15).fill('#e8eef0'); let x = x0
      cols.forEach((cl, i) => { doc.font('Helvetica-Bold').fontSize(fs - 1).fillColor('#333').text(limpa(cl.t), x + 3, P.y + 4, { width: ws[i] - 6, height: 9, align: cl.a || 'left', ellipsis: true }); x += ws[i] })
      P.y += 15
    }
    if (linhas.length <= 14 && !o.semJuntar) P.quebra(15 + lh * linhas.length + 4)
    cab()
    linhas.forEach((ln, li) => {
      if (P.y + lh > H - 40) { doc.addPage(); P.y = M; cab() }
      const tot = o.total && li === linhas.length - 1
      const fundoLinha = ln.fundo || (tot ? '#f3f3f3' : null)
      const cels = ln.cels || ln
      if (fundoLinha) doc.rect(x0, P.y, w0, lh).fill(fundoLinha)
      let x = x0
      cels.forEach((c, i) => {
        const cel = c != null && typeof c === 'object' ? c : { v: c }
        if (cel.fundo) doc.rect(x, P.y, ws[i], lh).fill(cel.fundo)
        doc.font(tot || cel.b ? 'Helvetica-Bold' : 'Helvetica').fontSize(fs).fillColor(cel.cor || '#000')
          .text(limpa(cel.v), x + 3, P.y + 3.5, { width: ws[i] - 6, height: fs + 2, align: cols[i]?.a || 'left', ellipsis: true })
        x += ws[i]
      })
      doc.moveTo(x0, P.y + lh).lineTo(x0 + w0, P.y + lh).lineWidth(0.3).strokeColor('#ddd').stroke()
      P.y += lh
    })
    P.y += 10
  }
  P.nota = (t, o = {}) => {
    P.quebra(12)
    doc.font('Helvetica').fontSize(o.fs || 7).fillColor(o.cor || CINZA).text(limpa(t), o.x ?? M, P.y, { width: o.w ?? W })
    P.y = doc.y + 4; doc.fillColor('#000')
  }
  // curva de peso: pts [{x: dias, y: g}] dentro da caixa (x, y, w, h)
  P.curva = (bx, by, bw, bh, pts, o = {}) => {
    const gx = bx + 22, gw = bw - 28, gy = by + 4, gh = bh - 16
    const xMax = Math.max(o.xMax || 0, ...pts.map((p) => p.x), 30)
    const yMax = Math.ceil(Math.max(o.yMin || 0, ...pts.map((p) => p.y)) * 1.1 / 2) * 2 || 2
    const X = (v) => gx + (v / xMax) * gw, Y = (v) => gy + gh - (v / yMax) * gh
    const passo = yMax > 12 ? 4 : 2
    for (let v = 0; v <= yMax; v += passo) {
      doc.lineWidth(0.3).strokeColor('#ddd').moveTo(gx, Y(v)).lineTo(gx + gw, Y(v)).stroke()
      doc.font('Helvetica').fontSize(6).fillColor(CINZA).text(`${v} g`, bx, Y(v) - 3, { width: 19, align: 'right', lineBreak: false })
    }
    for (let v = 0; v <= xMax; v += xMax > 80 ? 30 : 15) doc.font('Helvetica').fontSize(6).fillColor(CINZA).text(`${v}`, X(v) - 10, gy + gh + 2, { width: 20, align: 'center', lineBreak: false })
    if (xMax >= 90) doc.lineWidth(0.6).strokeColor(LARANJA).dash(2, { space: 2 }).moveTo(X(90), gy).lineTo(X(90), gy + gh).stroke().undash()
    doc.lineWidth(0.5).strokeColor('#999').moveTo(gx, gy).lineTo(gx, gy + gh).lineTo(gx + gw, gy + gh).stroke()
    if (!pts.length) { doc.font('Helvetica').fontSize(7).fillColor(CINZA).text('sem biometrias', gx, gy + gh / 2 - 4, { width: gw, align: 'center' }); return }
    doc.lineWidth(1.3).strokeColor(AZ)
    pts.forEach((p, i) => (i ? doc.lineTo(X(p.x), Y(p.y)) : doc.moveTo(X(p.x), Y(p.y))))
    doc.stroke()
    pts.forEach((p) => doc.circle(X(p.x), Y(p.y), 1.4).fill(AZ))
  }
  // barras por dia: dias [{i: 0..n-1, v}], linha tracejada do previsto
  P.barras = (bx, by, bw, bh, dias, n, previsto, rotulos = []) => {
    const gx = bx + 22, gw = bw - 28, gy = by + 4, gh = bh - 16
    const yMax = Math.max(10, previsto || 0, ...dias.map((d) => d.v)) * 1.1
    const Y = (v) => gy + gh - (v / yMax) * gh, bwid = gw / n
    ;[0, Math.round(yMax / 2)].forEach((v) => {
      doc.lineWidth(0.3).strokeColor('#ddd').moveTo(gx, Y(v)).lineTo(gx + gw, Y(v)).stroke()
      doc.font('Helvetica').fontSize(6).fillColor(CINZA).text(`${v}`, bx, Y(v) - 3, { width: 19, align: 'right', lineBreak: false })
    })
    dias.forEach((d) => { if (d.i >= 0 && d.i < n && d.v > 0) doc.rect(gx + d.i * bwid + 0.5, Y(d.v), Math.max(0.8, bwid - 1), gy + gh - Y(d.v)).fill('#5b9aa9') })
    if (previsto) doc.lineWidth(0.8).strokeColor(LARANJA).dash(3, { space: 2 }).moveTo(gx, Y(previsto)).lineTo(gx + gw, Y(previsto)).stroke().undash()
    doc.lineWidth(0.5).strokeColor('#999').moveTo(gx, gy + gh).lineTo(gx + gw, gy + gh).stroke()
    rotulos.forEach(([i, t]) => doc.font('Helvetica').fontSize(6).fillColor(CINZA).text(t, gx + i * bwid - 12, gy + gh + 2, { width: 24 + bwid, align: 'center', lineBreak: false }))
  }

  P.fim = ({ usuario, geradoEm, rodape = 'Sistema de produção — Barra Maricultura' } = {}) => {
    const pags = doc.bufferedPageRange()
    for (let i = 0; i < pags.count; i++) {
      doc.switchToPage(i)
      doc.font('Helvetica').fontSize(7).fillColor(CINZA)
        .text(limpa(`Gerado em ${geradoEm || ''}${usuario ? ' por ' + usuario : ''} · ${rodape}`), M, H - 24, { width: W * 0.8, lineBreak: false })
        .text(`Página ${i + 1} de ${pags.count}`, M + W * 0.8, H - 24, { width: W * 0.2, align: 'right', lineBreak: false })
    }
    doc.end()
    return pronto
  }
  return P
}

// data/hora de Brasília (o servidor roda em UTC)
export function agoraBR() {
  const a = new Date(Date.now() - 3 * 3600e3).toISOString()
  return { hoje: a.slice(0, 10), geradoEm: `${dataBR(a)} ${a.slice(11, 16)}` }
}
