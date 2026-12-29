pm.test(
  '200 + friend full key record distributed (friendships surface)',
  () => {
    pm.expect(pm.response.code).to.eql(200);
    const list = pm.response.json();
    const friend = list.find(
      (f) => f.friendKeyId === pm.variables.get('friendKeyId'),
    );
    pm.expect(friend, 'B present in A friendship list').to.be.an('object');
    pm.expect(friend.mlDsaPublicKey).to.eql(
      pm.variables.get('friendMlDsaPublicKey'),
    );
    pm.expect(friend.mlKemPublicKey).to.eql(
      pm.variables.get('friendMlKemPublicKey'),
    );
    pm.expect(friend.bindingCredential).to.eql(
      pm.variables.get('friendBindingCredential'),
    );
    console.log('B key record distributed in A friendships ✓');
  },
);
