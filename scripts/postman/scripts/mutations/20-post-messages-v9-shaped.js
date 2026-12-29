const body = JSON.parse(pm.variables.get('sampleMessageBody'));
delete body.senderMlDsaPublicKey;
body.version = 9;
body.wrap = 'ephemeral-sender-ecdhe-hkdf-aes';
body.senderPublicJwk = {
  kty: 'EC',
  crv: 'P-256',
  x: 'A'.repeat(43),
  y: 'B'.repeat(43),
};
body.ephemeralPublicKey = {
  kty: 'EC',
  crv: 'P-256',
  x: 'C'.repeat(43),
  y: 'D'.repeat(43),
};
for (const entry of Object.values(body.keyManifest)) {
  delete entry.kemCiphertext;
  delete entry.keyId;
}
pm.request.body.update({ mode: 'raw', raw: JSON.stringify(body) });
