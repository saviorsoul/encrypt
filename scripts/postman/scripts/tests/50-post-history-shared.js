pm.test('200 + friendship slice marked shared', () => {
  pm.expect(pm.response.code).to.eql(200);
  const result = pm.response.json();
  pm.expect(result.friendKeyId).to.eql(pm.variables.get('friendKeyId'));
  pm.expect(result.messageHistorySharedAt).to.be.a('string');
  pm.expect(
    Number.isNaN(Date.parse(result.messageHistorySharedAt)),
    'messageHistorySharedAt is a valid timestamp',
  ).to.be.false;
  console.log('history-shared: messageHistorySharedAt set ✓');
});
