pm.test(
  '204 (leftover removed) or 404 (nothing to clean) — folder is self-healing',
  () => {
    const code = pm.response.code;
    pm.expect(
      [204, 404],
      'unexpected status — is A registered? run folder 15 first',
    ).to.include(code);
    if (code === 204) {
      console.log(
        'pre-cleanup: removed a leftover friendship from an interrupted run',
      );
    } else {
      console.log('pre-cleanup: no friendship existed — nothing to clean');
    }
  },
);
