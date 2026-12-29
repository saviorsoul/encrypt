pm.test(
  '200 + incoming request carries A full key record (requests surface)',
  () => {
    pm.expect(pm.response.code).to.eql(200);
    const body = pm.response.json();
    const mine = (body.incoming || []).find(
      (r) => r.requesterKeyId === pm.variables.get('senderKeyId'),
    );
    pm.expect(mine, 'A pending request present in B incoming').to.be.an(
      'object',
    );
    pm.expect(mine.mlDsaPublicKey).to.eql(pm.variables.get('mlDsaPublicKey'));
    pm.expect(mine.mlKemPublicKey).to.eql(pm.variables.get('mlKemPublicKey'));
    pm.expect(mine.bindingCredential).to.eql(
      pm.variables.get('bindingCredential'),
    );
    console.log('A key record distributed in incoming requests ✓');
  },
);
