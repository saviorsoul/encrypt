pm.test('201 Created', () => {
  pm.expect(pm.response.code).to.eql(201);
});
pm.test('returns nonce + expiresAt', () => {
  const body = pm.response.json();
  pm.expect(body).to.have.property('nonce');
  pm.expect(body).to.have.property('expiresAt');
});
const body = pm.response.json();
pm.collectionVariables.set('lastNonce', body.nonce);
pm.collectionVariables.set('lastNonceExpiresAt', String(body.expiresAt));
console.log('nonce=' + body.nonce);
console.log(
  'nonce captured for reference — the signing helper fetches its own fresh nonce per request',
);
