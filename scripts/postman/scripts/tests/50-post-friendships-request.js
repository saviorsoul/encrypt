pm.test('201 + pending (invitation asserted, target registered)', () => {
  pm.expect(
    pm.response.code,
    '201 (a 409 means a leftover friendship — send the leading pre-cleanup request first)',
  ).to.eql(201);
  pm.expect(pm.response.json().status).to.eql('pending');
  console.log('A→B friendship request created (pending)');
});
