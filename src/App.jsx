import { useEffect, useMemo, useState, useCallback } from 'react'
import {
  carregarCadastro, listarLancamentos, adicionarLancamento, excluirLancamento, uuid,
  sincronizar, getOperador, setOperador, hoje, agora, MODO_DEMO, resetarDemo, supabase,
  emailDoLogin, normalizaLogin, sair, equipe, precoTabela, kgPadrao, PLANO_PADRAO, nfe, baixarArquivo, comprimirFoto, lerPdf,
} from './data'
import Painel from './Painel'
import Registros from './Registros'
import Cadastros from './Cadastros'
import NotasFiscais, { ConfigFiscal } from './NotasFiscais'
import NotasRecebidas from './NotasRecebidas'
import { PaginaRacao, PaginaBiometria, PaginaAgua, PaginaOcorrencias, PaginaInsumos, LogAlteracoes } from './Acompanhamento'
import { Escritorio, MENU, SoOnline, PaginaCiclos, PlanoTabela, PaginaEstoque, PaginaFinanceiro, PaginaConfig, AjusteSobrevivencia } from './Escritorio'
import { BotaoFechamento } from './Financeiro'

const num = (s) => {
  if (s === '' || s == null) return null
  const n = Number(String(s).replace(/\./g, '').replace(',', '.'))
  return Number.isFinite(n) ? n : NaN
}
const fmt = (n, d = 1) => n == null || Number.isNaN(n) ? '–'
  : n.toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d })
const dataBR = (iso) => iso ? iso.split('-').reverse().join('/') : ''
const diasAntes = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10) }
// coeficiente de variação (%) de uma biometria por tamanho [{g, qtd}]
const cvClasses = (cl) => {
  const n = (cl || []).reduce((a, c) => a + c.qtd, 0)
  if (!n) return null
  const m = cl.reduce((a, c) => a + c.g * c.qtd, 0) / n
  return m ? (Math.sqrt(cl.reduce((a, c) => a + c.qtd * (c.g - m) ** 2, 0) / n) / m) * 100 : null
}
const diasEntre = (a, b) => Math.round((new Date(b) - new Date(a)) / 864e5)

const PARAMS = {
  od: { rotulo: 'Oxigênio (mg/L)', min: 0, max: 25 },
  ph: { rotulo: 'pH', min: 0, max: 14 },
  temperatura: { rotulo: 'Temperatura (°C)', min: 10, max: 45 },
  salinidade: { rotulo: 'Salinidade (ppt)', min: 0, max: 60 },
  transparencia: { rotulo: 'Transparência (cm)', min: 0, max: 300 },
}
const reais = (n) => n == null ? '–' : n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const mil = (n) => n >= 1e6 ? `${fmt(n / 1e6, 2)} mi` : `${fmt(n / 1000, 0)} mil`
const minDesde = (data, hora) => Math.round((Date.now() - new Date(`${data}T${hora}:00`)) / 60000)
const duracao = (m) => m < 60 ? `${m} min` : `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}`
const somaHora = (hora, min) => { const [h, m] = hora.split(':').map(Number); const t = (h * 60 + m + min) % 1440; return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}` }
const RESULT_CK = { zerou: 'Zerou', pouca_sobra: 'Pouca sobra', muita_sobra: 'Muita sobra' }
const TIPOS_OC = { mortalidade: 'Mortalidade', doenca: 'Doença / sinais', manutencao: 'Manutenção', outro: 'Outro' }
const CAT_INSUMO = { fertilizante: 'Fertilizante', calcario: 'Calcário / cal', probiotico: 'Probiótico', outro: 'Outro' }
const CAT_PRODUTO = { racao: 'Ração', pos_larva: 'Pós-larva', ...CAT_INSUMO }
const UNIDADES = ['kg', 'g', 'L', 'mL', 'sc', 'un']
// quantidade de estoque: sem casas quando é inteiro
const fq = (n) => fmt(n, Math.abs(n - Math.round(n)) < 0.05 ? 0 : 1)
// quantidade com unidade; pós-larva em mil PL
const qtdProd = (p, n) => p?.categoria === 'pos_larva' ? `${mil(n)} PL` : `${fq(n)} ${p?.unidade || ''}`
const TELA_NOME = { recebimento: 'Recebimento de mercadoria', pesar: 'Pesar ração', pesagem: 'Pesagem', sobrevivencia: 'Sobrevivência estimada', cadastros: 'Clientes e fornecedores', registros: 'Histórico', equipe: 'Equipe', previsao: 'Previsão de despesca', cliente: 'Cliente', ciclo: 'Ciclos',  povoamento: 'Povoamento', despesca: 'Despesca', estoque: 'Estoque', produto: 'Produto', plano: 'Plano de ração', insumo: 'Insumo', racao: 'Ração', checagem: 'Bandejas', colocacao: 'Colocação', retirada: 'Retirada', biometria: 'Biometria', agua: 'Água', ocorrencia: 'Ocorrência' }

export default function App() {
  const [cad, setCad] = useState(null)
  const [lanc, setLanc] = useState([])
  const [operador, setOp] = useState(undefined)
  // duas partes: coletor de campo (celular, offline) e escritório (menu lateral; gestor/admin).
  // O escritório abre pelo endereço .../#e-<página> (o antigo #painel também vale) e sobrevive ao recarregar.
  const paginaDoHash = () => {
    const h = location.hash.replace('#', '')
    if (h === 'painel') return 'painel'
    return h.startsWith('e-') && MENU.some((m) => m[0] === h.slice(2)) ? h.slice(2) : null
  }
  const [tela, setTelaBase] = useState('inicio')
  const [pagina, setPaginaBase] = useState(() => paginaDoHash() || 'painel')
  const [modo, setModoBase] = useState(() => {
    if (paginaDoHash()) return 'escritorio'
    try { const m = localStorage.getItem('modo'); if (m === 'campo' || m === 'escritorio') return m } catch { /* sem armazenamento */ }
    return window.innerWidth >= 900 ? 'escritorio' : 'campo'
  })
  const [chave, setChave] = useState(0)          // remonta a página do escritório depois de salvar
  const [sel, setSel] = useState(null)           // viveiro escolhido em Ciclos / Plano (detalhar)
  const setModo = useCallback((m) => {
    setModoBase(m)
    try { localStorage.setItem('modo', m) } catch { /* sem armazenamento */ }
  }, [])
  const setPagina = useCallback((p) => { setPaginaBase(p); setSel(null); setChave((k) => k + 1); history.replaceState(null, '', '#e-' + p); window.scrollTo(0, 0) }, [])
  const setTela = useCallback((t) => {
    setTelaBase(t)
    if (location.hash) history.replaceState(null, '', location.pathname + location.search)
  }, [])
  const [online, setOnline] = useState(navigator.onLine)
  const [aviso, setAviso] = useState(null)
  const [logado, setLogado] = useState(MODO_DEMO ? true : undefined)

  useEffect(() => {
    if (MODO_DEMO) return
    supabase.auth.getSession().then(({ data }) => setLogado(!!data.session))
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setLogado(!!s))
    return () => sub.subscription.unsubscribe()
  }, [])

  const recarregar = useCallback(async () => setLanc(await listarLancamentos()), [])
  const sync = useCallback(async () => {
    const r = await sincronizar(); await recarregar()
    if (!MODO_DEMO && navigator.onLine) setCad(await carregarCadastro())
    if (r.erro) setAviso({ tipo: 'erro', texto: `${r.enviados ? `${r.enviados} enviado(s). ` : ''}Não enviado: ${r.erro} (veja em vermelho em Lançamentos)` })
    return r
  }, [recarregar])

  useEffect(() => {
    if (!logado) return
    (async () => {
      const c = await carregarCadastro(); setCad(c); setTelaBase('inicio')
      // com login, quem lança é o usuário logado; o nome digitado só existe na demonstração
      setOp(MODO_DEMO ? (await getOperador()) || null : c?.nome || 'Usuário'); await recarregar(); sync()
    })()
    const on = () => { setOnline(true); sync() }, off = () => setOnline(false)
    window.addEventListener('online', on); window.addEventListener('offline', off)
    const t = setInterval(sync, 60000)
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); clearInterval(t) }
  }, [recarregar, sync, logado])

  useEffect(() => { if (aviso) { const t = setTimeout(() => setAviso(null), 3500); return () => clearTimeout(t) } }, [aviso])

  // ciclo ativo por viveiro + indicadores do dia
  // ciclos do servidor + os iniciados neste aparelho. Aplica aqui o que o banco faz por trigger:
  // povoamento → em cultivo; despesca total → encerrado.
  const ciclos = useMemo(() => {
    if (!cad) return []
    const base = cad.ciclos || []
    const locais = lanc.filter((l) => l.tipo === 'ciclo' && !base.some((c) => c.id === l.id)).map((l) => ({ id: l.id, ...l.dados }))
    const fechados = new Set(lanc.filter((l) => l.tipo === 'despesca' && ['total', 'perda_total'].includes(l.dados.tipo)).map((l) => l.dados.ciclo_id))
    return [...base, ...locais].map((c) => {
      if (fechados.has(c.id)) return { ...c, status: 'encerrado' }
      const povs = lanc.filter((l) => l.tipo === 'povoamento' && l.dados.ciclo_id === c.id).map((l) => l.dados.data)
      if (!povs.length) return c
      const primeira = [c.data_povoamento, ...povs].filter(Boolean).sort()[0]
      return { ...c, status: 'em_cultivo', data_povoamento: primeira }
    })
  }, [cad, lanc])

  const clientes = useMemo(() => {
    if (!cad) return []
    const base = cad.clientes || []
    return [...base, ...lanc.filter((l) => l.tipo === 'cliente' && !base.some((c) => c.id === l.id)).map((l) => ({ id: l.id, ...l.dados }))]
      .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'))
  }, [cad, lanc])
  // previsões abertas: servidor + lançadas/alteradas aqui (a mais recente de cada id vale)
  const previsoes = useMemo(() => {
    if (!cad) return []
    const mapa = new Map((cad.previsoes || []).map((p) => [p.id, p]))
    ;[...lanc].filter((l) => l.tipo === 'previsao').sort((a, b) => a.criado_em.localeCompare(b.criado_em))
      .forEach((l) => { const id = l.dados.id || l.id; mapa.set(id, { ...mapa.get(id), ...l.dados, id }) })
    const realizadas = new Set(lanc.filter((l) => l.tipo === 'despesca' && l.dados.previsao_id).map((l) => l.dados.previsao_id))
    return [...mapa.values()].filter((p) => p.status === 'aberta' && !realizadas.has(p.id))
      .sort((a, b) => a.data_prevista.localeCompare(b.data_prevista))
  }, [cad, lanc])

  const viveiros = useMemo(() => {
    if (!cad) return []
    // lançamento que o resumo do servidor ainda não inclui (não enviado ou enviado depois do último carregamento)
    const ref = cad.carregado_em || ''
    const pendente = (l) => !l.sincronizado || (l.enviado_em || '') > ref
    return cad.viveiros.map((v) => {
      const ciclo = ciclos.find((c) => c.viveiro_id === v.id && (c.status === 'em_cultivo' || c.status === 'preparacao'))
      if (!ciclo) return { ...v, ciclo: null }
      const meus = lanc.filter((l) => l.dados.ciclo_id === ciclo.id)
      const res = cad.resumos?.[ciclo.id] || {}
      const novos = meus.filter(pendente)
      const despLocais = novos.filter((l) => l.tipo === 'despesca' && l.dados.peso_medio_g > 0).map((l) => l.dados)
      // tratos: os deste aparelho + os do servidor (outros aparelhos/importados), sem repetir o mesmo id
      const tratosCiclo = [
        ...meus.filter((l) => l.tipo === 'racao').map((l) => ({ id: l.id, ...l.dados })),
        ...(cad.tratos || []).filter((t) => t.ciclo_id === ciclo.id && !meus.some((l) => l.id === t.id)),
      ]
      const racaoHoje = tratosCiclo.filter((t) => t.data === hoje()).map((t) => ({ dados: t }))
      // bandejas: junta colocações/retiradas deste aparelho com as do servidor (outros aparelhos)
      const retLocais = meus.filter((l) => l.tipo === 'retirada')
      const colocacoes = [
        ...meus.filter((l) => l.tipo === 'colocacao').map((l) => ({ id: l.id, ...l.dados })),
        ...(cad.colocacoes || []).filter((c) => c.ciclo_id === ciclo.id && !meus.some((l) => l.id === c.id)),
      ].map((c) => ({ ...c, retirada: c.retirada || retLocais.find((r) => r.dados.colocacao_id === c.id)?.dados || null }))
        .sort((a, b) => (b.data + b.hora).localeCompare(a.data + a.hora))
      // plano do gestor vigente hoje (mais recente com início <= hoje), juntando o deste aparelho e o do servidor
      const planos = [
        ...meus.filter((l) => l.tipo === 'plano').map((l) => ({ id: l.id, ...l.dados, criado_em: l.criado_em })),
        ...(cad.planos || []).filter((x) => x.ciclo_id === ciclo.id && !meus.some((l) => l.id === x.id)),
      ].sort((a, b) => (b.data_inicio + (b.criado_em || '')).localeCompare(a.data_inicio + (a.criado_em || '')))
      const planoManual = planos.find((x) => x.data_inicio <= hoje()) || null
      // primeiros dias de cultivo: vale o plano padrão (kg por 100 mil PL × PL povoadas), a não ser que o gestor
      // tenha lançado um plano depois do povoamento (que passa a valer no lugar do padrão)
      const pp = { ...PLANO_PADRAO, ...(cad.config.plano_padrao || {}) }
      const diaCultivo = ciclo.data_povoamento ? diasEntre(ciclo.data_povoamento, hoje()) : 0
      const plPadrao = (res.pl_quantidade || 0) + meus.filter((l) => l.tipo === 'povoamento' && pendente(l)).reduce((s, l) => s + l.dados.pl_quantidade, 0)
      const kp = ciclo.status === 'em_cultivo' && (!planoManual || planoManual.data_inicio < ciclo.data_povoamento) ? kgPadrao(pp, diaCultivo) : null
      let plano = planoManual
      if (kp != null && plPadrao > 0) {
        const kg = Math.round(kp * plPadrao / 100000 * 10) / 10, n = Number(pp.tratos) || 4
        plano = { id: null, padrao: true, dia: diaCultivo, ciclo_id: ciclo.id, data_inicio: hoje(), kg_dia: kg,
          produto_id: pp.produto_id || planoManual?.produto_id || null, sobrevivencia_est: planoManual?.sobrevivencia_est ?? null,
          tratos: Array.from({ length: n }, (_, i) => ({ trato: i + 1, kg: Math.round(kg / n * 10) / 10 })),
          observacao: `Plano padrão (dia ${diaCultivo} de ${pp.dias})` }
      }
      const planoFuturo = planos.find((x) => x.data_inicio > hoje()) || null
      // plano de amanhã (texto do WhatsApp): plano lançado que vale amanhã, ou o padrão do dia seguinte de cultivo
      const amanha = diasAntes(-1)
      const manualAmanha = planos.find((x) => x.data_inicio <= amanha) || null
      const kpA = ciclo.status === 'em_cultivo' && (!manualAmanha || manualAmanha.data_inicio < ciclo.data_povoamento) ? kgPadrao(pp, diaCultivo + 1) : null
      let planoAmanha = manualAmanha
      if (kpA != null && plPadrao > 0) {
        const kg = Math.round(kpA * plPadrao / 100000 * 10) / 10, n = Number(pp.tratos) || 4
        planoAmanha = { id: null, padrao: true, dia: diaCultivo + 1, ciclo_id: ciclo.id, data_inicio: amanha, kg_dia: kg,
          produto_id: pp.produto_id || manualAmanha?.produto_id || null, sobrevivencia_est: manualAmanha?.sobrevivencia_est ?? null,
          tratos: Array.from({ length: n }, (_, i) => ({ trato: i + 1, kg: Math.round(kg / n * 10) / 10 })),
          observacao: `Plano padrão (dia ${diaCultivo + 1} de ${pp.dias})` }
      }
      const distrib = [
        ...meus.filter((l) => l.tipo === 'biometria' && l.dados.tipo === 'classes').map((l) => l.dados),
        ...(cad.distribuicoes || []).filter((d) => d.ciclo_id === ciclo.id),
      ].sort((a, b) => (b.data + b.hora).localeCompare(a.data + a.hora))[0]
      const bioLocal = meus.filter((l) => l.tipo === 'biometria' && l.dados.tipo !== 'classes')
        .map((l) => ({ data: l.dados.data, hora: l.dados.hora, peso_medio_g: l.dados.peso_total_g / l.dados.n_amostra }))
      const bios = [...bioLocal, ...cad.biometrias.filter((b) => b.ciclo_id === ciclo.id)]
        .sort((a, b) => (b.data + (b.hora || '')).localeCompare(a.data + (a.hora || '')))
      const r = {
        ...v, ciclo,
        emCultivo: ciclo.status === 'em_cultivo',
        dias: ciclo.data_povoamento ? diasEntre(ciclo.data_povoamento, hoje()) : 0,          // dias de cultivo
        diasCiclo: diasEntre(ciclo.data_inicio || ciclo.data_povoamento, hoje()),              // desde o início (rateio)
        // total colocado no viveiro = lanço + ração das bandejas
        kgLancoHoje: racaoHoje.reduce((s, l) => s + l.dados.kg, 0),
        kgBandejaHoje: colocacoes.filter((c) => c.data === hoje()).reduce((s, c) => s + (c.kg_bandejas || 0), 0),
        sobraHoje: colocacoes.filter((c) => c.data === hoje() && c.retirada).reduce((s, c) => s + (c.retirada.sobra_kg || 0), 0),
        tratosHoje: racaoHoje.map((l) => l.dados.trato),
        kgTratoHoje: Object.fromEntries(racaoHoje.map((l) => [l.dados.trato, l.dados.kg])),
        bandejaAberta: colocacoes.find((c) => !c.retirada) || null,
        bandejaHoje: colocacoes.find((c) => c.data === hoje()) || null,
        ultimaColocacao: colocacoes[0] || null,
        ultimaBio: bios[0] || null,
        uniformidade: distrib ? { cv: cvClasses(distrib.classes), data: distrib.data } : null,
        plano, planoFuturo, planoAmanha,
        ultimoProduto: meus.find((l) => l.tipo === 'racao')?.dados.produto_id
          || [...tratosCiclo].sort((x, y) => (y.data + (y.hora || '')).localeCompare(x.data + (x.hora || '')))[0]?.produto_id || plano?.produto_id || null,
        racaoOntem: tratosCiclo.filter((t) => t.data === diasAntes(1)).reduce((s, t) => s + t.kg, 0)
          + colocacoes.filter((c) => c.data === diasAntes(1)).reduce((s, c) => s + (c.kg_bandejas || 0), 0),
        bandejaOntem: colocacoes.find((c) => c.data === diasAntes(1)) || null,
        racaoRecente: tratosCiclo.slice(0, 28).map((t) => t.kg),
      }
      r.kgHoje = r.kgLancoHoje + r.kgBandejaHoje
      // pesagem de cada trato: a ração das bandejas de checagem (% do kg/dia) sai do trato em que a checagem é feita
      const chk = { pct: 2, trato: 1, ...(cad.config.checagem || {}) }
      const pesagemDe = (pl) => {
        if (!pl?.tratos?.length) return null
        const tChk = Math.min(Number(chk.trato) || 1, pl.tratos.length)
        const band = Number(chk.pct) > 0 ? Math.round(pl.kg_dia * Number(chk.pct) / 100 * 100) / 100 : 0
        return pl.tratos.map((t) => {
          const b = t.trato === tChk ? Math.min(Number(t.kg), band) : 0
          return { trato: t.trato, total: Number(t.kg), bandeja: b, lanco: Math.round((Number(t.kg) - b) * 10) / 10 }
        })
      }
      r.pesagem = pesagemDe(plano)
      r.pesagemAmanha = pesagemDe(planoAmanha)
      const pesagensHoje = [
        ...meus.filter((l) => l.tipo === 'pesagem' && l.dados.data === hoje()).map((l) => ({ id: l.id, ...l.dados, criado_em: l.criado_em })),
        ...(cad.pesagens || []).filter((x) => x.ciclo_id === ciclo.id && x.data === hoje() && !meus.some((l) => l.id === x.id)),
      ].sort((a, b) => (b.hora + (b.criado_em || '')).localeCompare(a.hora + (a.criado_em || '')))
      r.pesado = {}   // trato → pesagem mais recente de hoje
      pesagensHoje.forEach((x) => { if (!r.pesado[x.trato]) r.pesado[x.trato] = x })
      // povoamento, despesca e população prevista
      r.povoamentos = meus.filter((l) => l.tipo === 'povoamento').map((l) => l.dados)
      r.pl = (res.pl_quantidade || 0) + novos.filter((l) => l.tipo === 'povoamento').reduce((s, l) => s + l.dados.pl_quantidade, 0)
      r.popDespescada = (res.populacao_despescada || 0) + despLocais.reduce((s, d) => s + Math.round(d.biomassa_kg * 1000 / d.peso_medio_g), 0)
      r.biomassaDespescada = (res.biomassa_despescada_kg || 0) + despLocais.reduce((s, d) => s + d.biomassa_kg, 0)
      r.racaoConsumida = (res.racao_consumida_kg || 0) + novos.reduce((s, l) => s + (l.tipo === 'racao' ? l.dados.kg
        : l.tipo === 'colocacao' ? l.dados.kg_bandejas : l.tipo === 'retirada' ? -l.dados.sobra_kg : 0), 0)
      // sobrevivência estimada: plano lançado neste aparelho e ainda não refletido no servidor > a mais recente do
      // servidor (plano ou estimativa avulsa, ex.: carga do Meu Pescado) > a do plano vigente
      // (plano com sobrevivência ou estimativa avulsa — ex.: biomassa informada no escritório —, a mais recente vale)
      const svLocal = novos.filter((l) => (l.tipo === 'plano' && l.dados.sobrevivencia_est != null && l.dados.data_inicio <= hoje())
        || (l.tipo === 'sobrevivencia' && l.dados.data <= hoje()))
        .sort((a, b) => ((b.dados.data_inicio || b.dados.data) + b.criado_em).localeCompare((a.dados.data_inicio || a.dados.data) + a.criado_em))[0]
      r.sobrevEst = (svLocal ? (svLocal.tipo === 'plano' ? svLocal.dados.sobrevivencia_est : svLocal.dados.pct) : null)
        ?? res.sobrevivencia_est_pct ?? plano?.sobrevivencia_est ?? null
      r.popPrevista = r.sobrevEst && r.pl ? Math.max(0, Math.round(r.pl * r.sobrevEst / 100) - r.popDespescada) : null
      r.biomassaPrevista = r.popPrevista != null && r.ultimaBio ? r.popPrevista * r.ultimaBio.peso_medio_g / 1000 : null
      r.previsoes = previsoes.filter((p) => p.ciclo_id === ciclo.id)
      return r
    })
  }, [cad, lanc, ciclos, previsoes])

  const pendentes = lanc.filter((l) => !l.sincronizado).length
  // saldo de estoque = saldo do servidor (até o último carregamento) + o que este aparelho lançou depois
  const produtos = useMemo(() => {
    if (!cad) return []
    const ref = cad.carregado_em || ''
    const conta = (l) => !l.sincronizado || (l.enviado_em || '') > ref
    const base = cad.produtos || []
    const novos = lanc.filter((l) => l.tipo === 'produto' && !base.some((p) => p.id === l.id))
      .map((l) => ({ id: l.id, ...l.dados, saldo: 0 }))
    const delta = {}
    const add = (id, q) => { if (id && q) delta[id] = (delta[id] || 0) + q }
    lanc.filter(conta).forEach(({ tipo, dados: d }) => {
      if (tipo === 'racao') add(d.produto_id, -d.kg)
      else if (tipo === 'colocacao') add(d.produto_id, -d.kg_bandejas)
      else if (tipo === 'insumo') add(d.produto_id, -d.quantidade)
      else if (tipo === 'povoamento') add(d.produto_id, -d.pl_quantidade)
      else if (tipo === 'estoque') add(d.produto_id, d.quantidade)
    })
    return [...base, ...novos].map((p) => ({ ...p, saldo: Math.round((Number(p.saldo || 0) + (delta[p.id] || 0)) * 100) / 100 }))
      .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'))
  }, [cad, lanc])
  const racoes = produtos.filter((x) => x.categoria === 'racao')
  const insumos = produtos.filter((x) => x.categoria !== 'racao' && x.categoria !== 'pos_larva')
  const pls = produtos.filter((x) => x.categoria === 'pos_larva')
  const admin = cad?.perfil === 'admin'
  const gestor = admin || cad?.perfil === 'gestor'   // admin faz tudo do gestor

  const noEscritorio = gestor && modo === 'escritorio'
  // no escritório, salvar fica na mesma página (remontada, com os dados novos); no coletor, volta para `voltar`
  const irDepois = (voltar) => (noEscritorio ? setChave((k) => k + 1) : setTela(voltar))
  const salvar = async (tipo, dados, extra, voltar = 'inicio') => {
    if (extra) { // [{tipo, dados, id}] lançados juntos, na ordem
      for (const e of extra) await adicionarLancamento(e.tipo, e.dados, operador, e.id)
    } else await adicionarLancamento(tipo, dados, operador)
    await recarregar()
    irDepois(voltar)
    if (tipo === 'ciclo') {
      setAviso({ tipo: 'ok', texto: 'Ciclo iniciado: viveiro em preparação' + (online ? '' : ' — envia quando tiver sinal') })
      if (online) sync()
      return
    }
    const nome = tipo === 'estoque' ? (dados.tipo === 'entrada' ? 'Recebimento' : 'Ajuste de estoque') : TELA_NOME[tipo]
    setAviso({ tipo: 'ok', texto: `${nome} ${['plano', 'insumo', 'produto', 'estoque', 'povoamento'].includes(tipo) ? 'salvo' : 'salva'} no aparelho` + (online ? '' : ' — envia quando tiver sinal') })
    if (online) sync()
  }

  if (logado === false) return <Login />
  if (!cad || operador === undefined) return <div className="carregando">Carregando…</div>
  if (!operador && MODO_DEMO) return <Entrada onOk={async (n) => { await setOperador(n); setOp(n); setTela('inicio') }} />
  const recarregaCad = async () => setCad(await carregarCadastro())
  const tratosPadrao = Number(cad.config.tratos_por_dia) || 4
  const sairApp = MODO_DEMO ? null : () => {
    if (pendentes === 0 || window.confirm(`Há ${pendentes} lançamento(s) não enviado(s). Eles ficam neste aparelho e serão enviados no próximo login. Sair mesmo assim?`)) sair()
  }

  if (noEscritorio) {
    const v = viveiros.find((x) => x.id === sel)
    return (
      <Escritorio pagina={pagina} setPagina={setPagina} online={online} pendentes={pendentes}
        usuario={`${operador}${admin ? ' · admin' : ' · gestor'}`}
        onEnvios={() => { setModo('campo'); setTela('envios') }} onColetor={() => { setModo('campo'); setTela('inicio') }} onSair={sairApp}>
        <div key={chave} className="esc-pagina">
          {pagina === 'painel' && <div className="painel e-atalhos"><span>Lançar:</span>
            {[['racao', '🍚 Trato / bandejas'], ['pesar', '📋 Pesagem'], ['biometria', '⚖️ Biometria'], ['agua', '💧 Água'], ['ocorrencias', '⚠️ Ocorrência'], ['insumos', '🧪 Insumo']]
              .map(([p, t]) => <button key={p} type="button" onClick={() => setPagina(p)}>{t}</button>)}</div>}
          {pagina === 'painel' && <Painel cad={cad} viveiros={viveiros} produtos={produtos} previsoes={previsoes} clientes={clientes} online={online} />}
          {pagina === 'ciclos' && <><PaginaCiclos viveiros={viveiros} sel={sel} onSel={setSel}>
            {v ? <FormCiclo key={sel} vidInicial={sel} viveiros={viveiros} pls={pls} fornecedores={cad.fornecedores || []} onSalvar={salvar}
              online={online} onAlterado={recarregaCad} />
              : <p className="p-vazio">Escolha um viveiro na tabela.</p>}
          </PaginaCiclos><div className="painel"><AjusteSobrevivencia viveiros={viveiros} onSalvar={salvar} /></div></>}
          {pagina === 'plano' && (v
            ? <div className="painel"><div className="e-acoes"><button onClick={() => setSel(null)}>‹ Voltar à tabela</button></div>
                <section className="p-bloco e-form e-estreito"><h2>Plano detalhado (divisão por trato, recado)</h2>
                  <FormPlano vidInicial={sel} viveiros={viveiros} racoes={racoes} tratosPadrao={tratosPadrao} onSalvar={salvar} /></section></div>
            : <PlanoTabela viveiros={viveiros} racoes={racoes} tratosPadrao={tratosPadrao} onSalvar={salvar} onDetalhar={setSel} />)}
          {pagina === 'racao' && <PaginaRacao viveiros={viveiros} produtos={produtos} online={online}>
            <RacaoEscritorio viveiros={viveiros} racoes={racoes} tratos={tratosPadrao} onSalvar={salvar} /></PaginaRacao>}
          {pagina === 'pesar' && <div className="painel"><section className="p-bloco e-form e-estreito">
            <TelaPesar viveiros={viveiros} racoes={racoes} checagem={cad.config.checagem} onSalvar={salvar} /></section></div>}
          {pagina === 'biometria' && <><PaginaBiometria viveiros={viveiros} online={online}><FormBiometria viveiros={viveiros} onSalvar={salvar} /></PaginaBiometria>
            <div className="painel"><AjusteSobrevivencia viveiros={viveiros} onSalvar={salvar} /></div></>}
          {pagina === 'agua' && <PaginaAgua viveiros={viveiros} online={online}><FormAgua viveiros={viveiros} params={cad.config.parametros_agua} onSalvar={salvar} /></PaginaAgua>}
          {pagina === 'ocorrencias' && <PaginaOcorrencias viveiros={viveiros} online={online}><FormOcorrencia viveiros={viveiros} onSalvar={salvar} /></PaginaOcorrencias>}
          {pagina === 'insumos' && <PaginaInsumos viveiros={viveiros} produtos={produtos} online={online}><FormInsumo viveiros={viveiros} insumos={insumos} onSalvar={salvar} /></PaginaInsumos>}
          {pagina === 'despescas' && <div className="painel"><section className="p-bloco e-form e-estreito">
            <TelaDespesca viveiros={viveiros} clientes={clientes} previsoes={previsoes} onSalvar={salvar} tabela={cad.config.preco_venda} semRealizadas /></section>
            <DespescasRealizadas viveiros={viveiros} /></div>}
          {pagina === 'estoque' && <PaginaEstoque produtos={produtos} viveiros={viveiros} online={online}>
            <TelaEstoque produtos={produtos} viveiros={viveiros} gestor semSaldo onSalvar={salvar} /></PaginaEstoque>}
          {pagina === 'notas' && <NotasFiscais viveiros={viveiros} online={online} admin={admin} />}
          {pagina === 'recebidas' && <NotasRecebidas online={online} />}
          {pagina === 'financeiro' && <PaginaFinanceiro cad={cad} viveiros={viveiros} produtos={produtos} online={online} onAlterado={recarregaCad} />}
          {pagina === 'lancamentos' && <SoOnline online={online}><div className="painel"><section className="p-bloco e-form e-estreito">
            <Registros viveiros={viveiros} produtos={produtos} online={online} podeEditar={admin} onAlterado={recarregaCad} /></section>
            <LogAlteracoes viveiros={viveiros} online={online} /></div></SoOnline>}
          {pagina === 'cadastros' && <SoOnline online={online}><div className="painel"><section className="p-bloco e-form e-estreito">
            <Cadastros online={online} onAlterado={recarregaCad} /></section></div></SoOnline>}
          {pagina === 'configuracoes' && <PaginaConfig cad={cad} racoes={racoes} online={online} onAlterado={recarregaCad}>
            <ConfigFiscal online={online} admin={admin} />
            <div className="p-grade">
              {admin && !MODO_DEMO && <section className="p-bloco e-form"><h2>Equipe</h2><TelaEquipe online={online} /></section>}
              {!MODO_DEMO && <section className="p-bloco e-form"><h2>Minha senha</h2><TrocarSenha online={online} onFim={() => {}} /></section>}
            </div>
          </PaginaConfig>}
        </div>
        {aviso && <div className={`aviso ${aviso.tipo}`} role="status">{aviso.texto}</div>}
      </Escritorio>
    )
  }

  return (
    <div className="app">
      <header className="topo">
        {tela !== 'inicio'
          ? <button className="voltar" onClick={() => setTela('inicio')} aria-label="Voltar">‹</button>
          : <span className="marca">🦐</span>}
        <div className="titulo">
          <strong>{tela === 'inicio' ? 'Coleta de campo' : tela === 'envios' ? 'Lançamentos' : TELA_NOME[tela]}</strong>
          <small>{operador}{admin ? ' · admin' : gestor ? ' · gestor' : ''}{MODO_DEMO && ' · demonstração'}</small>
        </div>
        <button className={`status ${online ? 'on' : 'off'}`} onClick={() => setTela('envios')}>
          <span className="ponto" />{online ? 'Online' : 'Sem sinal'}
          {pendentes > 0 && <b className="badge">{pendentes}</b>}
        </button>
      </header>

      <main>
        {tela === 'inicio' && <Inicio viveiros={viveiros} irPara={setTela} tratos={cad.config.tratos_por_dia} pendentes={pendentes} gestor={gestor}
          onEscritorio={(p) => { setModo('escritorio'); setPagina(p || 'painel') }} />}
        {tela === 'pesar' && <TelaPesar viveiros={viveiros} racoes={racoes} checagem={cad.config.checagem} onSalvar={salvar} />}
        {tela === 'racao' && <FormRacao viveiros={viveiros} racoes={racoes} tratos={Number(cad.config.tratos_por_dia) || 4} onSalvar={salvar} irCheck={() => setTela('checagem')} />}
        {tela === 'checagem' && <FormChecagem viveiros={viveiros} racoes={racoes} onSalvar={salvar} irTrato={() => setTela('racao')} />}
        {tela === 'insumo' && <FormInsumo viveiros={viveiros} insumos={insumos} onSalvar={salvar} />}
        {tela === 'estoque' && <TelaEstoque produtos={produtos} viveiros={viveiros} gestor={false} onSalvar={salvar} />}
        {tela === 'recebimento' && <div className="form"><FormEntrada produtos={produtos} onSalvar={salvar} /></div>}
        {tela === 'biometria' && <FormBiometria viveiros={viveiros} onSalvar={salvar} />}
        {tela === 'agua' && <FormAgua viveiros={viveiros} params={cad.config.parametros_agua} onSalvar={salvar} />}
        {tela === 'ocorrencia' && <FormOcorrencia viveiros={viveiros} onSalvar={salvar} />}
        {tela === 'envios' && <Envios lanc={lanc} viveiros={viveiros} ciclos={ciclos} produtos={produtos} clientes={clientes} online={online} onSync={sync}
          onExcluir={async (id) => { await excluirLancamento(id); recarregar() }}
          onTrocarOperador={MODO_DEMO ? async () => { await setOperador(''); setOp(null) } : null}
          onResetDemo={async () => { await resetarDemo(); setCad(await carregarCadastro()); recarregar() }} />}
      </main>

      {aviso && <div className={`aviso ${aviso.tipo}`} role="status">{aviso.texto}</div>}
    </div>
  )
}

// ---------- Pesar ração: plano do dia de todos os viveiros, por trato, com a ração da checagem separada ----------
// Só pesagem: o funcionário confere (ou corrige) o peso e dá OK; a pesagem é gravada com quem pesou, dia e hora.
// O trato é lançado depois na tela Ração, que já vem com o peso desta pesagem.
function TelaPesar({ viveiros, racoes, checagem, onSalvar }) {
  const cultivo = viveiros.filter((v) => v.emCultivo)
  const nMax = Math.max(1, ...cultivo.map((v) => v.pesagem?.length || 0))
  // trato sugerido: o primeiro que ainda tem viveiro sem pesagem hoje
  const sugerido = Array.from({ length: nMax }, (_, i) => i + 1).find((t) => cultivo.some((v) => v.pesagem?.some((p) => p.trato === t) && !v.pesado[t])) || 1
  const [trato, setTrato] = useState(sugerido)
  const nomeR = (id) => racoes.find((p) => p.id === id)?.nome || 'ração do plano não definida'
  const linhas = cultivo.map((v) => ({ v, p: v.pesagem?.find((x) => x.trato === trato) || null }))
  const porRacao = {}
  linhas.forEach(({ v, p }) => { if (p) { const k = v.plano.produto_id || ''; porRacao[k] = (porRacao[k] || 0) + p.total } })
  const pct = Number(checagem?.pct ?? 2)
  return (
    <div className="form pesar">
      <fieldset className="campo"><legend>Trato</legend>
        <div className="chips">
          {Array.from({ length: nMax }, (_, i) => i + 1).map((t) => {
            const feitos = cultivo.filter((v) => v.pesado[t]).length
            return <button key={t} type="button" className={trato === t ? 'sel' : ''} onClick={() => setTrato(t)}>{t}º{feitos ? <small> {feitos}✓</small> : null}</button>
          })}
        </div>
      </fieldset>
      {Object.keys(porRacao).length > 0 && (
        <div className="pesar-total">
          <b>Separar para o {trato}º trato</b>
          {Object.entries(porRacao).map(([id, kg]) => <div key={id}><span>{nomeR(id)}</span><strong>{fmt(kg, 1)} kg</strong></div>)}
        </div>
      )}
      {linhas.map(({ v, p }) => <CartaoPesar key={v.id + trato} v={v} p={p} trato={trato} nomeR={nomeR} onSalvar={onSalvar} />)}
      {cultivo.length === 0 && <p className="dica">Nenhum viveiro em cultivo.</p>}
      <p className="dica">Plano do dia definido pelo escritório (kg/dia inclui as bandejas). A checagem ({fmt(pct, pct % 1 ? 1 : 0)}% da ração do dia) sai do {checagem?.trato || 1}º trato.
        O OK grava a pesagem (quem pesou, dia e hora). Depois lance o trato na tela Ração: o peso já vem preenchido.</p>
    </div>
  )
}

function CartaoPesar({ v, p, trato, nomeR, onSalvar }) {
  const feito = v.pesado[trato]
  const [lanco, setLanco] = useState(p ? String(p.lanco).replace('.', ',') : '')
  const [band, setBand] = useState(p?.bandeja > 0 ? String(p.bandeja).replace('.', ',') : '')
  const [refazer, setRefazer] = useState(false)
  const [conf, setConf] = useState(false)
  const kl = num(lanco), kb = p?.bandeja > 0 ? num(band) : 0
  const valido = kl >= 0 && kl != null && !Number.isNaN(kl) && kb != null && !Number.isNaN(kb) && kb >= 0 && kl + kb > 0
  const longe = p && valido && Math.abs(kl + kb - p.total) / p.total > 0.1
  const lancado = v.tratosHoje.includes(trato)
  if (!p) return (
    <div className="pesar-card">
      <div className="pesar-topo"><b>{v.codigo}</b><span>{v.plano ? nomeR(v.plano.produto_id) : 'sem plano'}</span></div>
      <p className="dica esq">{v.plano ? `O plano tem ${v.plano.tratos?.length} tratos.` : 'Sem plano de ração: pergunte ao responsável.'}</p>
    </div>
  )
  const gravar = () => {
    if (longe && !conf) return setConf(true)
    onSalvar('pesagem', { ciclo_id: v.ciclo.id, data: hoje(), hora: agora(), trato, produto_id: v.plano.produto_id || null,
      kg_lanco: kl, kg_bandeja: kb || 0 }, null, 'pesar')
    setRefazer(false); setConf(false)
  }
  return (
    <div className={`pesar-card ${feito && !refazer ? 'pesado' : ''} ${lancado ? 'lancado' : ''}`}>
      <div className="pesar-topo"><b>{v.codigo}</b><span>{nomeR(v.plano.produto_id)}{v.plano.padrao && <em> · padrão</em>}</span></div>
      {feito && !refazer ? (<>
        <div className="pesar-kg">
          <div><span>Lanço pesado</span><strong>{fmt(feito.kg_lanco, 1)}<em>kg</em></strong></div>
          {feito.kg_bandeja > 0 && <div className="band"><span>Bandejas pesadas</span><strong>{fmt(feito.kg_bandeja, 2)}<em>kg</em></strong></div>}
        </div>
        <div className="pesar-acoes">
          <span className="pesar-lancado">✓ Pesado às {feito.hora}{feito.lancado_por ? ` por ${feito.lancado_por}` : ''}{lancado ? ' · trato lançado' : ''}</span>
          {!lancado && <button type="button" onClick={() => setRefazer(true)}>Pesar de novo</button>}
        </div>
      </>) : (<>
        <div className="pesar-kg">
          <label><span>Lanço (plano {fmt(p.lanco, 1)})</span>
            <input inputMode="decimal" value={lanco} onChange={(e) => { setConf(false); setLanco(e.target.value.replace(/[^\d,.]/g, '')) }} aria-label={`Lanço ${v.codigo}`} /></label>
          {p.bandeja > 0 && <label className="band"><span>Bandejas (plano {fmt(p.bandeja, 2)})</span>
            <input inputMode="decimal" value={band} onChange={(e) => { setConf(false); setBand(e.target.value.replace(/[^\d,.]/g, '')) }} aria-label={`Bandejas ${v.codigo}`} /></label>}
        </div>
        {p.bandeja > 0 && <small className="pesar-obs">Pese a checagem separada, para dividir entre as bandejas. Total do trato: {fmt(p.total, 1)} kg.</small>}
        {v.plano.observacao && !v.plano.padrao && <small className="pesar-obs recado">Recado: {v.plano.observacao}</small>}
        {conf && <p className="dica esq aviso-sem-plano">Peso {fmt(kl + kb, 1)} kg diferente do plano ({fmt(p.total, 1)} kg). Toque de novo para gravar mesmo assim.</p>}
        <div className="pesar-acoes">
          <button type="button" className="ok" disabled={!valido} onClick={gravar}>{conf ? 'Confirmar pesagem' : 'OK, pesado'}</button>
          {refazer && <button type="button" onClick={() => setRefazer(false)}>Cancelar</button>}
        </div>
      </>)}
    </div>
  )
}

// escritório: trato a lanço e bandejas no mesmo quadro (no coletor são telas separadas)
function RacaoEscritorio({ viveiros, racoes, tratos, onSalvar }) {
  const [modo, setModo] = useState('trato')
  return modo === 'trato'
    ? <FormRacao viveiros={viveiros} racoes={racoes} tratos={tratos} onSalvar={onSalvar} irCheck={() => setModo('check')} />
    : <FormChecagem viveiros={viveiros} racoes={racoes} onSalvar={onSalvar} irTrato={() => setModo('trato')} />
}

// ------------------------------------------------------------------
function Login() {
  const [email, setEmail] = useState('')
  const [senha, setSenha] = useState('')
  const [erro, setErro] = useState(null)
  const [aguarde, setAguarde] = useState(false)
  const entrar = async () => {
    setAguarde(true); setErro(null)
    const { error } = await supabase.auth.signInWithPassword({ email: emailDoLogin(email), password: senha })
    if (error) setErro(navigator.onLine ? 'Usuário ou senha incorretos (ou acesso desativado).' : 'Sem internet: o primeiro acesso precisa de sinal.')
    setAguarde(false)
  }
  return (
    <div className="entrada">
      <div className="logo">🦐</div>
      <h1>Coleta de campo</h1>
      <p>Entre uma vez com sinal; depois funciona offline.</p>
      <input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Usuário ou e-mail" autoComplete="username"
        autoCapitalize="none" autoCorrect="off" spellCheck={false} />
      <input type="password" value={senha} onChange={(e) => setSenha(e.target.value)} placeholder="Senha" autoComplete="current-password" />
      {erro && <p className="erro-login">{erro}</p>}
      <button className="primario" disabled={aguarde || !email || !senha} onClick={entrar}>{aguarde ? 'Entrando…' : 'Entrar'}</button>
    </div>
  )
}

function Entrada({ onOk }) {
  const [n, setN] = useState('')
  return (
    <div className="entrada">
      <div className="logo">🦐</div>
      <h1>Coleta de campo</h1>
      <p>Quem está lançando neste aparelho?</p>
      <input value={n} onChange={(e) => setN(e.target.value)} placeholder="Seu nome" autoFocus />
      <button className="primario" disabled={n.trim().length < 2} onClick={() => onOk(n.trim())}>Começar</button>
    </div>
  )
}

function Inicio({ viveiros, irPara, tratos, pendentes, gestor, onEscritorio }) {
  return (
    <>
      <div className="acoes">
        <button className="acao pesar largo" onClick={() => irPara('pesar')}><span>📋</span><b>Pesar ração <small>· plano do dia, por trato e checagem</small></b></button>
        <button className="acao racao" onClick={() => irPara('racao')}><span>🍚</span>Ração</button>
        <button className="acao bio" onClick={() => irPara('biometria')}><span>⚖️</span>Biometria</button>
        <button className="acao agua" onClick={() => irPara('agua')}><span>💧</span>Água</button>
        <button className="acao ocor" onClick={() => irPara('ocorrencia')}><span>⚠️</span>Ocorrência</button>
        <button className="acao insumo" onClick={() => irPara('insumo')}><span>🧪</span>Insumos</button>
        <button className="acao estoque" onClick={() => irPara('estoque')}><span>📦</span>Estoque</button>
        <button className="acao receb largo" onClick={() => irPara('recebimento')}><span>📥</span>Recebimento de mercadoria</button>
        {gestor && <button className="acao painel-btn largo" onClick={() => onEscritorio()}><span>🖥️</span>Escritório</button>}
      </div>
      {pendentes > 0 && <button className="faixa" onClick={() => irPara('envios')}>{pendentes} lançamento(s) aguardando envio</button>}
      <h2 className="secao">Viveiros hoje · {dataBR(hoje())}</h2>
      <div className="viveiros">
        {viveiros.map((v) => (
          <div key={v.id} className={`card ${v.ciclo ? '' : 'vazio'} ${v.ciclo && !v.emCultivo ? 'preparo' : ''} ${v.dias > 90 ? 'alerta' : ''}`}>
            <div className="card-topo"><b>{v.codigo}</b>{v.ciclo && <span>{v.emCultivo ? `${v.dias} d de cultivo` : 'preparação'}</span>}</div>
            {v.ciclo && v.emCultivo && <div className="linha"><span>Ciclo</span><b>{v.diasCiclo} dias <small>desde {dataBR(v.ciclo.data_inicio).slice(0, 5)}</small></b></div>}
            {v.ciclo && !v.emCultivo ? (<>
              <div className="linha"><span>Em preparação</span><b>{v.diasCiclo} {v.diasCiclo === 1 ? 'dia' : 'dias'}</b></div>
              <div className="linha"><span>Início</span><b>{dataBR(v.ciclo.data_inicio)}</b></div>
              {gestor ? <button type="button" className="mais" onClick={() => onEscritorio('ciclos')}>Povoar (escritório)</button>
                : <div className="linha"><span>Aguardando povoamento</span></div>}
            </>) : v.ciclo ? (
              <>
                <div className="linha"><span>Peso</span><b>{v.ultimaBio ? `${fmt(v.ultimaBio.peso_medio_g, 2)} g` : '–'}</b></div>
                <div className="linha"><span>Povoado</span><b>{v.pl ? `${mil(v.pl)} PL` : '–'}</b></div>
                <div className="linha"><span>Previsto</span><b>{v.popPrevista != null
                  ? <>{v.biomassaPrevista != null ? `${fmt(v.biomassaPrevista, 0)} kg` : mil(v.popPrevista)} <small>{fmt(v.sobrevEst, 0)}%</small></>
                  : '–'}</b></div>
                {v.uniformidade?.cv != null && (
                  <div className="linha"><span>Uniformidade</span>
                    <b className={v.uniformidade.cv > 30 ? 'cv-ruim' : v.uniformidade.cv <= 20 ? 'cv-boa' : ''}>
                      CV {fmt(v.uniformidade.cv, 0)}% <small>{dataBR(v.uniformidade.data).slice(0, 5)}</small></b></div>
                )}
                <div className="linha"><span>Ração hoje{v.plano?.padrao && <small> · padrão</small>}</span><b>{fmt(v.kgHoje, 0)}{v.plano ? ` / ${fmt(v.plano.kg_dia, 0)}` : ''} kg</b></div>
                {v.plano && <div className="progresso"><i style={{ width: `${Math.min(100, (v.kgHoje / v.plano.kg_dia) * 100)}%` }} /></div>}
                <div className="linha"><span>{v.bandejaAberta ? 'Retirar' : 'Bandejas'}</span>
                  {v.bandejaAberta
                    ? <b className="aguardando">~{somaHora(v.bandejaAberta.hora, 60)}</b>
                    : v.bandejaHoje?.retirada
                      ? <b className={`ck-${v.bandejaHoje.retirada.resultado}`}>{RESULT_CK[v.bandejaHoje.retirada.resultado]}</b>
                      : <b className="pendente">a colocar</b>}</div>
                <div className="tratos">
                  {Array.from({ length: v.plano?.tratos?.length || Number(tratos) || 4 }, (_, i) => (
                    <i key={i} className={v.tratosHoje.includes(i + 1) ? 'feito' : ''}>{i + 1}</i>
                  ))}
                </div>
                {gestor && v.previsoes[0] && <div className="linha"><span>Despesca prev.</span><b className="aguardando">{dataBR(v.previsoes[0].data_prevista).slice(0, 5)} · {fmt(v.previsoes.reduce((s, p) => s + p.biomassa_prev_kg, 0), 0)} kg</b></div>}
                {v.dias > 90 && <div className="tag">Passou de 90 dias</div>}
              </>
            ) : gestor
              ? <button type="button" className="mais" onClick={() => onEscritorio('ciclos')}>Vazio · iniciar ciclo</button>
              : <div className="linha"><span>Vazio</span></div>}
          </div>
        ))}
      </div>
    </>
  )
}

// ---------- Componentes de formulário ----------
// padrão: só viveiros em cultivo; `preparo` inclui os em preparação; `todos` inclui também os vazios
function EscolhaViveiro({ viveiros, valor, onChange, marcados = [], todos = false, preparo = false }) {
  const ativos = todos ? viveiros : viveiros.filter((v) => v.ciclo && (preparo || v.emCultivo))
  return (
    <fieldset className="campo">
      <legend>Viveiro</legend>
      <div className="chips cols4">
        {ativos.map((v) => (
          <button key={v.id} type="button" className={`${valor === v.id ? 'sel' : ''} ${marcados.includes(v.id) ? 'marcado' : ''}`} onClick={() => onChange(v.id)}>{v.codigo}</button>
        ))}
      </div>
    </fieldset>
  )
}
function CampoDataHora({ data, hora, onData, onHora }) {
  return (
    <div className="duas">
      <label className="campo"><span>Data</span>
        <input type="date" value={data} max={hoje()} onChange={(e) => onData(e.target.value)} />
      </label>
      <label className="campo"><span>Hora</span>
        <input type="time" value={hora} onChange={(e) => onHora(e.target.value)} />
      </label>
    </div>
  )
}
function Alternar({ opcoes, valor, onChange }) {
  return (
    <div className="alternar">
      {opcoes.map(([k, r]) => <button key={k} type="button" className={valor === k ? 'sel' : ''} onClick={() => onChange(k)}>{r}</button>)}
    </div>
  )
}
function CampoNum({ rotulo, valor, onChange, sufixo, grande }) {
  return (
    <label className={`campo ${grande ? 'grande' : ''}`}><span>{rotulo}</span>
      <div className="num">
        <input inputMode="decimal" value={valor} onChange={(e) => onChange(e.target.value.replace(/[^\d,.]/g, ''))} placeholder="0" />
        {sufixo && <em>{sufixo}</em>}
      </div>
    </label>
  )
}
function Salvar({ pronto, alertas, onSalvar }) {
  const [confirmar, setConfirmar] = useState(false)
  useEffect(() => setConfirmar(false), [alertas.join('|')])
  return (
    <div className="rodape">
      {alertas.length > 0 && (
        <ul className="alertas">{alertas.map((a) => <li key={a}>{a}</li>)}</ul>
      )}
      <button className="primario" disabled={!pronto}
        onClick={() => (alertas.length && !confirmar ? setConfirmar(true) : onSalvar())}>
        {alertas.length && confirmar ? 'Confirmar e salvar' : 'Salvar'}
      </button>
      {alertas.length > 0 && confirmar && <p className="dica">Confira os valores. Toque de novo para salvar mesmo assim.</p>}
    </div>
  )
}

// ---------- Escolha de produto (ração ou insumo) ----------
// Mostra só o que tem saldo em estoque (o escolhido e o previsto aparecem sempre).
function EscolhaProduto({ rotulo, produtos, valor, onChange, sugerido, todos = false }) {
  const [verTodos, setVerTodos] = useState(todos)
  const lista = verTodos ? produtos : produtos.filter((p) => p.saldo > 0 || p.id === valor || p.id === sugerido)
  const ocultos = produtos.length - lista.length
  return (
    <fieldset className="campo"><legend>{rotulo}</legend>
      <div className="lista-opcoes">
        {lista.map((p) => (
          <button key={p.id} type="button" className={valor === p.id ? 'sel' : ''} onClick={() => onChange(p.id)}>
            <span className="nome-prod">{p.nome}{sugerido === p.id && <em>previsto</em>}</span>
            <small className={`saldo ${p.saldo <= 0 ? 'zerado' : p.estoque_minimo != null && p.saldo < p.estoque_minimo ? 'baixo' : ''}`}>
              {p.saldo <= 0 ? 'sem estoque' : qtdProd(p, p.saldo)}</small>
          </button>
        ))}
        {produtos.length === 0 && <p className="dica esq">Nenhum produto cadastrado. O gestor cadastra em Estoque › Produto.</p>}
        {produtos.length > 0 && lista.length === 0 && <p className="dica esq">Nada em estoque. Peça ao escritório para lançar a entrada.</p>}
        {!todos && ocultos > 0 && <button type="button" className="mais" onClick={() => setVerTodos(true)}>Mostrar {ocultos} sem estoque</button>}
      </div>
    </fieldset>
  )
}
// aviso (não bloqueia) quando o lançamento passa do saldo em estoque
const alertaEstoque = (prod, qtd) => !prod || !(qtd > 0) || qtd <= prod.saldo + 0.001 ? []
  : [`Estoque de ${prod.nome}: ${prod.saldo <= 0 ? 'zerado' : `só ${qtdProd(prod, prod.saldo)}`}. Avise o escritório para lançar a entrada.`]
const nomeProd = (produtos, id) => produtos.find((p) => p.id === id)?.nome || '—'

// ---------- Ração: trato ----------
function FormRacao({ viveiros, racoes, tratos: tratosCfg, onSalvar, irCheck, inicial }) {
  const [vid, setVid] = useState(inicial?.vid ?? null)
  const [data, setData] = useState(hoje())
  const [hora, setHora] = useState(agora())
  const [trato, setTrato] = useState(null)
  const [produto, setProduto] = useState(null)
  const [kg, setKg] = useState('')
  const v = viveiros.find((x) => x.id === vid)
  const plano = v?.plano
  const tratos = plano?.tratos?.length || tratosCfg
  // previsto do lanço = trato do plano menos a ração das bandejas, quando a checagem é neste trato
  const pesou = v?.pesado?.[trato] || null
  const previsto = pesou ? pesou.kg_lanco : v?.pesagem?.find((t) => t.trato === trato)?.lanco ?? plano?.tratos?.find((t) => t.trato === trato)?.kg ?? null
  useEffect(() => {
    if (!v) return
    const prox = Array.from({ length: tratos }, (_, i) => i + 1).find((t) => !v.tratosHoje.includes(t))
    setTrato(inicial?.vid === vid && inicial?.trato ? inicial.trato : prox || null)
    setProduto(plano?.produto_id || v.ultimoProduto || racoes[0]?.id || null)
  }, [vid]) // eslint-disable-line
  useEffect(() => { if (pesou?.produto_id) setProduto(pesou.produto_id) }, [vid, trato]) // eslint-disable-line
  // preenche com o previsto do trato escolhido
  useEffect(() => { if (previsto != null) setKg(String(previsto).replace('.', ',')); else setKg('') }, [vid, trato]) // eslint-disable-line
  const k = num(kg)
  const alertas = []
  if (v && trato && data === hoje() && v.tratosHoje.includes(trato)) alertas.push(`O trato ${trato} do ${v.codigo} já foi lançado hoje.`)
  if (previsto && k > 0 && Math.abs(k - previsto) / previsto > 0.1) alertas.push(`${fmt(k)} kg é diferente do ${pesou ? 'pesado' : 'previsto pelo gestor'} (${fmt(previsto)} kg).`)
  if (plano?.produto_id && produto && produto !== plano.produto_id) alertas.push(`Ração diferente da prevista (${nomeProd(racoes, plano.produto_id)}).`)
  if (!previsto && v && k > 0 && v.racaoRecente.length >= 3) {
    const media = v.racaoRecente.reduce((s, x) => s + x, 0) / v.racaoRecente.length
    if (k > media * 2.5) alertas.push(`${fmt(k)} kg é bem acima da média dos tratos (${fmt(media)} kg).`)
    if (k < media * 0.3) alertas.push(`${fmt(k)} kg é bem abaixo da média dos tratos (${fmt(media)} kg).`)
  }
  if (k > 500) alertas.push('Valor acima de 500 kg por trato.')
  alertas.push(...alertaEstoque(racoes.find((p) => p.id === produto), k))
  return (
    <div className="form">
      <Alternar opcoes={[['trato', 'Trato (lanço)'], ['check', 'Bandejas']]} valor="trato" onChange={(x) => x === 'check' && irCheck()} />
      <EscolhaViveiro viveiros={viveiros} valor={vid} onChange={setVid} />
      {v && (plano ? (
        <div className="previsto">
          <div><span>Previsto hoje</span><b>{fmt(plano.kg_dia, 1)} kg</b></div>
          <div><span>Colocado</span><b>{fmt(v.kgHoje, 1)} kg</b></div>
          <div><span>Falta</span><b>{fmt(Math.max(0, plano.kg_dia - v.kgHoje), 1)} kg</b></div>
          <small>Colocado = lanço {fmt(v.kgLancoHoje, 1)} kg + bandejas {fmt(v.kgBandejaHoje, 2)} kg{v.sobraHoje > 0 ? ` · sobra nas bandejas ${fmt(v.sobraHoje, 2)} kg` : ''}</small>
          <small>{nomeProd(racoes, plano.produto_id)} · {plano.tratos.map((t) => `${t.trato}º ${fmt(t.kg)}`).join(' · ')}</small>
          {plano.observacao && <small className="obs">Gestor: {plano.observacao}</small>}
        </div>
      ) : <p className="dica esq aviso-sem-plano">Sem plano do gestor para este viveiro.</p>)}
      <fieldset className="campo"><legend>Trato</legend>
        <div className="chips">
          {Array.from({ length: tratos }, (_, i) => i + 1).map((t) => (
            <button key={t} type="button" className={`${trato === t ? 'sel' : ''} ${v?.tratosHoje.includes(t) && data === hoje() ? 'feito' : ''}`} onClick={() => setTrato(t)}>{t}º</button>
          ))}
        </div>
      </fieldset>
      <CampoNum rotulo={pesou ? `Ração a lanço (pesado ${fmt(previsto)} kg às ${pesou.hora}${pesou.lancado_por ? ` por ${pesou.lancado_por}` : ''})` : previsto != null ? `Ração a lanço (previsto ${fmt(previsto)} kg)` : 'Ração a lanço'} valor={kg} onChange={setKg} sufixo="kg" grande />
      <EscolhaProduto rotulo="Ração" produtos={racoes} valor={produto} onChange={setProduto} sugerido={plano?.produto_id} />
      <CampoDataHora data={data} hora={hora} onData={setData} onHora={setHora} />
      <Salvar pronto={v && trato && produto && k > 0 && k <= 500 && hora} alertas={alertas}
        onSalvar={() => onSalvar('racao', { ciclo_id: v.ciclo.id, data, hora, trato, produto_id: produto, kg: k })} />
    </div>
  )
}

// ---------- Bandejas: colocação e retirada (podem ser pessoas diferentes) ----------
const classificar = (sobra, colocado) => {
  if (!sobra) return 'zerou'
  if (!colocado) return 'pouca_sobra'
  return sobra / colocado <= 0.2 ? 'pouca_sobra' : 'muita_sobra'
}
function FormChecagem({ viveiros, racoes, onSalvar, irTrato, inicial }) {
  const [produto, setProduto] = useState(null)
  const [vid, setVid] = useState(inicial?.vid ?? null)
  const [data, setData] = useState(hoje())
  const [hora, setHora] = useState(agora())
  const [colocado, setColocado] = useState('')
  const [sobra, setSobra] = useState('')
  const [manual, setManual] = useState(false)       // colocação não aparece no aparelho
  const [horaCol, setHoraCol] = useState('')
  const v = viveiros.find((x) => x.id === vid)
  const aberta = v?.bandejaAberta
  const modo = !v ? null : aberta ? 'retirada' : manual ? 'ambas' : 'colocacao'
  useEffect(() => {
    setManual(false); setSobra(''); setHora(agora()); setHoraCol('')
    // previsto das bandejas pela tela Pesar ração (% do kg/dia); senão, o da última colocação
    const pz = Object.values(v?.pesado || {}).find((x) => x.kg_bandeja > 0)
    const prev = pz ? pz.kg_bandeja : v?.pesagem?.find((t) => t.bandeja > 0)?.bandeja
    if (prev) setColocado(String(prev).replace('.', ','))
    else if (v?.ultimaColocacao?.kg_bandejas) setColocado(String(v.ultimaColocacao.kg_bandejas).replace('.', ','))
    setProduto(v?.plano?.produto_id || v?.ultimoProduto || racoes[0]?.id || null)
  }, [vid]) // eslint-disable-line

  const c = aberta ? aberta.kg_bandejas : num(colocado)
  const s = num(sobra)
  const validoC = c > 0, validoS = s != null && !Number.isNaN(s) && s >= 0
  const resultado = validoC && validoS ? classificar(s, c) : null
  const inicio = aberta ? { data: aberta.data, hora: aberta.hora } : manual && horaCol ? { data, hora: horaCol } : null
  const intervalo = inicio && hora ? Math.round((new Date(`${data}T${hora}:00`) - new Date(`${inicio.data}T${inicio.hora}:00`)) / 60000) : null

  const alertas = []
  if (modo === 'colocacao' && v.bandejaHoje && data === hoje()) alertas.push(`O ${v.codigo} já teve bandejas colocadas hoje às ${v.bandejaHoje.hora}.`)
  if (modo === 'colocacao' || modo === 'ambas') alertas.push(...alertaEstoque(racoes.find((p) => p.id === produto), c))
  // 11/12/2026: colocação de 1.700 kg (era 1,7) — bandejas levam poucos % da ração do dia
  if ((modo === 'colocacao' || modo === 'ambas') && validoC && v?.plano?.kg_dia > 0 && c > v.plano.kg_dia * 0.2)
    alertas.push(`${fmt(c, 2)} kg nas bandejas é muito para um plano de ${fmt(v.plano.kg_dia)} kg/dia — confira a vírgula.`)
  if (modo !== 'colocacao') {
    if (validoC && validoS && s > c) alertas.push(`Sobra (${fmt(s, 2)} kg) maior que o colocado (${fmt(c, 2)} kg): impossível — confira a vírgula (ex.: 0,85).`)
    if (intervalo != null && intervalo < 0) alertas.push('A hora da retirada está antes da colocação.')
    else if (intervalo != null && intervalo < 40) alertas.push(`Só ${duracao(intervalo)} desde a colocação — o normal é cerca de 1 hora.`)
    else if (intervalo != null && intervalo > 180) alertas.push(`${duracao(intervalo)} desde a colocação — bem mais que 1 hora.`)
    if (resultado === 'muita_sobra' && s <= c) alertas.push('Sobra acima de 20% do colocado: avisar o responsável para reduzir a ração.')
    if (resultado === 'zerou') alertas.push('Bandejas zeradas: avisar o responsável, pode ser hora de aumentar a ração.')
  }

  const salvar = () => {
    if (modo === 'colocacao') return onSalvar('colocacao', { ciclo_id: v.ciclo.id, data, hora, kg_bandejas: c, produto_id: produto })
    if (modo === 'retirada') return onSalvar('retirada', { colocacao_id: aberta.id, ciclo_id: v.ciclo.id, data, hora, sobra_kg: s, resultado })
    const idCol = uuid()
    return onSalvar('retirada', null, [
      { tipo: 'colocacao', id: idCol, dados: { ciclo_id: v.ciclo.id, data, hora: horaCol, kg_bandejas: c, produto_id: produto } },
      { tipo: 'retirada', dados: { colocacao_id: idCol, ciclo_id: v.ciclo.id, data, hora, sobra_kg: s, resultado } },
    ])
  }
  const pronto = v && hora && validoC && (modo === 'colocacao' || (validoS && s <= c && (modo !== 'ambas' || horaCol)))

  return (
    <div className="form">
      <Alternar opcoes={[['trato', 'Trato (lanço)'], ['check', 'Bandejas']]} valor="check" onChange={(x) => x === 'trato' && irTrato()} />
      <EscolhaViveiro viveiros={viveiros} valor={vid} onChange={setVid} marcados={viveiros.filter((x) => x.bandejaAberta).map((x) => x.id)} />
      {!v && <p className="dica esq">Viveiros com • têm bandejas colocadas aguardando retirada.</p>}

      {modo === 'colocacao' && (<>
        <div className="etapa"><b>1 · Colocação</b><span>Ração de teste colocada nas bandejas</span></div>
        <CampoNum rotulo="Ração colocada nas bandejas" valor={colocado} onChange={setColocado} sufixo="kg" grande />
        <EscolhaProduto rotulo="Ração" produtos={racoes} valor={produto} onChange={setProduto} sugerido={v.plano?.produto_id} />
        <CampoDataHora data={data} hora={hora} onData={setData} onHora={setHora} />
        {hora && <p className="dica esq">Retirada prevista por volta de <b>{somaHora(hora, 60)}</b>.</p>}
        <button type="button" className="mais" onClick={() => setManual(true)}>Já foi colocado e não aparece aqui? Lançar colocação e retirada juntas</button>
      </>)}

      {modo === 'retirada' && (
        <div className="etapa aberta"><b>2 · Retirada</b>
          <span>Colocado {fmt(aberta.kg_bandejas, 2)} kg às {aberta.hora}{aberta.data !== hoje() ? ` de ${dataBR(aberta.data)}` : ''}{aberta.lancado_por ? ` por ${aberta.lancado_por}` : ''}</span>
          <small>há {duracao(Math.max(0, minDesde(aberta.data, aberta.hora)))}</small>
        </div>
      )}
      {modo === 'ambas' && (<>
        <div className="etapa"><b>Colocação + retirada</b><span>Use só quando a colocação não foi lançada ou não chegou neste aparelho.</span></div>
        <div className="duas">
          <CampoNum rotulo="Colocado nas bandejas" valor={colocado} onChange={setColocado} sufixo="kg" />
          <label className="campo"><span>Hora da colocação</span>
            <input type="time" value={horaCol} onChange={(e) => setHoraCol(e.target.value)} /></label>
        </div>
      </>)}
      {(modo === 'retirada' || modo === 'ambas') && (<>
        <CampoNum rotulo="Sobra pesada — soma de todas as bandejas" valor={sobra} onChange={setSobra} sufixo="kg" grande />
        <button type="button" className="mais" onClick={() => setSobra('0')}>Bandejas zeradas (0 kg)</button>
        {resultado && (
          <div className={`resultado ck-${resultado}`}>
            <span>{RESULT_CK[resultado]}</span>
            <b>{fmt(c > 0 ? (Math.max(0, c - s) / c) * 100 : 0, 0)}%</b>
            <small>consumido · sobra de {fmt(s, 2)} kg de {fmt(c, 2)} kg{intervalo != null && intervalo >= 0 ? ` em ${duracao(intervalo)}` : ''}</small>
          </div>
        )}
        <label className="campo"><span>{modo === 'ambas' ? 'Data e hora da retirada' : 'Hora da retirada'}</span></label>
        <CampoDataHora data={data} hora={hora} onData={setData} onHora={setHora} />
      </>)}
      {v && <Salvar pronto={pronto} alertas={alertas} onSalvar={salvar} />}
    </div>
  )
}

// ---------- Biometria (simples ou por tamanho) ----------
function FormBiometria({ viveiros, onSalvar }) {
  const [vid, setVid] = useState(null)
  const [data, setData] = useState(hoje())
  const [hora, setHora] = useState(agora())
  const [modo, setModo] = useState('simples')
  const [n, setN] = useState('100')
  const [total, setTotal] = useState('')
  const [classes, setClasses] = useState([]) // [{g, qtd:''}]
  const v = viveiros.find((x) => x.id === vid)

  // monta as classes em torno do último peso (±4 g)
  useEffect(() => {
    const base = Math.max(1, Math.round(v?.ultimaBio?.peso_medio_g || 6))
    const ini = Math.max(1, base - 4)
    setClasses(Array.from({ length: 9 }, (_, i) => ({ g: ini + i, qtd: '' })))
  }, [vid]) // eslint-disable-line
  const addClasse = (lado) => setClasses((cs) => {
    if (!cs.length) return [{ g: 1, qtd: '' }]
    if (lado === 'menor') return cs[0].g > 1 ? [{ g: cs[0].g - 1, qtd: '' }, ...cs] : cs
    return [...cs, { g: cs[cs.length - 1].g + 1, qtd: '' }]
  })

  let nn, tt, medio = null, cv = null
  if (modo === 'simples') {
    nn = num(n); tt = num(total); medio = nn > 0 && tt > 0 ? tt / nn : null
  } else {
    const cl = classes.map((c) => ({ g: c.g, qtd: num(c.qtd) || 0 })).filter((c) => c.qtd > 0)
    nn = cl.reduce((s, c) => s + c.qtd, 0); tt = cl.reduce((s, c) => s + c.g * c.qtd, 0)
    if (nn > 0) {
      medio = tt / nn
      const varc = cl.reduce((s, c) => s + c.qtd * (c.g - medio) ** 2, 0) / nn
      cv = medio ? (Math.sqrt(varc) / medio) * 100 : null
    }
  }
  const maxQtd = Math.max(1, ...classes.map((c) => num(c.qtd) || 0))
  const alertas = []
  if (nn > 0 && nn < 30) alertas.push('Amostra pequena: o ideal é pesar pelo menos 30 camarões.')
  if (modo === 'simples' && v?.ultimaBio && medio) {
    const ant = v.ultimaBio.peso_medio_g
    const dias = Math.max(1, diasEntre(v.ultimaBio.data, data))
    if (medio < ant * 0.95) alertas.push(`Peso menor que a última biometria (${fmt(ant, 2)} g em ${dataBR(v.ultimaBio.data)}).`)
    const semanal = ((medio - ant) / dias) * 7
    if (semanal > 3) alertas.push(`Ganho de ${fmt(semanal, 2)} g/semana parece alto demais.`)
  }
  if (medio && medio > 45) alertas.push('Peso médio acima de 45 g — confira se o peso está em gramas.')
  if (cv != null && cv > 30) alertas.push(`Lote desuniforme (CV ${fmt(cv, 0)}%).`)

  const dados = () => modo === 'simples'
    ? { ciclo_id: v.ciclo.id, data, hora, tipo: 'simples', n_amostra: nn, peso_total_g: tt }
    : { ciclo_id: v.ciclo.id, data, hora, tipo: 'classes', n_amostra: nn, peso_total_g: tt,
        classes: classes.map((c) => ({ g: c.g, qtd: num(c.qtd) || 0 })).filter((c) => c.qtd > 0) }

  return (
    <div className="form">
      <EscolhaViveiro viveiros={viveiros} valor={vid} onChange={setVid} />
      <Alternar opcoes={[['simples', 'Peso total'], ['classes', 'Por tamanho']]} valor={modo} onChange={setModo} />
      {modo === 'simples' ? (
        <div className="duas">
          <CampoNum rotulo="Camarões pesados" valor={n} onChange={setN} sufixo="un" />
          <CampoNum rotulo="Peso total" valor={total} onChange={setTotal} sufixo="g" />
        </div>
      ) : (
        <fieldset className="campo"><legend>Quantidade em cada tamanho</legend>
          <button type="button" className="mais" onClick={() => addClasse('menor')}>+ tamanho menor</button>
          <div className="classes">
            {classes.map((c, i) => {
              const q = num(c.qtd) || 0
              return (
                <label key={c.g} className="classe">
                  <span className="g">{c.g} g</span>
                  <div className="barra"><i style={{ width: `${(q / maxQtd) * 100}%` }} /></div>
                  <input inputMode="numeric" value={c.qtd} placeholder="0"
                    onChange={(e) => { const val = e.target.value.replace(/\D/g, ''); setClasses((cs) => cs.map((x, j) => (j === i ? { ...x, qtd: val } : x))) }} />
                </label>
              )
            })}
          </div>
          <button type="button" className="mais" onClick={() => addClasse('maior')}>+ tamanho maior</button>
        </fieldset>
      )}
      <div className="resultado">
        <span>{modo === 'classes' ? 'Média da amostra' : 'Peso médio'}</span><b>{medio ? `${fmt(medio, 2)} g` : '–'}</b>
        {modo === 'classes' && <small className="info">Só para ver a distribuição — o peso do viveiro é a biometria por peso total.</small>}
        {modo === 'classes' && nn > 0 && <small>{nn} camarões · uniformidade: CV {fmt(cv, 0)}%</small>}
        {v?.ultimaBio && <small>Anterior: {fmt(v.ultimaBio.peso_medio_g, 2)} g em {dataBR(v.ultimaBio.data)}</small>}
      </div>
      <CampoDataHora data={data} hora={hora} onData={setData} onHora={setHora} />
      <Salvar pronto={v && nn > 0 && tt > 0 && hora} alertas={alertas} onSalvar={() => onSalvar('biometria', dados())} />
    </div>
  )
}

// ---------- Água ----------
function FormAgua({ viveiros, params, onSalvar }) {
  const lista = (params?.length ? params : Object.keys(PARAMS)).filter((p) => PARAMS[p])
  const [vid, setVid] = useState(null)
  const [data, setData] = useState(hoje())
  const [hora, setHora] = useState(agora())
  const [val, setVal] = useState({})
  const v = viveiros.find((x) => x.id === vid)
  const nums = Object.fromEntries(lista.map((p) => [p, num(val[p])]))
  const preenchidos = lista.filter((p) => nums[p] != null)
  const invalidos = preenchidos.filter((p) => Number.isNaN(nums[p]) || nums[p] < PARAMS[p].min || nums[p] > PARAMS[p].max)
  const alertas = []
  if (nums.od != null && nums.od < 3) alertas.push(`Oxigênio baixo (${fmt(nums.od)} mg/L): avisar o responsável e ligar aeração.`)
  if (nums.ph != null && (nums.ph < 7 || nums.ph > 9.5)) alertas.push(`pH ${fmt(nums.ph)} fora da faixa 7,0–9,5.`)
  if (nums.temperatura != null && nums.temperatura > 33) alertas.push(`Temperatura alta (${fmt(nums.temperatura)} °C).`)
  invalidos.forEach((p) => alertas.push(`${PARAMS[p].rotulo}: valor fora do possível.`))
  return (
    <div className="form">
      <EscolhaViveiro viveiros={viveiros} valor={vid} onChange={setVid} preparo />
      <div className="duas">
        {lista.map((p) => (
          <CampoNum key={p} rotulo={PARAMS[p].rotulo} valor={val[p] || ''} onChange={(x) => setVal({ ...val, [p]: x })} />
        ))}
      </div>
      <CampoDataHora data={data} hora={hora} onData={setData} onHora={setHora} />
      <Salvar pronto={v && hora && preenchidos.length > 0 && invalidos.length === 0} alertas={alertas}
        onSalvar={() => onSalvar('agua', { ciclo_id: v.ciclo.id, data, hora, ...Object.fromEntries(preenchidos.map((p) => [p, nums[p]])) })} />
    </div>
  )
}

// ---------- Ocorrência ----------
function FormOcorrencia({ viveiros, onSalvar }) {
  const [vid, setVid] = useState(null)
  const [data, setData] = useState(hoje())
  const [hora, setHora] = useState(agora())
  const [tipo, setTipo] = useState('mortalidade')
  const [qtd, setQtd] = useState('')
  const [desc, setDesc] = useState('')
  const v = viveiros.find((x) => x.id === vid)
  const q = num(qtd)
  const pronto = v && hora && (tipo === 'mortalidade' ? q > 0 : desc.trim().length > 2)
  return (
    <div className="form">
      <EscolhaViveiro viveiros={viveiros} valor={vid} onChange={setVid} preparo />
      <fieldset className="campo"><legend>Tipo</legend>
        <div className="chips cols2">
          {Object.entries(TIPOS_OC).map(([k, r]) => (
            <button key={k} type="button" className={tipo === k ? 'sel' : ''} onClick={() => setTipo(k)}>{r}</button>
          ))}
        </div>
      </fieldset>
      {tipo === 'mortalidade' && <CampoNum rotulo="Camarões mortos (estimativa)" valor={qtd} onChange={setQtd} sufixo="un" grande />}
      <label className="campo"><span>Observação</span>
        <textarea rows={3} value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="O que foi visto" />
      </label>
      <CampoDataHora data={data} hora={hora} onData={setData} onHora={setHora} />
      <Salvar pronto={pronto} alertas={[]}
        onSalvar={() => onSalvar('ocorrencia', { ciclo_id: v.ciclo.id, data, hora, tipo, quantidade: tipo === 'mortalidade' ? q : null, descricao: desc.trim() || null })} />
    </div>
  )
}

// ---------- Insumos (fertilizante, calcário, probiótico...) ----------
function FormInsumo({ viveiros, insumos, onSalvar }) {
  const [vid, setVid] = useState(null)
  const [data, setData] = useState(hoje())
  const [hora, setHora] = useState(agora())
  const [cat, setCat] = useState(null)
  const [produto, setProduto] = useState(null)
  const [qtd, setQtd] = useState('')
  const [obs, setObs] = useState('')
  const v = viveiros.find((x) => x.id === vid)
  const cats = Object.keys(CAT_INSUMO).filter((c) => insumos.some((p) => p.categoria === c))
  const lista = insumos.filter((p) => !cat || p.categoria === cat)
  const prod = insumos.find((p) => p.id === produto)
  const q = num(qtd)
  return (
    <div className="form">
      <EscolhaViveiro viveiros={viveiros} valor={vid} onChange={setVid} preparo />
      <fieldset className="campo"><legend>Tipo</legend>
        <div className="chips cols2">
          {cats.map((c) => <button key={c} type="button" className={cat === c ? 'sel' : ''} onClick={() => { setCat(c); setProduto(null) }}>{CAT_INSUMO[c]}</button>)}
        </div>
      </fieldset>
      {cat && <EscolhaProduto rotulo="Produto" produtos={lista} valor={produto} onChange={setProduto} />}
      {prod && <CampoNum rotulo="Quantidade aplicada" valor={qtd} onChange={setQtd} sufixo={prod.unidade} grande />}
      <label className="campo"><span>Observação</span>
        <textarea rows={2} value={obs} onChange={(e) => setObs(e.target.value)} placeholder="Opcional" />
      </label>
      <CampoDataHora data={data} hora={hora} onData={setData} onHora={setHora} />
      <Salvar pronto={v && prod && q > 0 && hora} alertas={alertaEstoque(prod, q)}
        onSalvar={() => onSalvar('insumo', { ciclo_id: v.ciclo.id, data, hora, produto_id: produto, quantidade: q, observacao: obs.trim() || null })} />
    </div>
  )
}

// ---------- Plano de ração (gestor) ----------
function FormPlano({ viveiros, racoes, tratosPadrao, onSalvar, vidInicial = null }) {
  const [vid, setVid] = useState(vidInicial)
  const [inicio, setInicio] = useState(hoje())
  const [produto, setProduto] = useState(null)
  const [kgDia, setKgDia] = useState('')
  const [nTratos, setNTratos] = useState(tratosPadrao)
  const [dist, setDist] = useState([]) // kg por trato (texto)
  const [manual, setManual] = useState(false)
  const [obs, setObs] = useState('')
  const [sobrev, setSobrev] = useState('')
  const v = viveiros.find((x) => x.id === vid)
  const atual = v?.plano
  useEffect(() => {
    if (!v) return
    setProduto(atual?.produto_id || v.ultimoProduto || racoes[0]?.id || null)
    setKgDia(atual ? String(atual.kg_dia).replace('.', ',') : '')
    setNTratos(atual?.tratos?.length || tratosPadrao)
    setManual(false); setObs('')
    const sv0 = atual?.sobrevivencia_est ?? v.sobrevEst
    setSobrev(sv0 != null ? String(sv0).replace('.', ',') : '')
  }, [vid]) // eslint-disable-line
  const kd = num(kgDia)
  // divisão igual entre os tratos, a não ser que o gestor edite à mão
  useEffect(() => {
    if (manual) return
    const each = kd > 0 ? Math.round((kd / nTratos) * 10) / 10 : ''
    setDist(Array.from({ length: nTratos }, () => (each === '' ? '' : String(each).replace('.', ','))))
  }, [kgDia, nTratos, manual]) // eslint-disable-line
  const somaDist = dist.reduce((s, x) => s + (num(x) || 0), 0)
  const ajustar = (pct) => { if (atual) { setManual(false); setKgDia(String(Math.round(atual.kg_dia * (1 + pct / 100) * 10) / 10).replace('.', ',')) } }
  const alertas = []
  if (kd > 0 && manual && Math.abs(somaDist - kd) > 0.05) alertas.push(`A soma dos tratos (${fmt(somaDist)} kg) é diferente do total do dia (${fmt(kd)} kg).`)
  if (atual && kd > 0 && Math.abs(kd - atual.kg_dia) / atual.kg_dia > 0.3) alertas.push(`Mudança de ${fmt(((kd - atual.kg_dia) / atual.kg_dia) * 100, 0)}% em relação ao plano atual.`)
  const ck = v?.bandejaHoje?.retirada || v?.bandejaOntem?.retirada
  const sv = num(sobrev)
  const svOk = sv == null || (sv > 0 && sv <= 100)
  const popEst = v && sv > 0 && v.pl ? Math.max(0, v.pl * sv / 100 - v.popDespescada) : null
  const bioEst = popEst != null && v.ultimaBio ? popEst * v.ultimaBio.peso_medio_g / 1000 : null
  if (sv > 100) alertas.push('Sobrevivência não pode passar de 100%.')
  else if (sv > 0 && sv < 20) alertas.push(`Sobrevivência estimada de ${fmt(sv, 0)}% é muito baixa — confira.`)
  const racaoSel = racoes.find((p) => p.id === produto)
  // quantos dias o estoque dessa ração dura com os planos atuais (este viveiro com o novo kg/dia)
  const usoDia = viveiros.filter((x) => x.id !== vid && x.plano?.produto_id === produto).reduce((s, x) => s + x.plano.kg_dia, 0) + (kd > 0 ? kd : 0)
  if (racaoSel && racaoSel.saldo <= 0) alertas.push(`${racaoSel.nome} está sem estoque.`)
  return (
    <div className="form">
      <EscolhaViveiro viveiros={viveiros} valor={vid} onChange={setVid} />
      {v && (
        <div className="contexto">
          <div><span>Cultivo</span><b>{v.dias} dias</b></div>
          <div><span>Peso</span><b>{v.ultimaBio ? `${fmt(v.ultimaBio.peso_medio_g, 2)} g` : '–'}</b></div>
          <div><span>Plano atual</span><b>{atual ? `${fmt(atual.kg_dia)} kg/dia` : '—'}</b></div>
          <div><span>Povoado</span><b>{v.pl ? mil(v.pl) : '—'}</b></div>
          <div><span>Colocado ontem</span><b>{fmt(v.racaoOntem)} kg</b></div>
          <div><span>Colocado hoje</span><b>{fmt(v.kgHoje)} kg</b></div>
          <div><span>Bandejas</span><b className={ck ? `ck-${ck.resultado}` : ''}>{ck ? `${RESULT_CK[ck.resultado]}${v.bandejaHoje?.retirada ? ' (hoje)' : ' (ontem)'}` : '—'}</b></div>
          {v.planoFuturo && <small>Já existe plano a partir de {dataBR(v.planoFuturo.data_inicio)}: {fmt(v.planoFuturo.kg_dia)} kg/dia</small>}
        </div>
      )}
      {v && (<>
        <CampoNum rotulo="Sobrevivência estimada" valor={sobrev} onChange={setSobrev} sufixo="%" />
        {bioEst != null && (
          <div className="resultado"><span>Biomassa estimada</span><b>{fmt(bioEst, 0)} kg</b>
            <small>{mil(popEst)} camarões × {fmt(v.ultimaBio.peso_medio_g, 2)} g{kd > 0 && bioEst > 0 ? ` · ração do dia = ${fmt((kd / bioEst) * 100, 1)}% da biomassa` : ''}</small></div>
        )}
        {v.pl > 0 && sv > 0 && !v.ultimaBio && <p className="dica esq">Sem biometria por peso total: a biomassa aparece depois da primeira.</p>}
        <CampoNum rotulo="Ração prevista por dia" valor={kgDia} onChange={(x) => { setManual(false); setKgDia(x) }} sufixo="kg" grande />
        {atual && (
          <div className="ajustes">
            {[-10, -5, 5, 10].map((p) => <button key={p} type="button" onClick={() => ajustar(p)}>{p > 0 ? '+' : ''}{p}%</button>)}
          </div>
        )}
        <fieldset className="campo"><legend>Tratos por dia</legend>
          <div className="chips">
            {[2, 3, 4, 5, 6].map((n) => <button key={n} type="button" className={nTratos === n ? 'sel' : ''} onClick={() => { setManual(false); setNTratos(n) }}>{n}</button>)}
          </div>
        </fieldset>
        <fieldset className="campo"><legend>Divisão por trato {manual ? '(editada)' : '(igual)'}</legend>
          <div className="dist">
            {dist.map((x, i) => (
              <label key={i}><span>{i + 1}º</span>
                <input inputMode="decimal" value={x} onChange={(e) => { setManual(true); const val = e.target.value.replace(/[^\d,.]/g, ''); setDist((d) => d.map((y, j) => (j === i ? val : y))) }} />
              </label>
            ))}
          </div>
          {manual && <small className="info">Soma: {fmt(somaDist)} kg</small>}
        </fieldset>
        <EscolhaProduto rotulo="Ração" produtos={racoes} valor={produto} onChange={setProduto} />
        {racaoSel && racaoSel.saldo > 0 && usoDia > 0 && (
          <p className="dica esq">Estoque de {racaoSel.nome}: {fq(racaoSel.saldo)} kg — dá para ~{fmt(racaoSel.saldo / usoDia, 0)} dias com os planos atuais.</p>
        )}
        <label className="campo"><span>Vale a partir de</span>
          <input type="date" value={inicio} min={hoje()} onChange={(e) => setInicio(e.target.value)} /></label>
        <label className="campo"><span>Recado para o arraçoador</span>
          <textarea rows={2} value={obs} onChange={(e) => setObs(e.target.value)} placeholder="Opcional" /></label>
      </>)}
      {v && <Salvar pronto={v && kd > 0 && produto && svOk && !Number.isNaN(sv) && dist.every((x) => num(x) > 0)} alertas={alertas}
        onSalvar={() => onSalvar('plano', {
          ciclo_id: v.ciclo.id, data_inicio: inicio, produto_id: produto, kg_dia: manual ? Math.round(somaDist * 100) / 100 : kd,
          sobrevivencia_est: sv > 0 ? sv : null,
          tratos: dist.map((x, i) => ({ trato: i + 1, kg: num(x) })), observacao: obs.trim() || null,
        })} />}
    </div>
  )
}

// ---------- Lançamentos / envio ----------
function Envios({ lanc, viveiros, ciclos, produtos, clientes, online, onSync, onExcluir, onTrocarOperador, onResetDemo }) {
  const [enviando, setEnviando] = useState(false)
  const [senhaAberta, setSenhaAberta] = useState(false)
  const nomeViveiro = (cid) => viveiros.find((v) => v.id === ciclos.find((c) => c.id === cid)?.viveiro_id)?.codigo || '?'
  const resumo = (l) => {
    const d = l.dados
    if (l.tipo === 'estoque') { const pr = produtos.find((x) => x.id === d.produto_id); return `${d.tipo === 'entrada' ? 'recebimento' : 'ajuste'} ${d.quantidade > 0 ? '+' : '−'}${qtdProd(pr, Math.abs(d.quantidade))}${d.documento ? ` · ${d.documento}` : ''}${d.foto_b64 ? ` · ${d.foto_path?.endsWith('.pdf') ? '📄 PDF' : '📷 foto'} aguardando envio` : d.foto_enviada ? (d.foto_path?.endsWith('.pdf') ? ' · 📄' : ' · 📷') : ''}` }
    if (l.tipo === 'cliente') return d.telefone || 'pré-cadastro'
    if (l.tipo === 'previsao') return d.status === 'cancelada' ? 'cancelada' : `${dataBR(d.data_prevista)} · ${fmt(d.biomassa_prev_kg, 0)} kg · ${fmt(d.peso_medio_prev_g, 1)} g${d.cliente_id ? ` · ${clientes.find((c) => c.id === d.cliente_id)?.nome || ''}` : ''}`
    if (l.tipo === 'ciclo') return `início ${dataBR(d.data_inicio)} · em preparação`
    if (l.tipo === 'povoamento') return `${mil(d.pl_quantidade)} PL${d.estagio ? ` ${d.estagio}` : ''}${d.fornecedor ? ` · ${d.fornecedor}` : ''}`
    if (l.tipo === 'despesca') return d.tipo === 'perda_total' ? `perda total · ${d.observacao}` : `${d.tipo} · ${fmt(d.biomassa_kg, 0)} kg · ${fmt(d.peso_medio_g, 1)} g`
    if (l.tipo === 'produto') return `${CAT_PRODUTO[d.categoria]} · ${d.unidade}`
    if (l.tipo === 'racao') return `${d.trato}º trato · ${fmt(d.kg)} kg · ${nomeProd(produtos, d.produto_id)}`
    if (l.tipo === 'sobrevivencia') return `sobrevivência estimada ${fmt(d.pct, 1)}%${d.origem ? ` (${d.origem})` : ''}`
    if (l.tipo === 'pesagem') return `${d.trato}º trato pesado · lanço ${fmt(d.kg_lanco)} kg${d.kg_bandeja ? ` + bandejas ${fmt(d.kg_bandeja, 2)} kg` : ''}`
    if (l.tipo === 'plano') return `${fmt(d.kg_dia)} kg/dia em ${d.tratos.length} tratos · a partir de ${dataBR(d.data_inicio)}`
    if (l.tipo === 'insumo') { const pr = produtos.find((x) => x.id === d.produto_id); return `${pr?.nome || '—'} · ${fmt(d.quantidade)} ${pr?.unidade || ''}` }
    if (l.tipo === 'colocacao') return `colocou ${fmt(d.kg_bandejas, 2)} kg nas bandejas`
    if (l.tipo === 'retirada') return `sobra ${fmt(d.sobra_kg, 2)} kg · ${RESULT_CK[d.resultado]}`
    if (l.tipo === 'biometria') return `${d.tipo === 'classes' ? 'por tamanho · ' : ''}${d.n_amostra} un · ${fmt(d.peso_total_g / d.n_amostra, 2)} g`
    if (l.tipo === 'agua') return Object.keys(PARAMS).filter((p) => d[p] != null).map((p) => `${p === 'temperatura' ? 'T' : p === 'transparencia' ? 'Transp' : p === 'ph' ? 'pH' : p === 'od' ? 'OD' : 'Sal'} ${fmt(d[p])}`).join(' · ')
    return `${TIPOS_OC[d.tipo]}${d.quantidade ? ` · ${d.quantidade} un` : ''}`
  }
  const pend = lanc.filter((l) => !l.sincronizado).length
  return (
    <div className="form">
      <div className="resultado">
        <span>{pend ? `${pend} aguardando envio` : 'Tudo enviado'}</span>
        <button className="primario" disabled={!online || !pend || enviando}
          onClick={async () => { setEnviando(true); await onSync(); setEnviando(false) }}>
          {enviando ? 'Enviando…' : online ? 'Enviar agora' : 'Sem sinal'}
        </button>
      </div>
      <ul className="historico">
        {lanc.length === 0 && <li className="vazio">Nenhum lançamento ainda.</li>}
        {lanc.map((l) => (
          <li key={l.id}>
            <span className={`ic ${l.tipo}`}>{{ cliente: '👤', pesagem: '📋', sobrevivencia: '📈', previsao: '📅', ciclo: '🔄', povoamento: '🦐', despesca: '🧺', estoque: '📦', produto: '🏷️', plano: '📋', insumo: '🧪', racao: '🍚', colocacao: '⬇️', retirada: '⬆️', biometria: '⚖️', agua: '💧', ocorrencia: '⚠️' }[l.tipo]}</span>
            <div><b>{l.tipo === 'cliente' ? `Novo cliente · ${l.dados.nome}` : l.tipo === 'previsao' ? `${nomeViveiro(l.dados.ciclo_id)} · Previsão de despesca` : l.tipo === 'produto' ? `Novo produto · ${l.dados.nome}` : l.tipo === 'estoque' ? `Estoque · ${nomeProd(produtos, l.dados.produto_id)}` : l.tipo === 'ciclo' ? `${viveiros.find((v) => v.id === l.dados.viveiro_id)?.codigo || '?'} · Início de ciclo` : `${nomeViveiro(l.dados.ciclo_id)} · ${TELA_NOME[l.tipo]}`}</b>
              <small>{l.tipo === 'ciclo' ? resumo(l) : <>{l.dados.data ? `${dataBR(l.dados.data)}${l.dados.hora ? ` ${l.dados.hora}` : ''}` : `definido ${dataBR(l.criado_em.slice(0, 10))}`} · {resumo(l)}</>}</small>
              {!l.sincronizado && l.erro && <small className="erro-envio">⚠️ Não enviado: {l.erro}</small>}</div>
            {l.sincronizado ? <em className="ok">✓</em>
              : <button className="excluir" onClick={() => onExcluir(l.id)} aria-label="Excluir">Excluir</button>}
          </li>
        ))}
      </ul>
      <p className="dica">Depois de enviado, a correção é feita no escritório.</p>
      <p className="dica">Versão do app: {__VERSAO__}</p>
      <div className="links">
        {onTrocarOperador && <button onClick={onTrocarOperador}>Trocar usuário</button>}
        {!MODO_DEMO && <button onClick={() => setSenhaAberta((x) => !x)}>Trocar senha</button>}
        {!MODO_DEMO && <button onClick={() => { if (pend === 0 || window.confirm(`Há ${pend} lançamento(s) não enviado(s). Eles ficam neste aparelho e serão enviados no próximo login. Sair mesmo assim?`)) sair() }}>Sair</button>}
        {MODO_DEMO && <button onClick={onResetDemo}>Zerar demonstração</button>}
      </div>
      {senhaAberta && <TrocarSenha online={online} onFim={() => setSenhaAberta(false)} />}
    </div>
  )
}

// ---------- Estoque: saldo (todos) · entrada, contagem e produto (gestor) ----------
// semSaldo: no escritório o saldo já aparece na tabela ao lado; aqui ficam só os lançamentos do gestor
function TelaEstoque({ produtos, viveiros, gestor, onSalvar, semSaldo = false }) {
  const [aba, setAba] = useState(semSaldo ? 'entrada' : 'saldo')
  const salvar = async (tipo, dados, extra) => { await onSalvar(tipo, dados, extra || null, 'estoque'); setAba(semSaldo ? 'entrada' : 'saldo') }
  const abas = [...(semSaldo ? [] : [['saldo', 'Saldo']]), ...(gestor ? [['entrada', 'Recebimento'], ['ajuste', 'Contagem'], ['produto', 'Produto']] : [])]
  return (
    <div className="form">
      {abas.length > 1 && <Alternar opcoes={abas} valor={aba} onChange={setAba} />}
      {aba === 'saldo' && <SaldoEstoque produtos={produtos} viveiros={viveiros} gestor={gestor} />}
      {aba === 'entrada' && <FormEntrada key="e" produtos={produtos} onSalvar={salvar} />}
      {aba === 'ajuste' && <FormAjuste key="a" produtos={produtos} onSalvar={salvar} />}
      {aba === 'produto' && <FormProduto produtos={produtos} onSalvar={(d) => salvar('produto', d)} />}
    </div>
  )
}

function SaldoEstoque({ produtos, viveiros, gestor }) {
  // consumo previsto por dia de cada ração = soma dos planos vigentes que a usam
  const usoDia = {}
  viveiros.forEach((v) => { if (v.plano?.produto_id) usoDia[v.plano.produto_id] = (usoDia[v.plano.produto_id] || 0) + v.plano.kg_dia })
  const grupos = Object.entries(CAT_PRODUTO).map(([c, nome]) => [nome, produtos.filter((p) => p.categoria === c)]).filter(([, l]) => l.length)
  if (!produtos.length) return <p className="dica">Nenhum produto cadastrado.{gestor ? ' Cadastre em “Produto”.' : ' O gestor cadastra os produtos.'}</p>
  return (<>
    {grupos.map(([nome, lista]) => (
      <section key={nome}>
        <h2 className="secao">{nome}</h2>
        <ul className="lista-estoque">
          {lista.map((p) => {
            const baixo = p.estoque_minimo != null && p.saldo < p.estoque_minimo
            const dias = usoDia[p.id] && p.saldo > 0 ? p.saldo / usoDia[p.id] : null
            return (
              <li key={p.id} className={p.saldo <= 0 ? 'zerado' : baixo ? 'baixo' : ''}>
                <div><b>{p.nome}</b>
                  <small>{p.saldo <= 0 ? 'Sem estoque' : baixo ? `Abaixo do mínimo (${qtdProd(p, p.estoque_minimo)})` : dias != null ? `~${fmt(dias, 0)} dias pelo plano de ração` : p.estoque_minimo != null ? `Mínimo ${qtdProd(p, p.estoque_minimo)}` : ' '}
                    {(p.saldo <= 0 || baixo) && dias != null ? ` · ~${fmt(dias, 0)} dias pelo plano` : ''}</small></div>
                <strong>{p.categoria === 'pos_larva' ? <>{mil(p.saldo)} <em>PL</em></> : <>{fq(p.saldo)} <em>{p.unidade}</em></>}</strong>
              </li>
            )
          })}
        </ul>
      </section>
    ))}
    <p className="dica">O consumo sai sozinho do estoque a cada trato, bandeja colocada e insumo aplicado. Entradas e contagens são lançadas pelo gestor.</p>
  </>)
}

// Recebimento de mercadoria (uma nota fiscal): fornecedor, nº da NF, data e foto uma vez só, e um ou mais itens (produto + quantidade).
// Lançado pela fazenda (coletor) ou pelo escritório; o valor vem depois, quando o escritório liga a nota do Apresenta.me
// (Financeiro › Notas › Entrada no estoque › ligar ao recebimento). Cada item vira uma entrada de estoque com o mesmo recebimento_id.
function FormEntrada({ produtos, onSalvar, fornecedores = [] }) {
  const [itens, setItens] = useState([])        // itens já adicionados: { produto_id, quantidade, desc }
  const [produto, setProduto] = useState(null)  // item em edição
  const [modo, setModo] = useState('kg')        // kg direto ou em sacos
  const [qtd, setQtd] = useState('')
  const [kgSaco, setKgSaco] = useState('25')
  const [data, setData] = useState(hoje())
  const [forn, setForn] = useState('')
  const [nf, setNf] = useState('')
  const [obs, setObs] = useState('')
  const [foto, setFoto] = useState(null)       // base64 (JPEG reduzido ou o PDF como veio)
  const [pdfNome, setPdfNome] = useState(null)  // preenchido quando o anexo é PDF
  const [erroFoto, setErroFoto] = useState(null)
  const [lendoFoto, setLendoFoto] = useState(false)
  const prod = produtos.find((p) => p.id === produto)
  const emSacos = prod?.unidade === 'kg' && modo === 'sacos'
  const fator = prod?.categoria === 'pos_larva' ? 1000 : 1 // PL digitada em milheiros
  const q = emSacos ? (num(qtd) || 0) * (num(kgSaco) || 0) : num(qtd) * fator
  const atualOk = prod && q > 0
  const descItem = () => `${prod.nome}: ${qtdProd(prod, q)}${emSacos ? ` (${fq(num(qtd))} sc × ${fq(num(kgSaco))} kg)` : ''}`
  const adicionar = () => {
    if (!atualOk) return
    setItens((l) => [...l, { produto_id: produto, quantidade: Math.round(q * 100) / 100, desc: descItem() }])
    setProduto(null); setQtd(''); setModo('kg')
  }
  const todos = [...itens, ...(atualOk ? [{ produto_id: produto, quantidade: Math.round(q * 100) / 100, desc: descItem() }] : [])]
  const alertas = []
  todos.forEach((it) => { const p = produtos.find((x) => x.id === it.produto_id); if (p?.unidade === 'kg' && it.quantidade > 50000) alertas.push(`${p.nome}: ${fq(it.quantidade)} kg é muito — confira.`) })
  if (todos.length && !nf.trim()) alertas.push('Sem número da nota fiscal: o escritório vai precisar dele para ligar a nota do Apresenta.me.')
  const pegaFoto = async (e) => {
    const f = e.target.files?.[0]
    if (!f) return
    setLendoFoto(true); setErroFoto(null)
    const ehPdf = f.type === 'application/pdf' || /\.pdf$/i.test(f.name)
    try { setFoto(ehPdf ? await lerPdf(f) : await comprimirFoto(f)); setPdfNome(ehPdf ? f.name : null) }
    catch (err) { setFoto(null); setPdfNome(null); setErroFoto(ehPdf ? `Não foi possível usar o PDF: ${err.message}` : 'Não foi possível ler a foto.') }
    finally { setLendoFoto(false); e.target.value = '' }
  }
  const salvar = () => {
    const rid = uuid()
    const comum = { data, tipo: 'entrada', fornecedor: forn.trim() || null, nf_numero: nf.trim() || null, origem: 'recebimento', recebimento_id: rid,
      documento: [nf.trim() && `NF ${nf.trim()}`, forn.trim()].filter(Boolean).join(' · ') || null, observacao: obs.trim() || null,
      ...(foto ? { foto_path: `${rid}.${pdfNome ? 'pdf' : 'jpg'}` } : {}) }
    onSalvar('estoque', comum, todos.map((it, i) => ({ tipo: 'estoque', dados: { ...comum, produto_id: it.produto_id, quantidade: it.quantidade,
      ...(foto && i === 0 ? { foto_b64: foto } : {}) } })))
  }
  return (<>
    {itens.length > 0 && (
      <div className="etapa receb-itens">
        <b>Itens desta nota ({itens.length})</b>
        {itens.map((it, i) => <div key={i} className="receb-item"><span>{it.desc}</span>
          <button type="button" className="excluir" onClick={() => setItens((l) => l.filter((_, j) => j !== i))}>Tirar</button></div>)}
      </div>
    )}
    <EscolhaProduto rotulo={itens.length ? 'Outro produto desta nota' : 'Produto recebido'} produtos={produtos} valor={produto} onChange={setProduto} todos />
    {prod && (<>
      {prod.unidade === 'kg' && <Alternar opcoes={[['kg', 'Em kg'], ['sacos', 'Em sacos']]} valor={modo} onChange={setModo} />}
      {emSacos ? (
        <div className="duas">
          <CampoNum rotulo="Sacos" valor={qtd} onChange={setQtd} sufixo="sc" grande />
          <CampoNum rotulo="kg por saco" valor={kgSaco} onChange={setKgSaco} sufixo="kg" grande />
        </div>
      ) : <CampoNum rotulo={fator > 1 ? 'PL recebidas (milheiros)' : 'Quantidade recebida'} valor={qtd} onChange={setQtd} sufixo={fator > 1 ? 'mil PL' : prod.unidade} grande />}
      <div className="resultado"><span>Saldo depois da entrada</span><b>{qtdProd(prod, prod.saldo + (q > 0 ? q : 0))}</b>
        {emSacos && q > 0 && <small>{fq(q)} kg recebidos</small>}</div>
    </>)}
    {atualOk && <button type="button" className="mais" onClick={adicionar}>＋ Outro produto desta nota</button>}
    {todos.length > 0 && (<>
      <label className="campo"><span>Fornecedor</span>
        <input value={forn} onChange={(e) => setForn(e.target.value)} placeholder="Quem entregou (ex.: Guaraves)" list="lista-fornecedores" />
        <datalist id="lista-fornecedores">{fornecedores.map((f) => <option key={f} value={f} />)}</datalist></label>
      <label className="campo"><span>Nº da nota fiscal</span>
        <input value={nf} onChange={(e) => setNf(e.target.value.replace(/[^\d./-]/g, ''))} inputMode="numeric" placeholder="Ex.: 12345" /></label>
      <div className="campo foto-nota"><span>Foto ou PDF da nota (opcional)</span>
        <div className="duas">
          <label className="mais">📷 Tirar foto<input type="file" accept="image/*" capture="environment" onChange={pegaFoto} hidden /></label>
          <label className="mais">📄 Escolher PDF ou imagem<input type="file" accept="application/pdf,.pdf,image/*" onChange={pegaFoto} hidden /></label>
        </div>
        {lendoFoto && <small>Preparando o anexo…</small>}
        {erroFoto && <small className="erro">{erroFoto}</small>}
        {foto && !pdfNome && <img src={`data:image/jpeg;base64,${foto}`} alt="Foto da nota" />}
        {foto && pdfNome && <p className="dica esq">📄 {pdfNome}</p>}
        {foto && <button type="button" className="mais" onClick={() => { setFoto(null); setPdfNome(null) }}>{pdfNome ? 'Tirar o PDF' : 'Tirar a foto'}</button>}</div>
      <label className="campo"><span>Data do recebimento</span>
        <input type="date" value={data} max={hoje()} onChange={(e) => setData(e.target.value)} /></label>
      <label className="campo"><span>Observação</span>
        <textarea rows={2} value={obs} onChange={(e) => setObs(e.target.value)} placeholder="Opcional (sacos rasgados, falta, troca…)" /></label>
      {todos.length > 1 && <p className="dica esq">Esta nota vai entrar com {todos.length} itens: {todos.map((t) => t.desc).join(' · ')}.</p>}
    </>)}
    <Salvar pronto={todos.length > 0 && data && !lendoFoto} alertas={alertas} onSalvar={salvar} />
  </>)
}

function FormAjuste({ produtos, onSalvar }) {
  const [produto, setProduto] = useState(null)
  const [contado, setContado] = useState('')
  const [obs, setObs] = useState('')
  const prod = produtos.find((p) => p.id === produto)
  const fator = prod?.categoria === 'pos_larva' ? 1000 : 1
  const c = num(contado) == null ? null : num(contado) * fator
  const dif = prod && c != null && !Number.isNaN(c) && c >= 0 ? Math.round((c - prod.saldo) * 100) / 100 : null
  const alertas = []
  if (dif && prod.saldo > 0 && Math.abs(dif) / prod.saldo > 0.2) alertas.push(`Diferença de ${fmt((dif / prod.saldo) * 100, 0)}% em relação ao sistema — confira a contagem.`)
  return (<>
    <p className="dica esq">Conte o que há no depósito e lance aqui. O sistema acerta o saldo pela diferença.</p>
    <EscolhaProduto rotulo="Produto contado" produtos={produtos} valor={produto} onChange={setProduto} todos />
    {prod && (<>
      <CampoNum rotulo={fator > 1 ? 'PL contadas (milheiros)' : 'Quantidade contada no depósito'} valor={contado} onChange={setContado} sufixo={fator > 1 ? 'mil PL' : prod.unidade} grande />
      <div className="resultado"><span>No sistema</span><b>{qtdProd(prod, prod.saldo)}</b>
        {dif != null && <small>{dif === 0 ? 'Contagem bate com o sistema.' : `Ajuste de ${dif > 0 ? '+' : '−'}${qtdProd(prod, Math.abs(dif))}`}</small>}</div>
      <label className="campo"><span>Motivo / observação</span>
        <textarea rows={2} value={obs} onChange={(e) => setObs(e.target.value)} placeholder="Ex.: inventário do mês, saco rasgado" /></label>
    </>)}
    <Salvar pronto={prod && dif != null && dif !== 0} alertas={alertas}
      onSalvar={() => onSalvar('estoque', { produto_id: produto, data: hoje(), tipo: 'ajuste', quantidade: dif,
        observacao: [`Contagem: ${qtdProd(prod, c)}`, obs.trim()].filter(Boolean).join(' · ') })} />
  </>)
}

function FormProduto({ produtos, onSalvar }) {
  const [nome, setNome] = useState('')
  const [cat, setCat] = useState('racao')
  const [unid, setUnid] = useState('kg')
  const [minimo, setMinimo] = useState('')
  const n = nome.trim().replace(/\s+/g, ' ')
  const repetido = produtos.some((p) => p.nome.toLowerCase() === n.toLowerCase())
  const m = num(minimo)
  return (<>
    <label className="campo"><span>Nome do produto</span>
      <input value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Ex.: Ração 35% PB 2,0 mm" /></label>
    {repetido && <p className="dica esq aviso-sem-plano">Já existe um produto com esse nome.</p>}
    <fieldset className="campo"><legend>Tipo</legend>
      <div className="chips cols2">
        {Object.entries(CAT_PRODUTO).map(([k, r]) => <button key={k} type="button" className={cat === k ? 'sel' : ''} onClick={() => { setCat(k); if (k === 'racao') setUnid('kg'); if (k === 'pos_larva') setUnid('un') }}>{r}</button>)}
      </div>
    </fieldset>
    {cat !== 'pos_larva' && <fieldset className="campo"><legend>Unidade</legend>
      <div className="chips">
        {UNIDADES.map((u) => <button key={u} type="button" className={unid === u ? 'sel' : ''} onClick={() => setUnid(u)}>{u}</button>)}
      </div>
    </fieldset>}
    {cat === 'pos_larva' && <p className="dica esq">Pós-larva é controlada em unidades (PL); entradas e contagens são digitadas em milheiros. Ex.: “PL Carapitanga”.</p>}
    {cat !== 'pos_larva' && <CampoNum rotulo="Estoque mínimo (avisa abaixo disso)" valor={minimo} onChange={setMinimo} sufixo={unid} />}
    <p className="dica esq">Depois de cadastrar, lance o saldo inicial em “Contagem” ou a nota em “Entrada”.</p>
    <Salvar pronto={n.length >= 2 && !repetido && !Number.isNaN(m)} alertas={[]}
      onSalvar={() => onSalvar({ nome: n, categoria: cat, unidade: unid, estoque_minimo: m > 0 ? m : null })} />
  </>)
}

// ---------- Ciclos (gestor): iniciar ciclo (preparação) → povoamento (em cultivo) ----------
// A despesca total encerra o ciclo. O custo comum é rateado por hectare × dia desde o início do ciclo.
function FormCiclo({ viveiros, pls, fornecedores, onSalvar, online, onAlterado, vidInicial = null }) {
  const [vid, setVid] = useState(vidInicial)
  const [complemento, setComplemento] = useState(false)
  const v = viveiros.find((x) => x.id === vid)
  return (
    <div className="form">
      <EscolhaViveiro viveiros={viveiros} valor={vid} onChange={(id) => { setVid(id); setComplemento(false) }} todos marcados={viveiros.filter((x) => !x.ciclo || !x.emCultivo).map((x) => x.id)} />
      {!v && <p className="dica esq">Viveiros com • estão vazios ou em preparação.</p>}
      {v && <Etapas v={v} />}
      {v && !v.ciclo && <FormIniciar key={vid} v={v} onSalvar={onSalvar} />}
      {v?.ciclo && <DadosCiclo key={v.ciclo.id} v={v} online={online} onAlterado={onAlterado} />}
      {v?.ciclo && !v.emCultivo && <FormPovoamento key={vid} v={v} pls={pls} fornecedores={fornecedores} onSalvar={onSalvar} />}
      {v?.emCultivo && (complemento
        ? <FormPovoamento key={vid + 'c'} v={v} pls={pls} fornecedores={fornecedores} onSalvar={onSalvar} />
        : <button type="button" className="mais" onClick={() => setComplemento(true)}>+ Complemento de povoamento</button>)}
    </div>
  )
}

// Dados já gravados do ciclo e dos povoamentos, para conferir e corrigir (gestor; precisa de sinal)
function DadosCiclo({ v, online, onAlterado }) {
  const [ciclo, setCiclo] = useState(null)
  const [povs, setPovs] = useState(null)
  const [msg, setMsg] = useState(null)
  const carregar = useCallback(async () => {
    if (!online || !supabase) return
    const [c, p] = await Promise.all([
      supabase.from('ciclos').select('*').eq('id', v.ciclo.id).maybeSingle(),
      supabase.from('povoamentos').select('*').eq('ciclo_id', v.ciclo.id).order('data'),
    ])
    if (c.error || p.error) return setMsg({ erro: true, texto: (c.error || p.error).message })
    setCiclo(c.data); setPovs(p.data || [])
  }, [v.ciclo.id, online])
  useEffect(() => { carregar() }, [carregar])
  if (MODO_DEMO) return <div className="etapa"><b>Ciclo {v.ciclo.codigo}</b><span>Início {dataBR(v.ciclo.data_inicio)}{v.ciclo.data_povoamento ? ` · povoado ${dataBR(v.ciclo.data_povoamento)}` : ''}</span><small>Na demonstração os dados do ciclo não são editáveis.</small></div>
  if (!online) return <p className="dica esq">Sem sinal: os dados gravados do ciclo aparecem quando houver internet.</p>
  if (!ciclo) return <p className="dica esq">{msg?.texto || 'Carregando dados do ciclo…'}</p>
  const salvarCiclo = async (d) => {
    setMsg(null)
    if (ciclo.data_povoamento && d.data_inicio > ciclo.data_povoamento) return setMsg({ erro: true, texto: `O início não pode ser depois do povoamento (${dataBR(ciclo.data_povoamento)}).` })
    const { error } = await supabase.from('ciclos').update({ data_inicio: d.data_inicio, observacao: d.observacao || null, codigo: `${v.codigo}-${d.data_inicio}` }).eq('id', ciclo.id)
    if (error) return setMsg({ erro: true, texto: 'Não foi possível salvar: ' + error.message })
    setMsg({ texto: 'Ciclo atualizado.' }); await carregar(); onAlterado()
  }
  const salvarPov = async (p, d) => {
    setMsg(null)
    const pl = num(d.pl)
    if (!(pl > 0) || !Number.isInteger(pl)) return setMsg({ erro: true, texto: 'Informe as PL em número inteiro.' })
    if (d.data < ciclo.data_inicio) return setMsg({ erro: true, texto: `O povoamento não pode ser antes do início do ciclo (${dataBR(ciclo.data_inicio)}).` })
    const { error } = await supabase.from('povoamentos').update({ data: d.data, hora: d.hora, pl_quantidade: pl, fornecedor: d.fornecedor || null,
      estagio: d.estagio ? d.estagio.toUpperCase() : null, observacao: d.observacao || null,
      preco_milheiro: num(d.preco) > 0 ? num(d.preco) : null, apresentame_id: d.nota || null }).eq('id', p.id)
    if (error) return setMsg({ erro: true, texto: 'Não foi possível salvar: ' + error.message })
    setMsg({ texto: 'Povoamento atualizado.' }); await carregar(); onAlterado()
  }
  return (<>
    <EditaCiclo ciclo={ciclo} onSalvar={salvarCiclo} />
    {povs?.map((p, i) => <EditaPovoamento key={p.id} p={p} n={i + 1} total={povs.length} area={v.area_ha} onSalvar={(d) => salvarPov(p, d)} />)}
    {msg && <p className={`dica esq ${msg.erro ? 'aviso-sem-plano' : 'msg-ok'}`}>{msg.texto}</p>}
  </>)
}
function EditaCiclo({ ciclo, onSalvar }) {
  const [d, setD] = useState({ data_inicio: ciclo.data_inicio, observacao: ciclo.observacao || '' })
  const mudou = d.data_inicio !== ciclo.data_inicio || (d.observacao || '') !== (ciclo.observacao || '')
  return (
    <div className="etapa">
      <b>Ciclo {ciclo.codigo}</b>
      <span>{ciclo.data_povoamento ? `Povoado em ${dataBR(ciclo.data_povoamento)} · ${diasEntre(ciclo.data_inicio, ciclo.data_povoamento)} dias de preparação` : 'Em preparação'}</span>
      <label className="campo"><span>Início do ciclo</span>
        <input type="date" value={d.data_inicio} max={hoje()} onChange={(e) => setD({ ...d, data_inicio: e.target.value })} /></label>
      <label className="campo"><span>Observação</span>
        <textarea rows={2} value={d.observacao} onChange={(e) => setD({ ...d, observacao: e.target.value })} /></label>
      {mudou && <button type="button" className="primario" onClick={() => onSalvar(d)}>Salvar ciclo</button>}
    </div>
  )
}
// Custo da pós-larva no povoamento: preço por milheiro + nota do Apresenta.me (plano Larva do Camarão).
// Ao escolher a nota, sugere o preço = valor da nota ÷ milheiros. Com preço, o custo do ciclo = PL × preço ÷ 1000 e a nota sai do rateio.
function CustoPL({ pl, preco, setPreco, nota, setNota, atualId }) {
  const [notas, setNotas] = useState(null)
  const [usadas, setUsadas] = useState({})
  useEffect(() => {
    if (MODO_DEMO || !supabase || !navigator.onLine) return
    Promise.all([
      supabase.from('financeiro_lancamentos').select('apresentame_id, data, valor, pessoa_nome, descricao').eq('plano_id', 16636).order('data', { ascending: false }).limit(50),
      supabase.from('povoamentos').select('id, apresentame_id, ciclo_id, ciclos(codigo)').not('apresentame_id', 'is', null),
    ]).then(([n, u]) => {
      setNotas((n.data || []).map((x) => ({ ...x, valor: Number(x.valor) })))
      setUsadas(Object.fromEntries((u.data || []).filter((x) => x.id !== atualId).map((x) => [x.apresentame_id, x.ciclos?.codigo || 'outro ciclo'])))
    })
  }, [atualId])
  const pr = num(preco)
  const escolher = (n) => {
    if (nota === n.apresentame_id) return setNota(null)
    setNota(n.apresentame_id)
    if (pl > 0) setPreco(String(Math.round(n.valor / (pl / 1000) * 100) / 100).replace('.', ','))
  }
  return (
    <fieldset className="campo"><legend>Custo da pós-larva</legend>
      <CampoNum rotulo="Preço por milheiro" valor={preco} onChange={setPreco} sufixo="R$" />
      {pr > 0 && pl > 0 && <small className="dica esq">{mil(pl)} PL × {reais(pr)} = <b>{reais(pl / 1000 * pr)}</b></small>}
      <span className="rotulo-mini">Nota do Apresenta.me (Larva do Camarão)</span>
      {MODO_DEMO ? <small className="dica esq">Na demonstração não há notas.</small>
        : notas == null ? <small className="dica esq">{navigator.onLine ? 'Carregando notas…' : 'Sem sinal: a nota pode ser ligada depois, em Viveiros e ciclos.'}</small>
          : notas.length === 0 ? <small className="dica esq">Nenhuma nota de larva no Apresenta.me (sincronize em Cadastros).</small>
            : <div className="lista-opcoes">{notas.map((n) => (
              <button key={n.apresentame_id} type="button" className={nota === n.apresentame_id ? 'sel' : ''} onClick={() => escolher(n)}>
                <span className="nome-prod">{n.descricao || n.pessoa_nome}<em>{dataBR(n.data)} · {n.pessoa_nome}{usadas[n.apresentame_id] ? ` · já ligada a ${usadas[n.apresentame_id]}` : ''}</em></span>
                <small className="saldo">{reais(n.valor)}</small>
              </button>))}</div>}
      {nota && notas && pl > 0 && pr > 0 && (() => { const n = notas.find((x) => x.apresentame_id === nota); const dif = n ? n.valor - pl / 1000 * pr : 0
        return Math.abs(dif) > 1 ? <small className="dica esq aviso-sem-plano">Nota de {reais(n.valor)} ≠ custo calculado {reais(pl / 1000 * pr)} (diferença {reais(dif)}).</small> : null })()}
      <small className="dica esq">Sem preço, o custo usa o preço médio do lote no estoque ou o padrão de Configurações. A nota ligada sai do rateio.</small>
    </fieldset>
  )
}

function EditaPovoamento({ p, n, total, area, onSalvar }) {
  const ini = { data: p.data, hora: String(p.hora).slice(0, 5), pl: String(p.pl_quantidade), fornecedor: p.fornecedor || '', estagio: p.estagio || '', observacao: p.observacao || '',
    preco: p.preco_milheiro != null ? String(Number(p.preco_milheiro)).replace('.', ',') : '', nota: p.apresentame_id ?? null }
  const [d, setD] = useState(ini)
  const mudou = Object.keys(ini).some((k) => d[k] !== ini[k])
  const pl = num(d.pl)
  return (
    <div className="etapa">
      <b>{total > 1 ? `${n}º povoamento` : 'Povoamento'}</b>
      <span>{mil(p.pl_quantidade)} PL{area ? ` · ${fmt(p.pl_quantidade / (area * 10000), 1)} PL/m²` : ''}{p.lancado_por ? ` · lançado por ${p.lancado_por}` : ''}</span>
      <div className="duas">
        <label className="campo"><span>Data</span><input type="date" value={d.data} max={hoje()} onChange={(e) => setD({ ...d, data: e.target.value })} /></label>
        <label className="campo"><span>Hora</span><input type="time" value={d.hora} onChange={(e) => setD({ ...d, hora: e.target.value })} /></label>
      </div>
      <label className="campo"><span>PL povoadas</span><input inputMode="numeric" value={d.pl} onChange={(e) => setD({ ...d, pl: e.target.value.replace(/\D/g, '') })} /></label>
      {pl > 0 && <small className="dica esq">{mil(pl)} PL</small>}
      <label className="campo"><span>Laboratório</span><input value={d.fornecedor} onChange={(e) => setD({ ...d, fornecedor: e.target.value })} /></label>
      <div className="duas">
        <label className="campo"><span>Estágio</span><input value={d.estagio} onChange={(e) => setD({ ...d, estagio: e.target.value })} placeholder="PL12" /></label>
        <label className="campo"><span>Observação</span><input value={d.observacao} onChange={(e) => setD({ ...d, observacao: e.target.value })} /></label>
      </div>
      <CustoPL pl={pl} preco={d.preco} setPreco={(x) => setD((o) => ({ ...o, preco: x }))} nota={d.nota} setNota={(x) => setD((o) => ({ ...o, nota: x }))} atualId={p.id} />
      {mudou && <button type="button" className="primario" onClick={() => onSalvar(d)}>Salvar povoamento</button>}
    </div>
  )
}

function Etapas({ v }) {
  const passo = !v.ciclo ? 0 : !v.emCultivo ? 1 : 2
  return (
    <ol className="etapas">
      {['Vazio', 'Preparação', 'Em cultivo', 'Encerrado'].map((e, i) => (
        <li key={e} className={i === passo ? 'atual' : i < passo ? 'feita' : ''}>{e}</li>
      ))}
    </ol>
  )
}

function FormIniciar({ v, onSalvar }) {
  const [data, setData] = useState(hoje())
  const [obs, setObs] = useState('')
  return (<>
    <div className="etapa"><b>Iniciar ciclo do {v.codigo}</b>
      <span>O viveiro entra em preparação (secagem, calagem, fertilização…). Os custos rateados contam a partir desta data.</span></div>
    <label className="campo"><span>Início do ciclo</span>
      <input type="date" value={data} max={hoje()} onChange={(e) => setData(e.target.value)} /></label>
    <label className="campo"><span>Observação</span>
      <textarea rows={2} value={obs} onChange={(e) => setObs(e.target.value)} placeholder="Opcional" /></label>
    <Salvar pronto={!!data} alertas={data < diasAntes(60) ? ['Início há mais de 60 dias — confira a data.'] : []}
      onSalvar={() => onSalvar('ciclo', { viveiro_id: v.id, codigo: `${v.codigo}-${data}`, data_inicio: data, status: 'preparacao', observacao: obs.trim() || null }, null, 'inicio')} />
  </>)
}

function FormPovoamento({ v, pls, fornecedores, onSalvar }) {
  const [produto, setProduto] = useState(() => pls.filter((p) => p.saldo > 0).length === 1 ? pls.find((p) => p.saldo > 0).id : null)
  const fornDoLote = (id) => pls.find((p) => p.id === id)?.nome.replace(/^(PL|P[óo]s-larvas?)\s*/i, '') || ''
  const [data, setData] = useState(hoje())
  const [hora, setHora] = useState(agora())
  const [qtd, setQtd] = useState('')
  const [forn, setForn] = useState(() => (produto ? fornDoLote(produto) : ''))
  const [estagio, setEstagio] = useState('')
  const [obs, setObs] = useState('')
  const [preco, setPreco] = useState('')
  const [nota, setNota] = useState(null)
  const q = num(qtd)
  const dens = q > 0 && v.area_ha ? q / (v.area_ha * 10000) : null
  const inicio = v.ciclo.data_inicio
  const alertas = []
  if (v.emCultivo) alertas.push(`O ${v.codigo} já está em cultivo (${v.dias} dias). Este povoamento será somado como complemento.`)
  if (dens != null && dens > 80) alertas.push(`Densidade de ${fmt(dens, 0)} PL/m² é muito alta — confira a quantidade.`)
  if (dens != null && dens < 3) alertas.push(`Densidade de ${fmt(dens, 1)} PL/m² é muito baixa — confira a quantidade.`)
  if (inicio && data < inicio) alertas.push(`O povoamento não pode ser antes do início do ciclo (${dataBR(inicio)}).`)
  const prodPL = pls.find((p) => p.id === produto)
  alertas.push(...alertaEstoque(prodPL, q))
  if (q > 0 && !prodPL) alertas.push(pls.length ? 'Escolha o lote de pós-larva do estoque para a quantidade sair do estoque.' : 'Nenhuma pós-larva cadastrada no estoque: a quantidade não será controlada no estoque.')
  return (<>
    {v.emCultivo
      ? <div className="etapa aberta"><b>Complemento de povoamento</b><span>Ciclo {v.ciclo.codigo} · já povoado {mil(v.pl)} PL</span></div>
      : <div className="etapa"><b>Povoamento do {v.codigo}</b><span>Em preparação desde {dataBR(inicio)} ({v.diasCiclo} dias). Ao povoar, o viveiro passa para em cultivo.</span></div>}
    <CampoNum rotulo="Pós-larvas povoadas" valor={qtd} onChange={setQtd} sufixo="PL" grande />
    {pls.length > 0 && <EscolhaProduto rotulo="Lote de pós-larva (estoque)" produtos={pls} valor={produto}
      onChange={(id) => { setProduto(id); if (!forn) setForn(fornDoLote(id)) }} />}
    {q > 0 && <div className="resultado"><span>Densidade</span><b>{fmt(dens, 1)} PL/m²</b><small>{mil(q)} PL em {fmt(v.area_ha, 1)} ha</small></div>}
    <label className="campo"><span>Fornecedor (laboratório)</span>
      <input value={forn} onChange={(e) => setForn(e.target.value)} placeholder="Nome do laboratório" /></label>
    {fornecedores.length > 0 && (
      <div className="chips">{fornecedores.slice(0, 6).map((f) => <button key={f} type="button" className={forn === f ? 'sel' : ''} onClick={() => setForn(f)}>{f}</button>)}</div>
    )}
    <label className="campo"><span>Estágio</span>
      <input value={estagio} onChange={(e) => setEstagio(e.target.value)} placeholder="Ex.: PL12" /></label>
    <CampoDataHora data={data} hora={hora} onData={setData} onHora={setHora} />
    <label className="campo"><span>Observação</span>
      <textarea rows={2} value={obs} onChange={(e) => setObs(e.target.value)} placeholder="Aclimatação, transporte, mortalidade no saco…" /></label>
    <CustoPL pl={q} preco={preco} setPreco={setPreco} nota={nota} setNota={setNota} atualId={null} />
    <Salvar pronto={q > 0 && q <= 5e6 && Number.isInteger(q) && hora && !(inicio && data < inicio)} alertas={alertas}
      onSalvar={() => onSalvar('povoamento', { ciclo_id: v.ciclo.id, data, hora, pl_quantidade: Math.round(q), produto_id: produto,
        fornecedor: forn.trim() || null, estagio: estagio.trim().toUpperCase() || null, observacao: obs.trim() || null,
        preco_milheiro: num(preco) > 0 ? num(preco) : null, apresentame_id: nota || null })} />
  </>)
}

// ---------- Despesca (gestor): parcial ou total; total fecha o ciclo ----------
function FormDespesca({ viveiros, clientes, inicial, onSalvar, tabela }) {
  const [vid, setVid] = useState(inicial?.vid || null)
  const [previsao, setPrevisao] = useState(inicial?.previsaoId || null)
  const [tipo, setTipo] = useState('total')
  const [data, setData] = useState(hoje())
  const [hora, setHora] = useState(agora())
  const [bio, setBio] = useState('')
  const [peso, setPeso] = useState('')
  const [obs, setObs] = useState('')
  const [preco, setPreco] = useState('')   // preço de venda combinado na despesca (pode mudar do previsto, ex.: camarão maior)
  const v = viveiros.find((x) => x.id === vid)
  const prev = v?.previsoes.find((x) => x.id === previsao) || null
  const txt = (n) => n == null ? '' : String(Math.round(n * 100) / 100).replace('.', ',')
  useEffect(() => {
    if (prev) { setBio(String(prev.biomassa_prev_kg).replace('.', ',')); setPeso(String(prev.peso_medio_prev_g).replace('.', ',')); setPreco(txt(prev.preco_kg_prev)); return }
    setPeso(v?.ultimaBio ? String(Math.round(v.ultimaBio.peso_medio_g * 10) / 10).replace('.', ',') : '')
    setPreco('')
  }, [vid, previsao]) // eslint-disable-line
  const perda = tipo === 'perda_total'
  const b = num(bio), p = num(peso), r = num(preco)
  const pTab = p > 0 ? precoTabela(tabela, p) : null
  const pop = !perda && b > 0 && p > 0 ? Math.round(b * 1000 / p) : null
  const popTotal = pop != null ? v.popDespescada + pop : null
  const sobrev = popTotal != null && v.pl ? (popTotal / v.pl) * 100 : null
  const fca = !perda && b > 0 ? v.racaoConsumida / (v.biomassaDespescada + b) : null
  // acima de 100% acontece quando o laboratório manda mais larvas do que vende: avisa; acima de 130% é erro de digitação
  const impossivel = sobrev != null && sobrev > 130
  const alertas = []
  if (impossivel) alertas.push(`Sobrevivência de ${fmt(sobrev, 0)}% não é possível: confira biomassa, peso médio e o povoamento (${mil(v.pl)} PL).`)
  else if (sobrev != null && sobrev > 100) alertas.push(`Sobrevivência de ${fmt(sobrev, 1)}% (acima de 100%): o laboratório pode ter mandado mais larvas que o vendido. Confira e confirme.`)
  else if (sobrev != null && sobrev < 30) alertas.push(`Sobrevivência de ${fmt(sobrev, 0)}% — bem baixa. Confira os valores.`)
  if (v && !v.pl) alertas.push(`O ${v.codigo} não tem povoamento lançado: não dá para calcular a sobrevivência.`)
  if (p > 0 && v?.ultimaBio && Math.abs(p - v.ultimaBio.peso_medio_g) / v.ultimaBio.peso_medio_g > 0.3)
    alertas.push(`Peso médio bem diferente da última biometria (${fmt(v.ultimaBio.peso_medio_g, 2)} g).`)
  if (p > 45) alertas.push('Peso médio acima de 45 g — confira se está em gramas.')
  if (!perda && r > 0 && prev?.preco_kg_prev && Math.abs(r - prev.preco_kg_prev) / prev.preco_kg_prev > 0.25)
    alertas.push(`Preço ${reais(r)}/kg bem diferente da previsão (${reais(prev.preco_kg_prev)}/kg). Confira.`)
  if (prev && b > 0 && Math.abs(b - prev.biomassa_prev_kg) / prev.biomassa_prev_kg > 0.2)
    alertas.push(`${fmt(b, 0)} kg é bem diferente do previsto (${fmt(prev.biomassa_prev_kg, 0)} kg).`)
  if (tipo === 'total' && v && !impossivel) alertas.push(`Despesca total encerra o ciclo do ${v.codigo} e libera o viveiro para novo ciclo.`)
  if (perda && v) {
    alertas.length = 0
    alertas.push(`Encerrar o ciclo do ${v.codigo} sem despesca (perda total)${v.popDespescada > 0 ? '' : ': sobrevivência fica 0%'}. O custo do ciclo fica registrado como prejuízo.`)
  }
  return (
    <div className="form">
      <EscolhaViveiro viveiros={viveiros} valor={vid} onChange={(id) => { setVid(id); setPrevisao(null) }} />
      {v && (<>
        {v.previsoes.length > 0 && tipo !== 'perda_total' && (
          <fieldset className="campo"><legend>Previsão / pedido</legend>
            <div className="lista-opcoes">
              {v.previsoes.map((x) => (
                <button key={x.id} type="button" className={previsao === x.id ? 'sel' : ''} onClick={() => setPrevisao(previsao === x.id ? null : x.id)}>
                  <span className="nome-prod">{dataBR(x.data_prevista).slice(0, 5)} · {clientes.find((c) => c.id === x.cliente_id)?.nome || 'sem cliente'}</span>
                  <small className="saldo">{fmt(x.biomassa_prev_kg, 0)} kg · {fmt(x.peso_medio_prev_g, 1)} g</small>
                </button>
              ))}
              <button type="button" className={previsao === null ? 'sel' : ''} onClick={() => setPrevisao(null)}>Sem previsão</button>
            </div>
          </fieldset>
        )}
        <div className="contexto">
          <div><span>Cultivo</span><b>{v.dias} dias</b></div>
          <div><span>Povoado</span><b>{v.pl ? mil(v.pl) : '—'}</b></div>
          <div><span>Ração consumida</span><b>{fmt(v.racaoConsumida, 0)} kg</b></div>
          {v.popDespescada > 0 && <small>Já despescado (parcial): {mil(v.popDespescada)} camarões · {fmt(v.biomassaDespescada, 0)} kg</small>}
          {v.biomassaPrevista != null && <small>Previsto pelo gestor: {fmt(v.biomassaPrevista, 0)} kg ({fmt(v.sobrevEst, 0)}% de sobrevivência)</small>}
        </div>
        <Alternar opcoes={[['parcial', 'Parcial'], ['total', 'Total'], ['perda_total', 'Perda total']]} valor={tipo} onChange={setTipo} />
        {perda
          ? <div className="etapa aberta"><b>Encerrar sem despesca</b><span>Use quando o lote foi perdido (doença, mortalidade, problema no viveiro). Informe o motivo abaixo.</span></div>
          : <div className="duas">
              <CampoNum rotulo="Biomassa despescada" valor={bio} onChange={setBio} sufixo="kg" />
              <CampoNum rotulo="Peso médio" valor={peso} onChange={setPeso} sufixo="g" />
            </div>}
        {!perda && (
          <div className="duas">
            <CampoNum rotulo="Preço de venda" valor={preco} onChange={setPreco} sufixo="R$/kg" />
            <div className="campo"><span>Valor da venda</span><b>{r > 0 && b > 0 ? reais(r * b) : '–'}</b>
              <small>{prev?.preco_kg_prev != null ? `Previsão: ${reais(prev.preco_kg_prev)}/kg` : 'Sem previsão com preço'}
                {pTab != null && <> · tabela p/ {fmt(p, 1)} g: <button type="button" className="link" onClick={() => setPreco(txt(pTab))}>{reais(pTab)}</button></>}</small></div>
          </div>
        )}
        {pop != null && (
          <div className={`resultado ${impossivel ? 'ck-muita_sobra' : ''}`}>
            <span>Sobrevivência real</span><b>{sobrev != null ? `${fmt(sobrev, 1)}%` : '–'}</b>
            <small>{mil(pop)} camarões nesta despesca{v.popDespescada > 0 ? ` · ${mil(popTotal)} no total` : ''}{tipo === 'total' && fca ? ` · FCA ${fmt(fca, 2)}` : ''}</small>
          </div>
        )}
        <CampoDataHora data={data} hora={hora} onData={setData} onHora={setHora} />
        <label className="campo"><span>{perda ? 'Motivo da perda (obrigatório)' : 'Observação'}</span>
          <textarea rows={2} value={obs} onChange={(e) => setObs(e.target.value)} placeholder={perda ? 'Ex.: mancha branca, mortalidade por OD baixo…' : 'Comprador, classificação, ocorrências…'} /></label>
      </>)}
      {v && <Salvar pronto={hora && (perda ? obs.trim().length > 2 : b > 0 && p > 0 && p < 100 && !impossivel)} alertas={alertas}
        onSalvar={() => onSalvar('despesca', perda
          ? { ciclo_id: v.ciclo.id, data, hora, tipo, biomassa_kg: 0, peso_medio_g: null, observacao: obs.trim() }
          : { ciclo_id: v.ciclo.id, data, hora, tipo, biomassa_kg: b, peso_medio_g: p, previsao_id: previsao, preco_kg: r > 0 ? r : null, observacao: obs.trim() || null })} />}
    </div>
  )
}

// ---------- Despesca: previsões (pedidos de venda) e lançamento ----------
function TelaDespesca({ viveiros, clientes, previsoes, onSalvar, tabela, semRealizadas }) {
  const [aba, setAba] = useState(previsoes.length ? 'previsoes' : 'despesca')
  const [inicial, setInicial] = useState(null)       // previsão escolhida para lançar a despesca
  const [nova, setNova] = useState(false)
  const salvar = async (tipo, dados, extra) => { await onSalvar(tipo, dados, extra, 'despesca'); setNova(false); setInicial(null); setAba('previsoes') }
  return (
    <div className="form">
      <Alternar opcoes={[['previsoes', `Previsões${previsoes.length ? ` (${previsoes.length})` : ''}`], ['despesca', 'Lançar despesca'], ...(semRealizadas ? [] : [['realizadas', 'Realizadas']])]} valor={aba}
        onChange={(a) => { setAba(a); setNova(false); if (a === 'previsoes') setInicial(null) }} />
      {aba === 'previsoes' && (nova
        ? <FormPrevisao viveiros={viveiros} clientes={clientes} onSalvar={salvar} tabela={tabela} />
        : <ListaPrevisoes previsoes={previsoes} viveiros={viveiros} clientes={clientes} onNova={() => setNova(true)}
            onLancar={(p) => { setInicial({ vid: viveiros.find((v) => v.ciclo?.id === p.ciclo_id)?.id, previsaoId: p.id }); setAba('despesca') }}
            onCancelar={(p) => { const d = { ...p, status: 'cancelada' }; delete d.valor_prev; delete d.criado_em; salvar('previsao', d) }} />)}
      {aba === 'despesca' && <FormDespesca key={inicial?.previsaoId || 'nova'} viveiros={viveiros} clientes={clientes} inicial={inicial} tabela={tabela}
        onSalvar={(t, d) => onSalvar(t, d, null, 'inicio')} />}
      {aba === 'realizadas' && <DespescasRealizadas viveiros={viveiros} compacto />}
    </div>
  )
}

// Despescas realizadas (03/12/2026, pedido do Antônio): do servidor (precisa de sinal), com cliente, NF e valor.
// No escritório vira a tabela larga da página Despescas; no coletor (gestor), a aba "Realizadas" em lista.
export function DespescasRealizadas({ viveiros, compacto }) {
  const [lista, setLista] = useState(null)
  const [erro, setErro] = useState(null)
  const [dias, setDias] = useState(180)
  useEffect(() => {
    if (MODO_DEMO) return setLista([])
    if (!navigator.onLine) return setErro('Sem internet: a lista de despescas precisa de sinal.')
    const desde = new Date(Date.now() - dias * 864e5).toISOString().slice(0, 10)
    ;(async () => {
      try {
        const d = await supabase.from('despescas').select('id, ciclo_id, data, hora, tipo, biomassa_kg, peso_medio_g, populacao, previsao_id, preco_kg, observacao, lancado_por')
          .gte('data', desde).order('data', { ascending: false }).order('hora', { ascending: false })
        if (d.error) throw d.error
        const cids = [...new Set(d.data.map((x) => x.ciclo_id))], dids = d.data.map((x) => x.id)
        const pids = d.data.map((x) => x.previsao_id).filter(Boolean)
        const [res, nf, pv, vh] = await Promise.all([
          cids.length ? supabase.from('vw_ciclo_resumo').select('ciclo_id, codigo, viveiro, pl_quantidade, data_povoamento, fca, status').in('ciclo_id', cids) : { data: [] },
          dids.length ? supabase.from('notas_fiscais').select('despesca_id, numero, valor_total, status, destinatario').eq('ambiente', 1).in('status', ['autorizada']).in('despesca_id', dids) : { data: [] },
          pids.length ? supabase.from('previsoes_despesca').select('id, preco_kg_prev, clientes(nome)').in('id', pids) : { data: [] },
          dids.length ? supabase.from('vendas_historico').select('despesca_id, faturamento, nota_fiscal, clientes(nome)').in('despesca_id', dids) : { data: [] },
        ])
        const e = [res, nf, pv, vh].find((r) => r.error)?.error
        if (e) throw e
        setLista(d.data.map((x) => {
          const c = res.data.find((r) => r.ciclo_id === x.ciclo_id) || {}
          const notas = nf.data.filter((n) => n.despesca_id === x.id)
          const p = pv.data.find((r) => r.id === x.previsao_id)
          const h = vh.data.find((r) => r.despesca_id === x.id)
          const kg = Number(x.biomassa_kg)
          const valor = notas.length ? notas.reduce((s, n) => s + Number(n.valor_total), 0) : h ? Number(h.faturamento) : x.preco_kg != null ? Number(x.preco_kg) * kg : p?.preco_kg_prev ? Number(p.preco_kg_prev) * kg : null
          return { ...x, kg, viveiro: c.viveiro, codigo: c.codigo, fca: c.status === 'encerrado' && x.tipo !== 'parcial' ? c.fca : null,
            dias: c.data_povoamento ? Math.round((new Date(x.data) - new Date(c.data_povoamento)) / 864e5) : null,
            sobrev: c.pl_quantidade && x.populacao ? x.populacao / c.pl_quantidade * 100 : null,
            cliente: notas[0]?.destinatario?.nome || p?.clientes?.nome || h?.clientes?.nome || null,
            nf: notas.length ? notas.map((n) => n.numero).join(', ') : h?.nota_fiscal || null,
            valor, estimado: !notas.length && !h && valor != null }
        }))
      } catch (e2) { setErro(e2.message || String(e2)) }
    })()
  }, [dias, viveiros.length])
  const n = (v, d = 0) => (v == null ? '–' : Number(v).toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d }))
  const tipoTxt = { parcial: 'Parcial', total: 'Total', perda_total: 'Perda total' }
  const tot = (lista || []).reduce((a, x) => ({ kg: a.kg + x.kg, v: a.v + (x.valor || 0) }), { kg: 0, v: 0 })
  const filtro = (
    <div className="e-acoes">{[[90, '90 dias'], [180, '6 meses'], [365, '1 ano'], [3650, 'Tudo']].map(([d, t]) => (
      <button key={d} className={dias === d ? 'sel' : ''} onClick={() => { setLista(null); setDias(d) }}>{t}</button>))}</div>
  )
  if (erro) return <p className="p-erro">Não foi possível carregar: {erro}</p>
  if (!lista) return <p className="p-vazio">Carregando…</p>
  if (MODO_DEMO) return <p className="dica esq">Na demonstração não há despescas gravadas no servidor.</p>
  if (compacto) return (<>
    {filtro}
    {lista.length === 0 && <p className="dica esq">Nenhuma despesca no período.</p>}
    {lista.map((x) => (
      <div key={x.id} className="etapa">
        <b>{x.viveiro} · {dataBR(x.data)} · {tipoTxt[x.tipo] || x.tipo}</b>
        <span>{n(x.kg)} kg · {n(x.peso_medio_g, 1)} g{x.dias != null ? ` · ${x.dias} dias` : ''}{x.sobrev != null ? ` · sobrev. ${n(x.sobrev, 1)}%` : ''}</span>
        {(x.cliente || x.valor != null) && <small>{[x.cliente, x.nf && `NF ${x.nf}`, x.valor != null && `R$ ${n(x.valor, 2)}${x.estimado ? (x.preco_kg != null ? ' (sem nota)' : ' (previsão)') : ''}`].filter(Boolean).join(' · ')}</small>}
      </div>))}
  </>)
  return (
    <section className="p-bloco">
      <h2>Despescas realizadas</h2>
      {filtro}
      {lista.length === 0 ? <p className="p-vazio">Nenhuma despesca no período.</p> : (
        <div className="p-tabela"><table>
          <thead><tr><th>Viveiro</th><th>Data</th><th>Tipo</th><th className="n">Dias</th><th className="n">Biomassa</th><th className="n">Peso médio</th>
            <th className="n">Camarões</th><th className="n">Sobrev.</th><th className="n">FCA</th><th>Cliente</th><th>NF</th><th className="n">Valor</th><th className="n">R$/kg</th><th>Lançado por</th></tr></thead>
          <tbody>{lista.map((x) => (
            <tr key={x.id}>
              <td><b>{x.viveiro}</b> <small className="fonte">{x.codigo}</small>{x.tipo !== 'parcial' && <> <BotaoFechamento cicloId={x.ciclo_id} rotulo="📄" /></>}</td><td>{dataBR(x.data)}</td><td>{tipoTxt[x.tipo] || x.tipo}</td>
              <td className="n">{x.dias ?? '–'}</td><td className="n">{n(x.kg)} kg</td><td className="n">{n(x.peso_medio_g, 2)} g</td>
              <td className="n">{n(x.populacao)}</td><td className="n">{x.sobrev != null ? `${n(x.sobrev, 1)}%` : '–'}</td><td className="n">{x.fca != null ? n(x.fca, 2) : '–'}</td>
              <td>{x.cliente || '–'}</td><td>{x.nf || '–'}</td>
              <td className="n">{x.valor != null ? `R$ ${n(x.valor, 2)}` : '–'}{x.estimado && <><br /><small className="fonte">{x.preco_kg != null ? 'preço da despesca' : 'pela previsão'}</small></>}</td>
              <td className="n">{x.valor != null && x.kg ? n(x.valor / x.kg, 2) : '–'}</td>
              <td><small>{x.lancado_por || ''}</small></td>
            </tr>))}</tbody>
          <tfoot><tr><td><b>Total</b></td><td colSpan={3}>{lista.length} despesca(s)</td><td className="n"><b>{n(tot.kg)} kg</b></td><td colSpan={6} />
            <td className="n"><b>R$ {n(tot.v, 2)}</b></td><td className="n">{tot.kg ? n(tot.v / tot.kg, 2) : '–'}</td><td /></tr></tfoot>
        </table></div>)}
      <p className="p-nota">Valor = notas fiscais autorizadas da despesca; despescas antigas, o faturamento do Meu Pescado; sem nota, preço da previsão × kg.</p>
    </section>
  )
}

function ListaPrevisoes({ previsoes, viveiros, clientes, onNova, onLancar, onCancelar }) {
  const [cancelar, setCancelar] = useState(null)
  const totKg = previsoes.reduce((s, p) => s + p.biomassa_prev_kg, 0)
  const totR = previsoes.reduce((s, p) => s + (p.preco_kg_prev != null ? p.biomassa_prev_kg * p.preco_kg_prev : 0), 0)
  const viv = (p) => viveiros.find((v) => v.ciclo?.id === p.ciclo_id)
  return (<>
    {previsoes.length > 0 && (
      <div className="resultado"><span>Previsto</span><b>{fmt(totKg, 0)} kg</b><small>{previsoes.length} previsão(ões) · {reais(totR)}</small></div>
    )}
    <ul className="previsoes">
      {previsoes.length === 0 && <li className="vazio">Nenhuma despesca prevista.</li>}
      {previsoes.map((p) => {
        const v = viv(p)
        const diasAte = diasEntre(hoje(), p.data_prevista)
        const diasCult = v?.ciclo?.data_povoamento ? diasEntre(v.ciclo.data_povoamento, p.data_prevista) : null
        return (
          <li key={p.id} className={diasAte < 0 ? 'atrasada' : ''}>
            <div className="prev-topo"><b>{v?.codigo || '?'}</b>
              <span>{dataBR(p.data_prevista)} · {diasAte === 0 ? 'hoje' : diasAte > 0 ? `em ${diasAte} dia(s)` : `atrasada ${-diasAte} dia(s)`}</span></div>
            <div className="prev-cliente">{clientes.find((c) => c.id === p.cliente_id)?.nome || 'Sem cliente definido'}</div>
            <div className="prev-nums">
              <div><span>Quantidade</span><b>{fmt(p.biomassa_prev_kg, 0)} kg</b></div>
              <div><span>Peso médio</span><b>{fmt(p.peso_medio_prev_g, 1)} g</b></div>
              <div><span>Preço</span><b>{p.preco_kg_prev != null ? `${reais(p.preco_kg_prev)}/kg` : '–'}</b></div>
              <div><span>Valor</span><b>{p.preco_kg_prev != null ? reais(p.biomassa_prev_kg * p.preco_kg_prev) : '–'}</b></div>
              {p.vencimento && <div><span>Vencimento</span><b>{dataBR(p.vencimento)}</b></div>}
            </div>
            {diasCult != null && <small>{diasCult} dias de cultivo na data{diasCult >= 110 ? ' — acima de 110 dias' : ''}</small>}
            <div className="prev-acoes">
              <button type="button" className="primario" onClick={() => onLancar(p)}>Lançar despesca</button>
              <BotaoPedido p={p} />
              <button type="button" className="excluir" onClick={() => (cancelar === p.id ? onCancelar(p) : setCancelar(p.id))}>
                {cancelar === p.id ? 'Confirmar cancelamento' : 'Cancelar'}</button>
            </div>
          </li>
        )
      })}
    </ul>
    <button type="button" className="primario" onClick={onNova}>+ Nova previsão de despesca</button>
  </>)
}

// Pedido de venda em PDF (gerado no servidor a partir da previsão gravada)
function BotaoPedido({ p }) {
  const [estado, setEstado] = useState(null)
  if (MODO_DEMO) return null
  const gerar = async () => {
    setEstado('gerando')
    try {
      const r = await nfe('pedido', { previsao_id: p.id })
      const bin = Uint8Array.from(atob(r.pdf_base64), (c) => c.charCodeAt(0))
      baixarArquivo(r.nome, new Blob([bin], { type: 'application/pdf' }))
      setEstado(null)
    } catch (e) { setEstado(e.message) }
  }
  return <>
    <button type="button" className="mais" disabled={estado === 'gerando'} onClick={gerar}>{estado === 'gerando' ? 'Gerando…' : `📄 Pedido${p.numero ? ' nº ' + p.numero : ''} (PDF)`}</button>
    {estado && estado !== 'gerando' && <small className="aviso-sem-plano">{estado}</small>}
  </>
}

function FormPrevisao({ viveiros, clientes, onSalvar, tabela }) {
  const [vid, setVid] = useState(null)
  const [cliente, setCliente] = useState(null)
  const [novoCli, setNovoCli] = useState(false)
  const [nomeCli, setNomeCli] = useState('')
  const [telCli, setTelCli] = useState('')
  const [busca, setBusca] = useState('')
  const [data, setData] = useState(hoje())
  const [kg, setKg] = useState('')
  const [peso, setPeso] = useState('')
  const [preco, setPreco] = useState('')
  const [obs, setObs] = useState('')
  const [venc, setVenc] = useState('')
  const [precoEditado, setPrecoEditado] = useState(false)
  const v = viveiros.find((x) => x.id === vid)
  const maisDias = (d, n) => { const t = new Date(d + 'T12:00:00'); t.setDate(t.getDate() + n); return t.toISOString().slice(0, 10) }
  const jaPrevisto = v ? v.previsoes.reduce((s, p) => s + p.biomassa_prev_kg, 0) : 0
  useEffect(() => {
    if (!v) return
    const sugest = v.biomassaPrevista != null ? Math.max(0, Math.round((v.biomassaPrevista - jaPrevisto) / 10) * 10) : null
    setKg(sugest ? String(sugest) : '')
    setPeso(v.ultimaBio ? String(Math.round(v.ultimaBio.peso_medio_g * 10) / 10).replace('.', ',') : '')
    setPrecoEditado(false)
  }, [vid]) // eslint-disable-line
  // preço sugerido pela tabela (base a 10 g ± R$ por grama) conforme o peso previsto, até o gestor digitar outro
  useEffect(() => {
    if (precoEditado) return
    const pt = precoTabela(tabela, num(peso))
    setPreco(pt != null ? String(Math.round(pt * 100) / 100).replace('.', ',') : '')
  }, [peso, precoEditado]) // eslint-disable-line
  const k = num(kg), g = num(peso), r = num(preco)
  const diasCult = v?.ciclo?.data_povoamento ? diasEntre(v.ciclo.data_povoamento, data) : null
  const lista = clientes.filter((c) => !busca || c.nome.toLowerCase().includes(busca.toLowerCase()))
  const nomeNovo = nomeCli.trim().replace(/\s+/g, ' ')
  const repetido = clientes.some((c) => c.nome.toLowerCase() === nomeNovo.toLowerCase())
  const alertas = []
  if (v && k > 0 && v.biomassaPrevista != null && k + jaPrevisto > v.biomassaPrevista * 1.1)
    alertas.push(`Acima da biomassa estimada do ${v.codigo} (${fmt(v.biomassaPrevista, 0)} kg${jaPrevisto ? `, já previsto ${fmt(jaPrevisto, 0)} kg` : ''}).`)
  if (diasCult != null && diasCult >= 110) alertas.push(`Na data o ${v.codigo} terá ${diasCult} dias de cultivo — as despescas com 110 dias ou mais foram quase todas negativas.`)
  if (g > 0 && v?.ultimaBio && g < v.ultimaBio.peso_medio_g * 0.95) alertas.push(`Peso previsto menor que a última biometria (${fmt(v.ultimaBio.peso_medio_g, 2)} g).`)
  if (g > 45) alertas.push('Peso médio acima de 45 g — confira se está em gramas.')
  if (v && !cliente && !(novoCli && nomeNovo.length >= 2)) alertas.push('Sem cliente definido.')
  if (v && preco === '') alertas.push('Sem preço por kg: o valor previsto fica em branco.')
  const pronto = v && data && k > 0 && g > 0 && g < 100 && !Number.isNaN(r) && !(novoCli && (nomeNovo.length < 2 || repetido))
  const salvar = () => {
    const base = { ciclo_id: v.ciclo.id, data_prevista: data, biomassa_prev_kg: k, peso_medio_prev_g: g,
      preco_kg_prev: r == null ? null : r, status: 'aberta', observacao: obs.trim() || null, vencimento: venc || null }
    if (novoCli) {
      const cid = uuid()
      return onSalvar('previsao', null, [
        { tipo: 'cliente', id: cid, dados: { nome: nomeNovo, telefone: telCli.trim() || null } },
        { tipo: 'previsao', dados: { ...base, cliente_id: cid } },
      ])
    }
    return onSalvar('previsao', { ...base, cliente_id: cliente })
  }
  return (<>
    <EscolhaViveiro viveiros={viveiros} valor={vid} onChange={setVid} />
    {v && (<>
      <div className="contexto">
        <div><span>Cultivo hoje</span><b>{v.dias} dias</b></div>
        <div><span>Peso atual</span><b>{v.ultimaBio ? `${fmt(v.ultimaBio.peso_medio_g, 2)} g` : '–'}</b></div>
        <div><span>Biomassa est.</span><b>{v.biomassaPrevista != null ? `${fmt(v.biomassaPrevista, 0)} kg` : '–'}</b></div>
        {jaPrevisto > 0 && <small>Já previsto para este viveiro: {fmt(jaPrevisto, 0)} kg</small>}
        {v.biomassaPrevista == null && <small>Sem biomassa estimada: informe a sobrevivência no plano de ração.</small>}
      </div>
      <fieldset className="campo"><legend>Cliente</legend>
        {!novoCli && clientes.length > 8 && <input className="busca" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar cliente" />}
        {!novoCli && (
          <div className="lista-opcoes">
            {lista.slice(0, 12).map((c) => (
              <button key={c.id} type="button" className={cliente === c.id ? 'sel' : ''} onClick={() => setCliente(cliente === c.id ? null : c.id)}>
                <span className="nome-prod">{c.nome}</span>{c.telefone && <small className="saldo">{c.telefone}</small>}</button>
            ))}
          </div>
        )}
        {novoCli ? (<>
          <input value={nomeCli} onChange={(e) => setNomeCli(e.target.value)} placeholder="Nome do cliente" />
          {repetido && <p className="dica esq aviso-sem-plano">Já existe um cliente com esse nome.</p>}
          <input value={telCli} onChange={(e) => setTelCli(e.target.value)} placeholder="Telefone (opcional)" inputMode="tel" />
          <button type="button" className="mais" onClick={() => setNovoCli(false)}>Escolher cliente da lista</button>
        </>) : <button type="button" className="mais" onClick={() => { setNovoCli(true); setCliente(null) }}>+ Cliente novo</button>}
      </fieldset>
      <label className="campo"><span>Data prevista</span>
        <input type="date" value={data} min={hoje()} onChange={(e) => setData(e.target.value)} /></label>
      <div className="duas">
        <CampoNum rotulo="Quantidade prevista" valor={kg} onChange={setKg} sufixo="kg" />
        <CampoNum rotulo="Peso médio previsto" valor={peso} onChange={setPeso} sufixo="g" />
      </div>
      <CampoNum rotulo={precoEditado ? 'Preço previsto' : 'Preço previsto (pela tabela)'} valor={preco} onChange={(x) => { setPrecoEditado(true); setPreco(x) }} sufixo="R$/kg" />
      {k > 0 && (
        <div className="resultado"><span>Valor previsto</span><b>{r > 0 ? reais(k * r) : '–'}</b>
          <small>{g > 0 ? `${mil(Math.round(k * 1000 / g))} camarões · ` : ''}{diasCult != null ? `${diasCult} dias de cultivo na data` : ''}</small></div>
      )}
      <label className="campo"><span>Vencimento do pagamento (vai para a nota e para o Apresenta.me)</span>
        <input type="date" value={venc} min={data} onChange={(e) => setVenc(e.target.value)} /></label>
      <div className="chips">
        {[['À vista', 0], ['7 dias', 7], ['15 dias', 15], ['30 dias', 30]].map(([t, n]) => (
          <button key={t} type="button" className={venc === maisDias(data, n) ? 'sel' : ''} onClick={() => setVenc(maisDias(data, n))}>{t}</button>))}
      </div>
      <label className="campo"><span>Observação</span>
        <textarea rows={2} value={obs} onChange={(e) => setObs(e.target.value)} placeholder="Condições, classificação, frete…" /></label>
    </>)}
    {v && <Salvar pronto={pronto} alertas={alertas} onSalvar={salvar} />}
  </>)
}

// ---------- Troca de senha (precisa de sinal) ----------
function TrocarSenha({ online, onFim }) {
  const [s1, setS1] = useState('')
  const [s2, setS2] = useState('')
  const [msg, setMsg] = useState(null)
  const [aguarde, setAguarde] = useState(false)
  const erro = s1 && s1.length < 8 ? 'A senha precisa de pelo menos 8 caracteres.' : s2 && s1 !== s2 ? 'As senhas não conferem.' : null
  const salvar = async () => {
    setAguarde(true)
    const { error } = await supabase.auth.updateUser({ password: s1 })
    setAguarde(false)
    if (error) setMsg({ tipo: 'erro', texto: 'Não foi possível trocar a senha: ' + error.message })
    else { setMsg({ tipo: 'ok', texto: 'Senha trocada.' }); setS1(''); setS2(''); setTimeout(onFim, 1500) }
  }
  return (
    <div className="etapa">
      <b>Trocar senha</b>
      <label className="campo"><span>Nova senha</span>
        <input type="password" value={s1} onChange={(e) => setS1(e.target.value)} autoComplete="new-password" /></label>
      <label className="campo"><span>Repita a nova senha</span>
        <input type="password" value={s2} onChange={(e) => setS2(e.target.value)} autoComplete="new-password" /></label>
      {erro && <p className="dica esq aviso-sem-plano">{erro}</p>}
      {msg && <p className={`dica esq ${msg.tipo === 'erro' ? 'aviso-sem-plano' : ''}`}>{msg.texto}</p>}
      <button className="primario" disabled={!online || aguarde || !s1 || erro || s1 !== s2} onClick={salvar}>
        {!online ? 'Sem sinal' : aguarde ? 'Salvando…' : 'Salvar nova senha'}</button>
    </div>
  )
}

// ---------- Equipe (gestor): cadastro de usuários, com ou sem e-mail ----------
const senhaSugerida = () => String(Math.floor(100000 + Math.random() * 900000))
function TelaEquipe({ online }) {
  const [lista, setLista] = useState(null)
  const [erro, setErro] = useState(null)
  const [novo, setNovo] = useState(false)
  const [entregar, setEntregar] = useState(null)   // {nome, login, senha} para mostrar ao gestor
  const [aberto, setAberto] = useState(null)
  const carregar = useCallback(async () => {
    setErro(null)
    try { setLista((await equipe('listar')).usuarios) } catch (e) { setErro(e.message) }
  }, [])
  useEffect(() => { if (online) carregar() }, [online, carregar])
  // devolve true se deu certo; o erro aparece no topo da tela
  const acao = async (a, dados, msgOk) => {
    setErro(null)
    try { await equipe(a, dados); if (msgOk) setEntregar(msgOk); setAberto(null); await carregar(); return true } catch (e) { setErro(e.message); return false }
  }
  if (!online) return <p className="dica">A equipe só pode ser administrada com sinal de internet.</p>
  return (
    <div className="form">
      {entregar && (
        <div className="etapa aberta"><b>Entregue ao funcionário</b>
          <span>{entregar.nome}: usuário <b className="cod">{entregar.login}</b> · senha <b className="cod">{entregar.senha}</b></span>
          <small>Anote agora — a senha não aparece de novo. Ele pode trocar em Lançamentos › Trocar senha.</small>
          <button type="button" className="mais" onClick={() => setEntregar(null)}>Ok, anotei</button>
        </div>
      )}
      {erro && <p className="dica esq aviso-sem-plano">{erro}</p>}
      {novo ? <FormUsuario onCancelar={() => setNovo(false)}
          onCriar={async (d) => {
            const login = d.login.includes('@') ? d.login.trim().toLowerCase() : normalizaLogin(d.login)
            if (await acao('criar', d, { nome: d.nome, login, senha: d.senha })) setNovo(false)
          }} />
        : <button type="button" className="primario" onClick={() => setNovo(true)}>+ Novo usuário</button>}
      {lista == null && !erro && <p className="dica">Carregando…</p>}
      <ul className="lista-equipe">
        {(lista || []).map((u) => (
          <li key={u.id} className={u.ativo ? '' : 'inativo'}>
            <button type="button" className="linha-u" onClick={() => setAberto(aberto === u.id ? null : u.id)}>
              <div><b>{u.nome}{u.eu ? ' (você)' : ''}</b><small>{u.login} · {u.ultimo_acesso ? `último acesso ${dataBR(u.ultimo_acesso.slice(0, 10))}` : 'nunca entrou'}</small></div>
              <em className={`perfil ${u.perfil || ''}`}>{u.ativo ? ({ admin: 'Admin', gestor: 'Gestor', campo: 'Campo' }[u.perfil] || 'Sem perfil') : 'Desativado'}</em>
            </button>
            {aberto === u.id && (
              <div className="u-acoes">
                <button type="button" onClick={() => { const sn = senhaSugerida(); acao('senha', { user_id: u.id, senha: sn }, { nome: u.nome, login: u.login, senha: sn }) }}>Gerar nova senha</button>
                {!u.eu && ['campo', 'gestor', 'admin'].filter((pf) => pf !== u.perfil).map((pf) => (
                  <button key={pf} type="button" onClick={() => acao('alterar', { user_id: u.id, perfil: pf })}>Tornar {pf}</button>))}
                {!u.eu && <button type="button" className={u.ativo ? 'perigo' : ''} onClick={() => acao('ativo', { user_id: u.id, ativo: !u.ativo })}>
                  {u.ativo ? 'Desativar acesso' : 'Reativar acesso'}</button>}
              </div>
            )}
          </li>
        ))}
      </ul>
      <p className="dica">Funcionário sem e-mail entra com o <b>usuário</b> e a senha. Desativar bloqueia o acesso sem apagar os lançamentos dele.</p>
    </div>
  )
}

function FormUsuario({ onCriar, onCancelar }) {
  const [nome, setNome] = useState('')
  const [login, setLogin] = useState('')
  const [editouLogin, setEditouLogin] = useState(false)
  const [senha, setSenha] = useState(senhaSugerida)
  const [perfil, setPerfil] = useState('campo')
  const [aguarde, setAguarde] = useState(false)
  // sugere o usuário a partir do nome: "João da Silva" -> "joao.silva"
  const sugerido = (() => { const p = normalizaLogin(nome).split('.').filter((x) => x && !['da', 'de', 'do', 'das', 'dos', 'e'].includes(x)); return p.length > 1 ? `${p[0]}.${p[p.length - 1]}` : p[0] || '' })()
  const lg = editouLogin ? login : sugerido
  const lgOk = lg.includes('@') ? /\S+@\S+\.\S+/.test(lg) : normalizaLogin(lg).length >= 3
  return (
    <div className="etapa">
      <b>Novo usuário</b>
      <label className="campo"><span>Nome</span>
        <input value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Ex.: João da Silva" /></label>
      <label className="campo"><span>Usuário para entrar (ou e-mail, se tiver)</span>
        <input value={lg} onChange={(e) => { setEditouLogin(true); setLogin(e.target.value) }} autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="joao.silva" /></label>
      {lg && !lg.includes('@') && normalizaLogin(lg) !== lg && <small className="dica esq">Vai ficar: <b>{normalizaLogin(lg)}</b></small>}
      <label className="campo"><span>Senha provisória (mín. 6)</span>
        <input value={senha} onChange={(e) => setSenha(e.target.value)} autoCapitalize="none" autoCorrect="off" spellCheck={false} /></label>
      <Alternar opcoes={[['campo', 'Campo'], ['gestor', 'Gestor'], ['admin', 'Admin']]} valor={perfil} onChange={setPerfil} />
      <small className="dica esq">{{ campo: 'Campo: trato, bandejas, biometria, água, ocorrências e insumos.',
        gestor: 'Gestor: tudo do campo + plano de ração, ciclos, despesca, previsões, estoque e painel.',
        admin: 'Admin: tudo do gestor + equipe e correção/exclusão de registros.' }[perfil]}</small>
      <button type="button" className="primario" disabled={aguarde || nome.trim().length < 2 || !lgOk || senha.length < 6}
        onClick={async () => { setAguarde(true); await onCriar({ nome: nome.trim(), login: lg, senha, perfil }); setAguarde(false) }}>
        {aguarde ? 'Criando…' : 'Criar usuário'}</button>
      <button type="button" className="mais" onClick={onCancelar}>Cancelar</button>
    </div>
  )
}
