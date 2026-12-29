const body = JSON.parse(pm.variables.get('sampleMessageBody'));
body.senderMlDsaPublicKey = 'A'.repeat(100);
pm.request.body.update({ mode: 'raw', raw: JSON.stringify(body) });
