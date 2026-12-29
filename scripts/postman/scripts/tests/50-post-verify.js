pm.test('helper verifies B binding credential → valid', () => {
  pm.expect(pm.response.code).to.eql(200);
  pm.expect(pm.response.json().valid).to.eql(true);
  console.log(
    '/verify: credential signature valid — clients can trust the distributed KEM key',
  );
});
