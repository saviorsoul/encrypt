pm.test(
  'B registration → 204 (credential verified against B public key)',
  () => {
    pm.expect(pm.response.code).to.eql(204);
    console.log(
      'friend ' +
        pm.variables.get('friendKeyId') +
        ' registered (upsert on re-run)',
    );
  },
);
