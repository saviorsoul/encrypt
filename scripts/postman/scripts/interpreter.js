// Collection-level response interpreter for the current migration state.
// Strict per-request assertions live in each request's own Tests tab.
const s = pm.response.code;
const text = pm.response.text();
const name = pm.info.requestName;
const lines = [];
if (s === 204) {
  lines.push(
    '204 — registered or rotated: binding credential verified and the users row upserted (ADR 0028).',
  );
} else if (s === 200 || s === 201) {
  lines.push(
    'OK — auth (v3) + binding + schema + signature all passed end-to-end.',
  );
} else if (s === 401) {
  lines.push(
    '401 — auth headers missing/invalid/expired. The pre-request script signs at send time via the local signing helper — a 401 means the helper is not running or the API rejected the proof; check the helper terminal and the Postman console (scripts/postman/README.md). Note: nonces are single-use and the proof binds to the exact method + path + body.',
  );
} else if (s === 403) {
  lines.push(
    '403 — ' +
      text.slice(0, 200) +
      ' (check the server is in non-invitational mode / the account is active; with matching fixture keys the slice-A binding mismatch should no longer occur)',
  );
} else if (s === 400) {
  lines.push(
    '400 — validation rejected the body (wire schema reached — expected for negative variants). ' +
      text.slice(0, 300),
  );
} else if (s === 404) {
  lines.push(
    '404 — passed auth/binding/schema/signature; referenced message not found in the database (expected on a fresh DB, or include parentMessage).',
  );
}
if (lines.length > 0) {
  console.log('[' + name + '] HTTP ' + s + '\n' + lines.join('\n'));
}
