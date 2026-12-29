pm.test('201 + invitation token captured', () => {
  pm.expect(pm.response.code).to.eql(201);
  const body = pm.response.json();
  pm.expect(body.token, 'token present').to.be.a('string').and.not.empty;
  pm.collectionVariables.set('invitationToken', body.token);
  console.log(
    'invitationToken captured; inviterKeyId=' +
      body.inviterKeyId +
      ' status=' +
      body.status,
  );
});
