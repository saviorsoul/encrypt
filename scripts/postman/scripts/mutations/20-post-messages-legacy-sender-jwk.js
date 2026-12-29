const body = JSON.parse(pm.variables.get('sampleMessageBody'));
body.senderPublicJwk = {
  kty: 'EC',
  crv: 'P-256',
  x: 'A'.repeat(43),
  y: 'B'.repeat(43),
};
pm.request.body.update({ mode: 'raw', raw: JSON.stringify(body) });
