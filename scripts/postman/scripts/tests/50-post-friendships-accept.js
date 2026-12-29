pm.test('200 + accepted → mutual friendship established', () => {
  pm.expect(pm.response.code).to.eql(200);
  pm.expect(pm.response.json().status).to.eql('accepted');
  console.log('B accepted A request — A and B are now friends');
});
