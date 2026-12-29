const share = JSON.parse(pm.variables.get('sampleShareBody'));
pm.request.body.update({
  mode: 'raw',
  raw: JSON.stringify({ shares: [share] }),
});
