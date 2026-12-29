const body = JSON.parse(pm.variables.get('sampleShareBody'));
delete body.share.sharerMlDsaPublicKey;
body.share.sharerPublicJwk = {
  kty: 'EC',
  crv: 'P-256',
  x: 'A'.repeat(43),
  y: 'B'.repeat(43),
};
body.share.ephemeralPublicKey = {
  kty: 'EC',
  crv: 'P-256',
  x: 'C'.repeat(43),
  y: 'D'.repeat(43),
};
pm.request.body.update({ mode: 'raw', raw: JSON.stringify(body) });
