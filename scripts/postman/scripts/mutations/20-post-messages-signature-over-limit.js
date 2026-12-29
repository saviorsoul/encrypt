const body = JSON.parse(pm.variables.get('sampleMessageBody'));
body.senderSignature = 'A'.repeat(4413);
pm.request.body.update({ mode: 'raw', raw: JSON.stringify(body) });
