import test from 'node:test';
import assert from 'node:assert/strict';
import { AuthRateLimiter } from './rate-limit.ts';

test('AuthRateLimiter blocks after max failed attempts and resets on success or window expiry', () => {
  let fakeNow = 1_000_000;
  const limiter = new AuthRateLimiter({
    maxAttempts: 3,
    windowMs: 60_000,
    nowFn: () => fakeNow,
  });

  assert.equal(limiter.check('ip:1').allowed, true);
  assert.equal(limiter.check('ip:1').remaining, 3);

  limiter.recordFailure('ip:1');
  assert.equal(limiter.check('ip:1').allowed, true);
  assert.equal(limiter.check('ip:1').remaining, 2);

  limiter.recordFailure('ip:1');
  assert.equal(limiter.check('ip:1').allowed, true);
  assert.equal(limiter.check('ip:1').remaining, 1);

  limiter.recordFailure('ip:1');
  const blocked = limiter.check('ip:1');
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.remaining, 0);
  assert.equal(blocked.retryAfterSeconds, 60);

  // Advance time past window -> unblocked automatically
  fakeNow += 61_000;
  assert.equal(limiter.check('ip:1').allowed, true);

  // Explicit reset clears bucket immediately
  limiter.recordFailure('ip:2');
  limiter.recordFailure('ip:2');
  limiter.recordFailure('ip:2');
  assert.equal(limiter.check('ip:2').allowed, false);
  limiter.reset('ip:2');
  assert.equal(limiter.check('ip:2').allowed, true);
});
