import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { it } from 'node:test';
import { issueEmailOtp } from '../../src/lib/auth/verification/otp';
import { mongoEmailOtpStore as store } from '../../src/server/auth/mongo-otp-repo';
import { User } from '../../src/server/models/user';

// Exercise the installed Mongoose schema, casting, and validation. Stop at the driver
// boundary. No URI, connection, email provider, or real account is used.
it('casts the OTP filters and writes without dropping the database guards', async (t) => {
  const who = { userId: '2'.repeat(24), email: 'cast@example.invalid' };
  const key = randomBytes(32).toString('hex');
  const now = new Date();
  const { record, code } = issueEmailOtp(key, who, now, null)!;
  const { issueId } = record;
  let writes = 0;
  assert.equal(User.schema.path('emailOtp').options.select, false);

  t.mock.method(User.collection, 'findOne', async () => ({ emailOtp: { ...record } }));
  t.mock.method(User.collection, 'updateOne', async (filter: Record<string, unknown>, update: {
    $set?: Record<string, unknown>; $inc?: Record<string, unknown>; $unset?: Record<string, unknown>;
  }) => {
    writes++;
    assert.equal(String(filter._id), who.userId);
    assert.equal(filter.email, who.email);
    assert.equal(filter.role, 'customer');
    assert.deepEqual(filter.emailVerified, { $ne: true });
    if (writes === 1) {
      assert.ok(filter['emailOtp.issueId'] === null);
      assert.ok(update.$set?.emailOtp);
      assert.ok(update.$unset?.emailVerificationTokenHash);
    } else {
      assert.ok(filter['emailOtp.issueId'] === issueId);
      assert.deepEqual(filter['emailOtp.failedAttempts'], { $gte: 0, $lt: 5 });
      assert.deepEqual(filter['emailOtp.expiresAt'], { $gt: now });
      assert.deepEqual(filter.$expr, { $gt: ['$emailOtp.expiresAt', '$$NOW'] });
      if (writes === 2) {
        assert.equal(update.$inc?.['emailOtp.failedAttempts'], 1);
      } else {
        assert.equal(update.$set?.emailVerified, true);
        assert.deepEqual(update.$set?.otpSessionsFrom, now);
        assert.ok(update.$unset?.emailOtp);
      }
    }
    return { acknowledged: true, matchedCount: 1, modifiedCount: writes === 4 ? 0 : 1 };
  });
  assert.ok(await store.replace(who, null, record));
  assert.equal(await store.verify(who, issueId, null, key, () => now), false);
  assert.equal(await store.verify(who, issueId, code, key, () => now), true);
  assert.equal(await store.verify(who, issueId, code, key, () => now), false);
  assert.equal(writes, 4);
});
