pm.test(
  'reached an expected middleware layer (see console for interpretation)',
  () => {
    pm.expect([200, 201, 400, 401, 403, 404]).to.include(pm.response.code);
  },
);
