pm.test('403 Forbidden (inactive account)', () => {
  pm.expect(pm.response.code).to.eql(403);
  pm.expect(pm.response.text()).to.include('This account is inactive.');
});
