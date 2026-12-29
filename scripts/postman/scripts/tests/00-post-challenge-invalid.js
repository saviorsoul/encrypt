pm.test('400 Bad Request', () => {
  pm.expect(pm.response.code).to.eql(400);
});
