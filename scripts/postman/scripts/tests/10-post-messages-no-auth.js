pm.test('401 Unauthorized', () => {
  pm.expect(pm.response.code).to.eql(401);
});
pm.test('error message explains missing headers', () => {
  pm.expect(pm.response.text()).to.include(
    'Missing or invalid API authentication headers.',
  );
});
