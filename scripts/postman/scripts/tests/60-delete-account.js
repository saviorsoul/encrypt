pm.test('204 No Content', () => {
  pm.expect(pm.response.code).to.eql(204);
  console.log(
    'account erased — this keyId is now permanently inactive; regenerate fixtures before reusing the collection',
  );
});
