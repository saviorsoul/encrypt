pm.test('204 — friendship removed (folder is re-runnable)', () => {
  pm.expect(pm.response.code).to.eql(204);
  console.log('cleanup done — rerun this folder from the first request');
});
