import { X509Certificate } from 'node:crypto';

export function localNavigation(url, port) {
  try {
    const parsed = new URL(url);
    return (
      parsed.origin === `https://localhost:${port}` &&
      ['/', '/studio', '/view'].includes(parsed.pathname)
    );
  } catch {
    return false;
  }
}

// Trust only this application's current local leaf, signed by its own private CA.
// This does not install a system CA or disable verification for other servers.
export function verifyLocalCertificate(hostname, presented, leafPem, caPem, now = Date.now()) {
  try {
    const leaf = new X509Certificate(leafPem);
    const actual = new X509Certificate(presented);
    const ca = new X509Certificate(caPem);
    return (
      hostname === 'localhost' &&
      leaf.fingerprint256 === actual.fingerprint256 &&
      leaf.checkHost('localhost') === 'localhost' &&
      leaf.verify(ca.publicKey) &&
      ca.ca &&
      ca.verify(ca.publicKey) &&
      Date.parse(leaf.validFrom) <= now &&
      Date.parse(leaf.validTo) > now &&
      Date.parse(ca.validFrom) <= now &&
      Date.parse(ca.validTo) > now
    );
  } catch {
    return false;
  }
}
