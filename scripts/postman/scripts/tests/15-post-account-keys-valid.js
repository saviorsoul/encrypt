pm.test(
  'reached an expected middleware layer (see console for interpretation)',
  () => {
    pm.expect([204, 400, 401, 403]).to.include(pm.response.code);
  },
);
