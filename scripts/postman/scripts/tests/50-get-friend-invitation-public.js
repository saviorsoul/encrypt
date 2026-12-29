pm.test(
  '200 + inviter key record distributed (public invitation surface)',
  () => {
    pm.expect(pm.response.code).to.eql(200);
    const body = pm.response.json();
    pm.expect(body.inviterKeyId).to.eql(pm.variables.get('senderKeyId'));
    pm.expect(body.inviterMlDsaPublicKey).to.eql(
      pm.variables.get('mlDsaPublicKey'),
    );
    pm.expect(body.inviterMlKemPublicKey).to.eql(
      pm.variables.get('mlKemPublicKey'),
    );
    pm.expect(body.inviterBindingCredential).to.eql(
      pm.variables.get('bindingCredential'),
    );
    console.log(
      'A registered key record distributed to the public invitation ✓',
    );
  },
);
