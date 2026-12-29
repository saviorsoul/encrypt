// Fetch fresh v3 auth headers from the local signing helper at send time.
// Start the helper first: node scripts/postman/signing-server.mjs (see scripts/postman/README.md)
const signingUrl =
  pm.variables.get('signingUrl') || 'http://localhost:7788/sign';
const fullUrl = pm.variables.replaceIn(pm.request.url.toString());
const method = pm.request.method;
let bodyText = '';
if (pm.request.body && pm.request.body.mode === 'raw') {
  bodyText = pm.variables.replaceIn(pm.request.body.raw || '');
}
pm.sendRequest(
  {
    url: signingUrl,
    method: 'POST',
    header: [{ key: 'Content-Type', value: 'application/json' }],
    body: {
      mode: 'raw',
      raw: JSON.stringify({
        url: fullUrl,
        method,
        body: bodyText,
        identity: 'friend',
      }),
    },
  },
  function (err, res) {
    if (err) {
      console.error(
        'signing helper unreachable — start it: node scripts/postman/signing-server.mjs',
      );
      return;
    }
    let h;
    try {
      h = res.json();
    } catch (e) {
      console.error('signing helper returned a non-JSON response');
      return;
    }
    if (h.error) {
      console.error('signing helper error: ' + h.error);
      return;
    }
    pm.request.headers.upsert({ key: 'X-Key-Id', value: h.keyId });
    pm.request.headers.upsert({ key: 'X-Public-Key', value: h.publicKey });
    pm.request.headers.upsert({
      key: 'X-Time-Slot',
      value: String(h.timeSlot),
    });
    pm.request.headers.upsert({ key: 'X-Nonce', value: h.nonce });
    pm.request.headers.upsert({ key: 'X-Signature', value: h.signature });
  },
);
