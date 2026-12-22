// Comunicação com a SEFAZ Virtual do RS (autoriza as NF-e de Sergipe): SOAP 1.2 com o certificado A1 do emitente (TLS mútuo).
import https from 'node:https'
import tls from 'node:tls'

const HOST = { 1: 'nfe.svrs.rs.gov.br', 2: 'nfe-homologacao.svrs.rs.gov.br' }
const SERVICOS = {
  status:      { path: '/ws/NfeStatusServico/NfeStatusServico4.asmx', ws: 'NFeStatusServico4', metodo: 'nfeStatusServicoNF' },
  autorizacao: { path: '/ws/NfeAutorizacao/NFeAutorizacao4.asmx', ws: 'NFeAutorizacao4', metodo: 'nfeAutorizacaoLote' },
  retorno:     { path: '/ws/NfeRetAutorizacao/NFeRetAutorizacao4.asmx', ws: 'NFeRetAutorizacao4', metodo: 'nfeRetAutorizacaoLote' },
  consulta:    { path: '/ws/NfeConsulta/NfeConsulta4.asmx', ws: 'NFeConsultaProtocolo4', metodo: 'nfeConsultaNF' },
  evento:      { path: '/ws/recepcaoevento/recepcaoevento4.asmx', ws: 'NFeRecepcaoEvento4', metodo: 'nfeRecepcaoEvento' },
  inutilizacao:{ path: '/ws/nfeinutilizacao/nfeinutilizacao4.asmx', ws: 'NFeInutilizacao4', metodo: 'nfeInutilizacaoNF' },
  // Ambiente Nacional (22/12/2026): notas emitidas contra o CNPJ da empresa e a manifestação do destinatário
  distribuicao:{ host: { 1: 'www1.nfe.fazenda.gov.br', 2: 'hom1.nfe.fazenda.gov.br' }, path: '/NFeDistribuicaoDFe/NFeDistribuicaoDFe.asmx',
                 ws: 'NFeDistribuicaoDFe', metodo: 'nfeDistDFeInteresse', embrulho: true },
  cadastro:    { host: { 1: 'cad.svrs.rs.gov.br', 2: 'cad-homologacao.svrs.rs.gov.br' }, path: '/ws/cadconsultacadastro/cadconsultacadastro4.asmx',
                 ws: 'CadConsultaCadastro4', metodo: 'consultaCadastro' },
  eventoAN:    { host: { 1: 'www.nfe.fazenda.gov.br', 2: 'hom1.nfe.fazenda.gov.br' }, path: '/NFeRecepcaoEvento4/NFeRecepcaoEvento4.asmx',
                 ws: 'NFeRecepcaoEvento4', metodo: 'nfeRecepcaoEvento' },
}

// Os servidores da SEFAZ usam certificados da cadeia ICP-Brasil, que não vêm na lista padrão do Node. Tentamos primeiro com a
// verificação normal; se a cadeia não for reconhecida, conectamos conferindo ao menos o nome do servidor (*.svrs.rs.gov.br) e
// registramos o emissor no log, para depois fixarmos a cadeia.
const ERROS_CADEIA = new Set(['UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY', 'SELF_SIGNED_CERT_IN_CHAIN',
  'DEPTH_ZERO_SELF_SIGNED_CERT', 'CERT_UNTRUSTED', 'UNABLE_TO_GET_ISSUER_CERT'])

function post(host, path, corpo, acao, cert, verificar) {
  return new Promise((resolve, reject) => {
    const req = https.request({
      host, path, method: 'POST', port: Number(process.env.NFE_SEFAZ_PORTA_TESTE || 443), timeout: 30000, agent: false,   // conexão nova: a conferência abaixo sempre roda
      key: cert.keyPem, cert: cert.certPem, rejectUnauthorized: verificar,
      headers: { 'Content-Type': `application/soap+xml; charset=utf-8; action="${acao}"`, 'Content-Length': Buffer.byteLength(corpo) },
    }, (res) => {
      let txt = ''
      res.setEncoding('utf8')
      res.on('data', (c) => (txt += c))
      res.on('end', () => {
        if (res.statusCode >= 500 && !/Envelope/i.test(txt)) return reject(new Error(`SEFAZ respondeu ${res.statusCode}`))
        resolve(txt)
      })
    })
    // só envia os dados depois de conferir o servidor (com ou sem a cadeia ICP-Brasil reconhecida, o nome tem que bater)
    req.on('socket', (sock) => sock.once('secureConnect', () => {
      const pc = sock.getPeerCertificate()
      const erro = tls.checkServerIdentity(host, pc)
      if (erro) return req.destroy(new Error('Servidor da SEFAZ com certificado de outro nome: ' + erro.message))
      if (!sock.authorized) console.log('[nfe] TLS sem cadeia reconhecida (' + sock.authorizationError + '); emissor:', JSON.stringify(pc?.issuer || {}))
      req.end(corpo)
    }))
    req.on('timeout', () => req.destroy(new Error('A SEFAZ não respondeu em 30 s')))
    req.on('error', reject)
  })
}

export async function chamar(servico, ambiente, xmlDados, cert) {
  const s = SERVICOS[servico]
  const host = process.env.NFE_SEFAZ_HOST_TESTE || (s.host || HOST)[ambiente]   // a variável só existe nos testes locais
  const ns = `http://www.portalfiscal.inf.br/nfe/wsdl/${s.ws}`
  const corpo = '<?xml version="1.0" encoding="utf-8"?><soap12:Envelope xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" ' +
    'xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:soap12="http://www.w3.org/2003/05/soap-envelope"><soap12:Body>' +
    (s.embrulho   // a Distribuição DF-e usa o formato antigo: a mensagem vai dentro do elemento do método
      ? `<${s.metodo} xmlns="${ns}"><nfeDadosMsg>${xmlDados}</nfeDadosMsg></${s.metodo}>`
      : `<nfeDadosMsg xmlns="${ns}">${xmlDados}</nfeDadosMsg>`) + '</soap12:Body></soap12:Envelope>'
  const acao = `${ns}/${s.metodo}`
  let resp
  try { resp = await post(host, s.path, corpo, acao, cert, true) } catch (e) {
    if (!ERROS_CADEIA.has(e.code)) throw e
    resp = await post(host, s.path, corpo, acao, cert, false)
  }
  // nfeResultMsg (SVRS), nfeDistDFeInteresseResult (DF-e) ou nfeRecepcaoEventoNFResult (eventos do Ambiente Nacional)
  const m = resp.match(/<nfeResultMsg[^>]*>([\s\S]*)<\/nfeResultMsg>/) || resp.match(/<\w+Result[^>]*>([\s\S]*)<\/\w+Result>/)
  if (!m) {
    const falha = (resp.match(/<(?:soap:|env:)?Text[^>]*>([\s\S]*?)<\/(?:soap:|env:)?Text>/) || resp.match(/<faultstring>([\s\S]*?)<\/faultstring>/) || [])[1]
    if (!falha) console.error('[nfe] resposta inesperada', servico, resp.slice(0, 1500))
    throw new Error('Resposta inesperada da SEFAZ' + (falha ? ': ' + falha : ': ' + resp.replace(/\s+/g, ' ').slice(0, 300)))
  }
  return m[1]
}

// leitura simples das respostas (as tags da SEFAZ não se repetem fora dos blocos que separamos)
export const campo = (xml, nome) => (String(xml).match(new RegExp(`<${nome}>([^<]*)</${nome}>`)) || [])[1] ?? null
export const bloco = (xml, nome) => (String(xml).match(new RegExp(`<${nome}[\\s>][\\s\\S]*?</${nome}>`)) || [])[0] ?? null
