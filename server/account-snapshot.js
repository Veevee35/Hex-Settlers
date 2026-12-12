'use strict';

// Validate identity before any migration or startup writes. Keep all
// provider, history and future fields intact. Never echo input in errors.
function parseAccounts(text, {requireExisting = false} = {}) {
  let data;
  try { data = JSON.parse(text); } catch { throw Error('Invalid account JSON'); }
  if (!Array.isArray(data?.users) || (requireExisting && !data.users.length))
    throw Error('Missing account records');
  const ids = new Set();
  for (const user of data.users) {
    if (typeof user?.id !== 'string' || !user.id.trim() || ids.has(user.id))
      throw Error('Missing or duplicate account ID');
    ids.add(user.id);
  }
  return data;
}
module.exports = {parseAccounts};
