const body = JSON.parse(pm.variables.get('sampleMessageBody'));
for (const entry of Object.values(body.keyManifest)) {
  delete entry.kemCiphertext;
}
pm.request.body.update({ mode: 'raw', raw: JSON.stringify(body) });
