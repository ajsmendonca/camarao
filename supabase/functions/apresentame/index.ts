// Edge Function "apresentame": integração com o Apresenta.me (financeiro da Barra Maricultura).
// Sincronizar (padrão): copia os lançamentos (despesas e receitas) para financeiro_lancamentos e preenche fornecedores (pessoas das
// despesas) e clientes (pessoas das receitas), ligados por apresentame_person_id.
// Gravação (09/12/2026, pedido do Antônio) — só isto é gravado no Apresenta.me:
//   acao "contas":  lista as contas financeiras da Barra Maricultura (para escolher onde entra o dinheiro)
//   acao "receita": nota fiscal autorizada → contas a receber (plano Venda de camarão 16939, centro 765) com o cliente
//                   (procura pelo CNPJ/CPF; se não houver, cadastra) e o vencimento, e anexa o DANFE (PDF) e o XML
//   acao "anexos":  reenvia os anexos de uma nota já lançada
// Segredos (Supabase › Edge Functions › Secrets; nunca no app nem no chat):
//   APRESENTAME_URL    endereço base da API: https://api.apresenta.me (cadastrado em 24/11/2026)
//   APRESENTAME_TOKEN  chave de acesso (Authorization: Bearer; cadastrada pelo Antônio em 24/11/2026)
//   APRESENTAME_HEADER (opcional) nome do cabeçalho da chave; padrão "Authorization: Bearer <chave>"
import { createClient } from 'jsr:@supabase/supabase-js@2'

const EMPRESA = 1754                     // Barra Maricultura LTDA (business_id)
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' }
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

const PLANO_VENDA = 16939, CENTRO = 765

// chamada genérica (GET com params; POST/PUT com corpo JSON)
async function api(metodo: string, caminho: string, corpo?: unknown, params: Record<string, string | string[]> = {}) {
  const base = (Deno.env.get('APRESENTAME_URL') || '').replace(/\/+$/, '')
  const chave = Deno.env.get('APRESENTAME_TOKEN') || ''
  if (!base || !chave) throw new Error('Integração não configurada: faltam os segredos APRESENTAME_URL e/ou APRESENTAME_TOKEN no Supabase.')
  const qs = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) (Array.isArray(v) ? v : [v]).forEach((x) => qs.append(k, x))
  const cab = Deno.env.get('APRESENTAME_HEADER')
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (corpo !== undefined) headers['Content-Type'] = 'application/json'
  if (cab) headers[cab] = chave; else headers.Authorization = `Bearer ${chave}`
  const r = await fetch(`${base}${caminho}${qs.size ? '?' + qs : ''}`, { method: metodo, headers, body: corpo !== undefined ? JSON.stringify(corpo) : undefined })
  const texto = await r.text()
  let j: any = null
  try { j = JSON.parse(texto) } catch { /* resposta não-JSON */ }
  if (!r.ok) {
    const msg = j?.message || j?.error || texto.slice(0, 300)
    const det = j?.errors ? ' — ' + Object.entries(j.errors).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(' ') : JSON.stringify(v)}`).join('; ') : ''
    throw new Error(`Apresenta.me respondeu ${r.status}: ${msg}${det}`)
  }
  return j
}
const so = (x: unknown) => String(x ?? '').replace(/\D/g, '')
const dataBR = (d: string) => d.split('-').reverse().join('/')

// anexa PDF e XML: tenta por link temporário (fromUrl); se o Apresenta.me não guardar, manda o conteúdo em base64
// Anexa como o aplicativo do Apresenta.me (o mesmo que o Sistema de Vistos faz): 1) POST multipart em a.apresenta.me/upload → {file, name};
// 2) PUT /transactions/{id} com files [{..., response: {file, name}}]. Não repete arquivo que já está no lançamento (pelo nome).
// Se o upload falhar, tenta o anexo direto da API (fromUrl / data URL / binary), que recusa XML.
async function subir(a: { nome: string; tipo: string; dados: Uint8Array }) {
  const chave = Deno.env.get('APRESENTAME_TOKEN') || ''
  const cab = Deno.env.get('APRESENTAME_HEADER')
  const form = new FormData()
  form.append('file', new Blob([a.dados], { type: a.tipo }), a.nome)
  const r = await fetch(Deno.env.get('APRESENTAME_UPLOAD_URL') || 'https://a.apresenta.me/upload', {
    method: 'POST', headers: { Accept: 'application/json', ...(cab ? { [cab]: chave } : { Authorization: `Bearer ${chave}` }) }, body: form })
  const texto = await r.text()
  let j: any = null
  try { j = JSON.parse(texto) } catch { /* não-JSON */ }
  if (!r.ok) throw new Error(`envio de ${a.nome} respondeu ${r.status}: ${(j?.message || texto).slice(0, 160)}`)
  const resp = j?.data || j
  if (!resp?.file) throw new Error(`envio de ${a.nome} não devolveu o arquivo: ${texto.slice(0, 160)}`)
  const ext = a.nome.toLowerCase().split('.').pop()
  return { fileObject: true, size: a.dados.length, name: a.nome, type: a.tipo, success: true, extension: ext, ext, response: { file: resp.file, name: resp.name || a.nome } }
}
async function anexar(db: any, transacao: number, todos: { nome: string; tipo: string; dados: Uint8Array; descricao: string }[], pasta: string) {
  const lista = async () => ((await api('GET', `/transactions/${transacao}`, undefined, { 'include[]': ['files'] }))?.data?.files || []) as any[]
  const existentes = await lista()
  const tem = (fs: any[], nome: string) => fs.some((f) => f?.name === nome || f?.original_name === nome)
  const arquivos = todos.filter((a) => !tem(existentes, a.nome))
  if (!arquivos.length) return { ok: true, jaTinha: true }
  const falhas: string[] = []
  // 1) como o aplicativo
  try {
    const itens = []
    for (const a of arquivos) itens.push(await subir(a))
    if (existentes.length) {
      const completo = (await api('GET', `/transactions/${transacao}`))?.data
      await api('PUT', `/transactions/${transacao}`, { ...completo, files: [...(completo?.files || []), ...itens] })
    } else await api('PUT', `/transactions/${transacao}`, { files: itens })
    const depois = await lista()
    const faltam = arquivos.filter((a) => !tem(depois, a.nome))
    if (!faltam.length) return { ok: true, metodo: 'upload' }
    falhas.push('não apareceram: ' + faltam.map((a) => a.nome).join(', '))
  } catch (e) { falhas.push(String((e as Error).message || e)) }
  // 2) anexo direto da API (só o que ainda falta)
  const agora = await lista()
  const resto = arquivos.filter((a) => !tem(agora, a.nome))
  const links = []
  for (const a of resto) {
    const caminho = `${pasta}/${a.nome}`
    const { error } = await db.storage.from('notas').upload(caminho, a.dados, { contentType: a.tipo, upsert: true })
    if (error) { falhas.push('Não foi possível guardar o arquivo: ' + error.message); continue }
    const { data: sl } = await db.storage.from('notas').createSignedUrl(caminho, 3600)
    links.push({ fromUrl: sl?.signedUrl, name: a.nome, description: a.descricao })
  }
  for (const files of [links, resto.map((a) => ({ file: `data:${a.tipo};base64,${b64(a.dados)}`, name: a.nome, description: a.descricao }))]) {
    if (!files.length) break
    try {
      await api('PUT', `/transactions/${transacao}`, { files })
      if ((await lista()).length >= agora.length + resto.length) return { ok: true, metodo: 'api', avisos: falhas }
    } catch (e) { falhas.push(String((e as Error).message || e)) }
  }
  return { ok: false, erro: falhas.join(' | ') || 'o Apresenta.me não guardou os anexos' }
}
function b64(u: Uint8Array) { let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s) }
function deB64(s: string) { const b = atob(s); const u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u }

async function apresentame(caminho: string, params: Record<string, string | string[]>) {
  const base = (Deno.env.get('APRESENTAME_URL') || '').replace(/\/+$/, '')
  const chave = Deno.env.get('APRESENTAME_TOKEN') || ''
  if (!base || !chave) throw new Error('Integração não configurada: faltam os segredos APRESENTAME_URL e/ou APRESENTAME_TOKEN no Supabase.')
  const qs = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) (Array.isArray(v) ? v : [v]).forEach((x) => qs.append(k, x))
  const cab = Deno.env.get('APRESENTAME_HEADER')
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (cab) headers[cab] = chave; else headers.Authorization = `Bearer ${chave}`
  const r = await fetch(`${base}${caminho}?${qs}`, { headers })
  const texto = await r.text()
  if (!r.ok) throw new Error(`Apresenta.me respondeu ${r.status}: ${texto.slice(0, 300)}`)
  try { return JSON.parse(texto) } catch { throw new Error(`Resposta inesperada do Apresenta.me: ${texto.slice(0, 200)}`) }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })
  const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '')
  const { data: { user } } = await db.auth.getUser(token)
  if (!user) return json({ erro: 'Entre novamente.' }, 401)
  const { data: eu } = await db.from('perfis').select('perfil, nome').eq('user_id', user.id).maybeSingle()
  if (!['gestor', 'admin'].includes(eu?.perfil)) return json({ erro: 'Só gestor ou admin sincronizam com o Apresenta.me.' }, 403)
  const b = await req.json().catch(() => ({}))

  // ---------- gravação: contas, receita da nota fiscal, anexos ----------
  if (b.acao === 'contas') {
    // a chave pode não ter permissão de ver a configuração das contas: usa as contas da Barra Maricultura conhecidas (09/12/2026)
    let contas = [{ id: 5219, nome: 'Barra Maricultura - SICREDI', tipo: 'current_account' }, { id: 5220, nome: 'Barra Maricultura - BRADESCO', tipo: 'current_account' },
      { id: 5192, nome: 'BARRA MARICULTURA - Caixa Geral', tipo: 'box' }]
    try {
      const r = await api('GET', '/financial/config/accounts', undefined, { perPage: '50' })
      const l = (r.data || []).filter((c: any) => c.active && (c.business_id || []).includes(EMPRESA)).map((c: any) => ({ id: c.id, nome: c.description, tipo: c.type }))
      if (l.length) contas = l
    } catch { /* sem permissão: fica a lista conhecida */ }
    // confere, sem gravar, se a chave pode criar o contas a receber
    let pode_gravar = true, motivo = null
    try {
      await api('POST', '/transactions/simulate', { type: 'credit', mode: 'transaction', paid: false, business_id: EMPRESA, plan_id: PLANO_VENDA, cost_center_id: CENTRO,
        account_id: contas[0].id, date: new Date().toISOString().slice(0, 10), description: 'teste de permissão (não grava)', amount: 1, amount_primary: 1 })
    } catch (e) { pode_gravar = false; motivo = String((e as Error).message || e) }
    const { data: cfg } = await db.from('configuracoes').select('valor').eq('chave', 'apresentame_receita').maybeSingle()
    return json({ contas, padrao: cfg?.valor || null, pode_gravar, motivo })
  }
  if (b.acao === 'receita' || b.acao === 'anexos') {
    try {
      const { data: nota } = await db.from('notas_fiscais').select('*').eq('id', b.nota_id).maybeSingle()
      if (!nota) return json({ erro: 'Nota não encontrada.' }, 404)
      if (nota.ambiente !== 1 || nota.status !== 'autorizada') return json({ erro: 'Só nota autorizada em produção vai para o Apresenta.me.' }, 400)
      const arquivos = [
        ...(b.danfe_base64 ? [{ nome: `DANFE-NF${nota.numero}-serie${nota.serie}.pdf`, tipo: 'application/pdf', dados: deB64(b.danfe_base64), descricao: `DANFE da NF-e ${nota.numero}` }] : []),
        // o XML NÃO vai: o Apresenta.me recusa a extensão .xml em qualquer caminho (API direta e upload do aplicativo, como o Sistema de
        // Vistos faz) — testado em 10/12/2026 com .xml, .zip e .txt. A chave da NF-e vai nas observações do lançamento.
      ]
      if (b.acao === 'anexos') {
        if (!nota.apresentame_id) return json({ erro: 'Esta nota ainda não foi lançada no Apresenta.me.' }, 400)
        const an = await anexar(db, nota.apresentame_id, arquivos, nota.chave)
        return json({ ok: an.ok, apresentame_id: nota.apresentame_id, anexos: an })
      }
      if (nota.apresentame_id) return json({ erro: `Esta nota já está no Apresenta.me (lançamento #${nota.apresentame_id}).`, apresentame_id: nota.apresentame_id }, 409)
      const conta = Number(b.conta_id)
      if (!conta) return json({ erro: 'Escolha a conta onde o dinheiro vai entrar.' }, 400)
      const emissao = String(nota.emitida_em || nota.autorizada_em || new Date().toISOString()).slice(0, 10)
      const venc = /^\d{4}-\d{2}-\d{2}$/.test(b.vencimento || '') ? b.vencimento : (nota.pagamento?.vencimento || emissao)

      // cliente: ligado → procura pelo CNPJ/CPF → cadastra
      const de = nota.destinatario || {}
      const { data: cli } = nota.cliente_id ? await db.from('clientes').select('*').eq('id', nota.cliente_id).maybeSingle() : { data: null }
      let pessoa = cli?.apresentame_person_id || null
      const doc = so(de.documento || cli?.documento)
      if (!pessoa && doc) {
        const r = await api('GET', '/persons', undefined, { 'filter[tax_id]': doc, perPage: '5', fields: 'id,name,tax_id' })
        pessoa = (r.data || []).find((p: any) => so(p.tax_id) === doc)?.id || null
      }
      let pessoaNova = false
      if (!pessoa) {
        const nome = String(de.nome || cli?.nome || '').trim()
        if (!nome) return json({ erro: 'Nota sem nome do destinatário.' }, 400)
        const r = await api('POST', '/persons', {
          name: nome, juridical: doc.length === 14 ? 'J' : 'F', ...(doc ? { tax_id: doc } : {}), ...(doc.length === 14 ? { company_name: nome } : {}),
          ...(de.ie ? { state_inscription: String(de.ie), state_inscription_type: 'taxpayer' } : {}),
          notes: 'Cadastrado pelo sistema de produção da Barra Maricultura (cliente de nota fiscal de venda de camarão).',
        })
        pessoa = r?.data?.id || r?.id
        if (!pessoa) throw new Error('O Apresenta.me não devolveu o cadastro do cliente.')
        pessoaNova = true
      }
      if (cli && cli.apresentame_person_id !== pessoa) await db.from('clientes').update({ apresentame_person_id: pessoa }).eq('id', cli.id)

      // despesca (para a descrição)
      let ref = ''
      if (nota.despesca_id) {
        const { data: d } = await db.from('despescas').select('data, biomassa_kg, ciclos(codigo, viveiros(codigo))').eq('id', nota.despesca_id).maybeSingle()
        if (d) ref = ` — despesca ${(d as any).ciclos?.viveiros?.codigo || ''} ${dataBR(d.data)}, ${Number(d.biomassa_kg).toLocaleString('pt-BR')} kg`
      }
      const forma = ['ticket', 'pix', 'deposit', 'ted', 'cash', 'check', 'credit', 'debit'].includes(b.forma) ? b.forma : 'ticket'
      const valor = Number(nota.valor_total)
      const r = await api('POST', '/transactions', {
        type: 'credit', mode: 'transaction', paid: false, business_id: EMPRESA, plan_id: PLANO_VENDA, cost_center_id: CENTRO, account_id: conta,
        person_id: pessoa, date: venc, due_date: venc, competence: emissao, billing_method: forma, amount: valor, amount_primary: valor,
        description: `NF-e ${nota.numero} série ${nota.serie} — Venda de camarão${ref}`.slice(0, 250),
        notes: `Lançado pelo sistema de produção da Barra Maricultura por ${eu?.nome || ''} em ${new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 16).replace('T', ' ')}.\n` +
          `NF-e ${nota.numero} série ${nota.serie}, emitida em ${dataBR(emissao)}, protocolo ${nota.protocolo || ''}.\n[chave=${nota.chave}]`,
      })
      const tid = r?.data?.id || r?.id
      if (!tid) throw new Error('O Apresenta.me não devolveu o número do lançamento.')
      await db.from('notas_fiscais').update({ apresentame_id: tid, apresentame_em: new Date().toISOString(), apresentame_por: eu?.nome || null }).eq('id', nota.id)
      await db.from('configuracoes').upsert({ chave: 'apresentame_receita', valor: { conta_id: conta, forma } })
      await db.from('financeiro_lancamentos').upsert({ apresentame_id: tid, data: venc, competencia: emissao, tipo: 'credit', valor, plano_id: PLANO_VENDA,
        plano_nome: 'Venda de camarão', centro_custo_id: CENTRO, pessoa_id: pessoa, pessoa_nome: de.nome || cli?.nome || null, pago: false,
        descricao: `NF-e ${nota.numero} série ${nota.serie} — Venda de camarão${ref}`, atualizado_em: new Date().toISOString() }, { onConflict: 'apresentame_id' })
      const an = await anexar(db, tid, arquivos, nota.chave)
      const link = `https://a.apresenta.me/v/financial/extract?search[noDate]=1&search[advanced][smart]=${tid}&open=${tid}`
      return json({ ok: true, apresentame_id: tid, link, pessoa, pessoa_nova: pessoaNova, vencimento: venc, anexos: an })
    } catch (e) { return json({ erro: String((e as Error).message || e) }, 502) }
  }


  const { data: exec } = await db.from('integracao_execucoes').insert({ executado_por: eu?.nome }).select('id').single()
  const fim = async (ok: boolean, resumo: unknown, erro?: string) =>
    db.from('integracao_execucoes').update({ fim: new Date().toISOString(), ok, resumo, erro: erro || null }).eq('id', exec!.id)

  try {
    // desde quando: o pedido, ou 60 dias antes do lançamento mais recente já copiado, ou 01/01/2026
    let desde: string = b.desde
    if (!desde) {
      const { data: ult } = await db.from('financeiro_lancamentos').select('data').order('data', { ascending: false }).limit(1).maybeSingle()
      desde = ult?.data ? new Date(new Date(ult.data).getTime() - 60 * 864e5).toISOString().slice(0, 10) : '2026-01-01'
    }
    const linhas: Record<string, unknown>[] = []
    const pessoas = new Map<number, { nome: string; despesa: boolean; receita: boolean }>()
    let pagina = 1, ultima = 1
    do {
      const r = await apresentame('/transactions', {
        'filter[business_id]': String(EMPRESA), sort: '-date', page: String(pagina), perPage: '50',
        'include[]': ['plan', 'person'],
      })
      const dados = r.data || []
      ultima = r.last_page || 1
      let antigos = 0
      for (const t of dados) {
        if (!t.date || t.date < desde) { antigos++; continue }
        if (t.transfer_id) continue                              // transferências internas não são custo nem receita
        linhas.push({
          apresentame_id: t.id, data: t.date, competencia: t.competence || null, tipo: t.type, valor: Math.abs(Number(t.amount)),
          descricao: t.description || null, plano_id: t.plan_id || null, plano_nome: t.plan?.description || null,
          centro_custo_id: t.cost_center_id || null, pessoa_id: t.person_id || null, pessoa_nome: t.person?.name || null,
          pago: !!t.paid, observacoes: t.notes || null, atualizado_em: new Date().toISOString(),
        })
        if (t.person_id && t.person?.name) {
          const p = pessoas.get(t.person_id) || { nome: t.person.name, despesa: false, receita: false }
          if (t.type === 'debit') p.despesa = true; else p.receita = true
          pessoas.set(t.person_id, p)
        }
      }
      if (antigos === dados.length) break                        // página inteira mais antiga que "desde": acabou
      pagina++
    } while (pagina <= ultima && pagina <= 200)

    for (let i = 0; i < linhas.length; i += 500) {
      const { error } = await db.from('financeiro_lancamentos').upsert(linhas.slice(i, i + 500), { onConflict: 'apresentame_id' })
      if (error) throw error
    }
    // fornecedores (despesas) e clientes (receitas): liga pelo id do Apresenta.me; se já houver o mesmo nome sem ligação, liga
    const liga = async (tabela: string, id: number, nome: string) => {
      const { data: ja } = await db.from(tabela).select('id').eq('apresentame_person_id', id).maybeSingle()
      if (ja) { await db.from(tabela).update({ nome }).eq('id', ja.id); return 0 }
      const { data: mesmo } = await db.from(tabela).select('id').is('apresentame_person_id', null).ilike('nome', nome).limit(1).maybeSingle()
      if (mesmo) { await db.from(tabela).update({ apresentame_person_id: id }).eq('id', mesmo.id); return 0 }
      await db.from(tabela).insert({ id: crypto.randomUUID(), nome, apresentame_person_id: id })
      return 1
    }
    let novosF = 0, novosC = 0
    for (const [id, p] of pessoas) {
      if (p.despesa) novosF += await liga('fornecedores', id, p.nome)
      if (p.receita) novosC += await liga('clientes', id, p.nome)
    }
    const resumo = { desde, lancamentos: linhas.length, despesas: linhas.filter((l) => l.tipo === 'debit').length,
      receitas: linhas.filter((l) => l.tipo === 'credit').length, pessoas: pessoas.size, fornecedores_novos: novosF, clientes_novos: novosC, paginas: pagina }
    await fim(true, resumo)
    return json({ ok: true, ...resumo })
  } catch (e) {
    const msg = String((e as Error)?.message || e)
    await fim(false, null, msg)
    return json({ erro: msg }, 502)
  }
})
