pm.test('200 OK', () => {
  pm.expect(pm.response.code).to.eql(200);
});
pm.test('body reports ok', () => {
  pm.expect(pm.response.json()).to.have.property('status', 'ok');
});
