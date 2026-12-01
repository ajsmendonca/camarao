// Certificado A1 (.pfx): leitura com node-forge (aceita também os .pfx antigos com RC2/3DES que o OpenSSL 3 recusa),
// assinatura XMLDSig no padrão da NF-e (RSA-SHA1, C14N, enveloped) e cifragem para guardar no banco.
import crypto from 'node:crypto'
import forge from 'node-forge'
import { SignedXml } from 'xml-crypto'

export function lerPfx(pfxBuffer, senha) {
  let p12
  try {
    p12 = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(forge.util.createBuffer(pfxBuffer.toString('binary'))), String(senha))
  } catch (e) {
    throw new Error(/password|MAC/i.test(String(e.message)) ? 'Senha do certificado incorreta' : 'Arquivo de certificado inválido (use o .pfx/.p12 do certificado A1)')
  }
  const chaves = [...(p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[forge.pki.oids.pkcs8ShroudedKeyBag] || []),
    ...(p12.getBags({ bagType: forge.pki.oids.keyBag })[forge.pki.oids.keyBag] || [])]
  const certs = p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] || []
  const key = chaves[0]?.key
  if (!key) throw new Error('O arquivo não tem a chave privada do certificado')
  // o certificado do titular é o que tem a mesma chave pública da chave privada (os outros são da cadeia)
  const doTitular = certs.map((b) => b.cert).find((c) => c.publicKey.n && c.publicKey.n.equals(key.n)) || certs[0]?.cert
  if (!doTitular) throw new Error('O arquivo não tem o certificado')
  const cn = doTitular.subject.getField('CN')?.value || ''
  const cnpj = (cn.match(/(\d{14})/) || [])[1] || null
  return {
    keyPem: forge.pki.privateKeyToPem(key),
    certPem: forge.pki.certificateToPem(doTitular),
    titular: cn.replace(/:\d{11,14}$/, ''),
    cnpj,
    validoDe: doTitular.validity.notBefore,
    validoAte: doTitular.validity.notAfter,
  }
}

// assina o elemento com Id (infNFe, infEvento, infInut); a assinatura entra como último filho do pai
export function assinar(xml, elemento, { keyPem, certPem }) {
  const pai = { infNFe: 'NFe', infEvento: 'evento', infInut: 'inutNFe' }[elemento]
  const sig = new SignedXml({
    privateKey: keyPem,
    publicCert: certPem,
    signatureAlgorithm: 'http://www.w3.org/2000/09/xmldsig#rsa-sha1',
    canonicalizationAlgorithm: 'http://www.w3.org/TR/2001/REC-xml-c14n-20010315',
  })
  sig.addReference({
    xpath: `//*[local-name(.)='${elemento}']`,
    transforms: ['http://www.w3.org/2000/09/xmldsig#enveloped-signature', 'http://www.w3.org/TR/2001/REC-xml-c14n-20010315'],
    digestAlgorithm: 'http://www.w3.org/2000/09/xmldsig#sha1',
  })
  sig.computeSignature(xml, { location: { reference: `//*[local-name(.)='${pai}']`, action: 'append' } })
  return sig.getSignedXml()
}

// AES-256-GCM com a chave NFE_CHAVE (32 bytes em base64), que só existe no servidor
function chaveCripto() {
  const k = Buffer.from(process.env.NFE_CHAVE || '', 'base64')
  if (k.length !== 32) throw new Error('Servidor sem a chave NFE_CHAVE configurada')
  return k
}
export function cifrar(dados) {
  const iv = crypto.randomBytes(12)
  const c = crypto.createCipheriv('aes-256-gcm', chaveCripto(), iv)
  const corpo = Buffer.concat([c.update(Buffer.isBuffer(dados) ? dados : Buffer.from(String(dados), 'utf8')), c.final()])
  return Buffer.concat([iv, c.getAuthTag(), corpo]).toString('base64')
}
export function decifrar(texto) {
  const b = Buffer.from(texto, 'base64')
  const d = crypto.createDecipheriv('aes-256-gcm', chaveCripto(), b.subarray(0, 12))
  d.setAuthTag(b.subarray(12, 28))
  return Buffer.concat([d.update(b.subarray(28)), d.final()])
}
