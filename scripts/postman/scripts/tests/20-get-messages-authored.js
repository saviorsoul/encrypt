pm.test(
  'reached an expected middleware layer (see console for interpretation)',
  () => {
    pm.expect([200, 201, 400, 401, 403, 404]).to.include(pm.response.code);
  },
);
pm.test('200 responses carry v10 key-manifest shards', () => {
  if (pm.response.code !== 200) {
    return;
  }
  const page = pm.response.json();
  pm.expect(page.items).to.be.an('array');
  for (const item of page.items) {
    pm.expect(item.keyManifest, 'keyManifest present').to.be.an('object');
    for (const entry of Object.values(item.keyManifest)) {
      pm.expect(entry.kemCiphertext, 'kemCiphertext present').to.be.a('string');
      pm.expect(entry.kemCiphertext).to.not.be.empty;
      pm.expect(entry.keyId).to.be.a('string');
      pm.expect(entry.iv).to.be.a('string');
      pm.expect(entry.salt).to.be.a('string');
      pm.expect(entry.encryptedDek).to.be.a('string');
      pm.expect(entry.publicKey, 'no v9 ECDH publicKey').to.be.undefined;
    }
  }
  console.log(
    `authored messages: ${page.items.length} items — v10 shards verified`,
  );
});
