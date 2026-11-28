import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { localNavigation, verifyLocalCertificate } from '../desktop/security.mjs';
import { ensureCertificates } from '../src/certificates.mjs';

test('desktop navigation stays within the exact local origin and known views', () => {
  assert.equal(localNavigation('https://localhost:8443/studio', 8443), true);
  assert.equal(localNavigation('https://localhost:8443/view', 8443), true);
  for (const url of [
    'https://localhost:8443.evil.test/studio',
    'https://evil.test/',
    'http://localhost:8443/studio',
    'https://localhost:8444/studio',
    'https://localhost:8443/phone',
    'file:///C:/secret',
  ])
    assert.equal(localNavigation(url, 8443), false);
});
test('desktop certificate trust is pinned to the current local leaf and private CA', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'ada-desktop-tls-'));
  try {
    const a = await ensureCertificates(path.join(dir, 'a'), []);
    const b = await ensureCertificates(path.join(dir, 'b'), []);
    assert.equal(verifyLocalCertificate('localhost', a.cert, a.cert, a.ca), true);
    assert.equal(verifyLocalCertificate('evil.test', a.cert, a.cert, a.ca), false);
    assert.equal(verifyLocalCertificate('localhost', b.cert, a.cert, a.ca), false);
    assert.equal(verifyLocalCertificate('localhost', a.cert, a.cert, b.ca), false);
    assert.equal(
      verifyLocalCertificate('localhost', a.cert, a.cert, a.ca, Date.now() + 400 * 86400000),
      false,
    );
    assert.equal(verifyLocalCertificate('localhost', 'invalid', a.cert, a.ca), false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
