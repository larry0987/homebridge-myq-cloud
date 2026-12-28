'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { MyQClient, MyQRequestError, retryAfterMilliseconds, stateToCurrentDoorState, deviceMetadata, hardwareInfoFromSerial, ENDPOINTS } = require('../src/myq-client');
const { commandPollIntervalSeconds, shouldStopCommandTracking } = require('../src/index');
const { createAuthorizationRequest, extractAuthorizationCode, getAuthorizationContinuationUrl, readAppCheckProfile } = require('../src/myq-auth');

test('creates a MyQ PKCE authorization request without putting the verifier in the URL', () => {
  const authorization = createAuthorizationRequest();
  const url = new URL(authorization.url);
  assert.equal(url.origin, 'https://partner-identity.myq-cloud.com');
  assert.equal(url.searchParams.get('redirect_uri'), 'com.myqops://android');
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(url.searchParams.has('code_verifier'), false);
  assert.equal(url.searchParams.get('state'), authorization.state);
  assert.equal(url.searchParams.get('code_challenge').length, 43);
  assert.equal(authorization.verifier.length, 43);
});

test('validates the MyQ callback state, issuer, and redirect target', () => {
  const authorization = createAuthorizationRequest();
  const callback = new URL('com.myqops://android');
  callback.searchParams.set('code', 'one-time-code');
  callback.searchParams.set('state', authorization.state);
  callback.searchParams.set('iss', 'https://partner-identity.myq-cloud.com');
  assert.equal(extractAuthorizationCode(callback.href, authorization.state), 'one-time-code');
  assert.throws(() => extractAuthorizationCode(callback.href, 'wrong-state'), /state did not match/);
  assert.throws(() => extractAuthorizationCode(callback.href.replace('com.myqops:', 'https:'), authorization.state), /not the MyQ app callback/);
});

test('validates and resumes the MyQ SignInComplete authorization continuation', () => {
  const relative = new URL('https://partner-identity.myq-cloud.com/Account/SignInComplete');
  relative.searchParams.set('returnUrl', '/connect/authorize/callback?client_id=myq');
  assert.equal(
    getAuthorizationContinuationUrl(relative.href),
    'https://partner-identity.myq-cloud.com/connect/authorize/callback?client_id=myq'
  );

  const absolute = new URL('https://partner-identity.myq-cloud.com/Account/SignInComplete');
  absolute.searchParams.set('returnUrl', 'https://partner-identity.myq-cloud.com/connect/authorize/callback?state=abc');
  assert.equal(
    getAuthorizationContinuationUrl(absolute.href),
    'https://partner-identity.myq-cloud.com/connect/authorize/callback?state=abc'
  );
});

test('rejects untrusted or ambiguous MyQ sign-in continuation URLs', () => {
  const invalid = [
    'https://example.org/Account/SignInComplete?returnUrl=/connect/authorize/callback',
    'https://partner-identity.myq-cloud.com/Account/SignInComplete?returnUrl=https://example.org/connect/authorize/callback',
    'https://partner-identity.myq-cloud.com/Account/SignInComplete?returnUrl=//example.org/connect/authorize/callback',
    'https://partner-identity.myq-cloud.com/Account/SignInComplete?returnUrl=/other',
    'https://partner-identity.myq-cloud.com/Account/SignInComplete?returnUrl=/connect/authorize/callback%23fragment',
  ];
  for (const url of invalid) {
    if (url.includes('returnUrl=https://example.org') || url.includes('returnUrl=//example.org') || url.includes('returnUrl=/other') || url.includes('%23fragment')) {\n      assert.throws(() => getAuthorizationContinuationUrl(url), /untrusted/);\n    } else {\n      assert.equal(getAuthorizationContinuationUrl(url), null);\n    }
  }
  assert.throws(
    () => getAuthorizationContinuationUrl('https://partner-identity.myq-cloud.com/Account/SignInComplete'),
    /one valid returnUrl/
  );
});

test('identifies an intermediate MyQ completion URL without accepting it as a callback', () => {
  const authorization = createAuthorizationRequest();
  const page = new URL('https://partner-identity.myq-cloud.com/Account/SignInComplete');
  page.searchParams.set('returnUrl', '/connect/authorize/callback?client_id=myq');
  assert.throws(
    () => extractAuthorizationCode(page.href, authorization.state),
    /intermediate sign-in page/
  );
});

test('decodes the reference integration App Check profile into required fields', () => {
  const profile = readAppCheckProfile();
  assert.deepEqual(Object.keys(profile).sort(), ['apiKey', 'application', 'certificate', 'debugToken', 'packageName', 'project']);
  assert.ok(Object.values(profile).every((value) => typeof value === 'string' && value.length > 0));
});

test('uses short polling intervals after a door command, then caps at five seconds', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6].map(commandPollIntervalSeconds), [1, 2, 3, 4, 5, 5, 5]);
});

test('keeps command tracking for at least 30 seconds and times out at 60 seconds', () => {
  const startedAt = 1000;
  const confirmed = { startedAt, confirmedAt: 1500 };
  const waiting = { startedAt, confirmedAt: null };
  assert.equal(shouldStopCommandTracking(confirmed, startedAt + 29999), false);
  assert.equal(shouldStopCommandTracking(confirmed, startedAt + 30000), true);
  assert.equal(shouldStopCommandTracking(waiting, startedAt + 59999), false);
  assert.equal(shouldStopCommandTracking(waiting, startedAt + 60000), true);
});

test('maps MyQ movement and unknown states to HomeKit', () => {
  const values = { OPEN: 0, CLOSED: 1, OPENING: 2, CLOSING: 3, STOPPED: 4, UNKNOWN: 99 };
  assert.equal(stateToCurrentDoorState('opening', values), 2);
  assert.equal(stateToCurrentDoorState('closed', values), 1);
  assert.equal(stateToCurrentDoorState('not-a-state', values), 99);
});

test('uses MyQ hardware metadata and decodes manufacturer/model only as a fallback', () => {
  assert.deepEqual(deviceMetadata({
    serial_number: 'GW0B12345678',
    manufacturer: 'Vendor Name',
    model: 'Opener Model',
    model_number: 'ABC-123',
    firmware_version: '3.4.5',
  }), {
    manufacturer: 'Vendor Name',
    model: 'Opener Model',
    model_number: 'ABC-123',
    firmware: '3.4.5',
    serial_number: 'GW0B12345678',
    hardware_serial_number: 'GW0B12345678',
  });
  assert.deepEqual(hardwareInfoFromSerial('GW0B12345678'), { manufacturer: 'LiftMaster', model: 'Wi-Fi Garage Door Opener (AC)' });
  assert.deepEqual(deviceMetadata({ serial_number: 'GW09ABCDEF12' }), {
    manufacturer: 'Chamberlain',
    model: 'Wi-Fi Garage Door Opener (DC with battery backup)',
    model_number: null,
    firmware: null,
    serial_number: 'GW09ABCDEF12',
    hardware_serial_number: 'GW09ABCDEF12',
  });
});

test('inherits physical hub identity and firmware for a virtual garage door', () => {
  const door = {
    device_family: 'garagedoor',
    serial_number: 'CG08461867C5',
    parent_device_id: 'GW230019F787',
    device_model: 'virtualgaragedooropener',
    state: { door_state: 'closed', online: true },
  };
  const hub = {
    device_family: 'gateway',
    serial_number: 'GW230019F787',
    device_model: 'hub',
    state: { firmware: '3.14' },
  };

  assert.deepEqual(deviceMetadata(door, hub), {
    manufacturer: 'Chamberlain',
    model: 'Smart Garage Hub',
    model_number: null,
    firmware: '3.14',
    serial_number: 'CG08461867C5',
    hardware_serial_number: 'GW230019F787',
  });
});

test('never treats internal MyQ identifiers as hardware serial numbers', () => {
  assert.equal(deviceMetadata({ id: 'internal-device-id', device_id: 'another-id' }).serial_number, null);
  assert.equal(hardwareInfoFromSerial('internal-device-id'), null);
});

test('uses current MyQ v6 residential service endpoints', () => {
  assert.match(ENDPOINTS.accounts, /accounts\.myq-cloud\.com\/api\/v6\.0\/accounts$/);
  assert.match(ENDPOINTS.devices, /devices\.myq-cloud\.com\/api\/v6\.2\/Accounts$/);
  assert.match(ENDPOINTS.doors, /account-devices-gdo\.myq-cloud\.com\/api\/v6\.0\/accounts$/);
});

test('parses MyQ Retry-After values in seconds or HTTP date form', () => {
  const now = Date.parse('2026-01-01T00:00:00Z');
  assert.equal(retryAfterMilliseconds(new Response(null, { headers: { 'Retry-After': '12' } }), now), 12000);
  assert.equal(retryAfterMilliseconds(new Response(null, { headers: { 'Retry-After': 'Thu, 01 Jan 2026 00:00:12 GMT' } }), now), 12000);
});

test('retries transient MyQ GET failures but does not retry commands', async () => {
  const storage = await fs.mkdtemp(path.join(os.tmpdir(), 'myq-retry-'));
  await fs.writeFile(path.join(storage, 'myq-cloud-token.json'), JSON.stringify({ accessToken: 'access', refreshToken: 'refresh', expiresAt: Date.now() + 3600000 }));
  let calls = 0;
  const fakeFetch = async (_url, options = {}) => {
    calls += 1;
    if (options.method === 'PUT') return new Response(null, { status: 503 });
    return calls < 3 ? new Response(null, { status: 503 }) : Response.json({ accounts: [] });
  };
  const client = new MyQClient('configured', storage, { warn() {} }, fakeFetch, async () => {});
  try {
    const response = await client.request(ENDPOINTS.accounts);
    assert.equal(response.status, 200);
    assert.equal(calls, 3);
    calls = 0;
    await assert.rejects(client.request(ENDPOINTS.accounts, { method: 'PUT' }), MyQRequestError);
    assert.equal(calls, 1);
  } finally {
    await fs.rm(storage, { recursive: true, force: true });
  }
});

test('discovers garage doors and sends the documented open command', async () => {
  const storage = await fs.mkdtemp(path.join(os.tmpdir(), 'myq-plugin-'));
  await fs.writeFile(path.join(storage, 'myq-cloud-token.json'), JSON.stringify({ accessToken: 'access', refreshToken: 'rotated', expiresAt: Date.now() + 3600000 }));
  const calls = [];
  const fakeFetch = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    if (String(url) === ENDPOINTS.accounts) return Response.json({ accounts: [{ id: 'acct-1' }] });
    if (String(url).endsWith('/acct-1/Devices')) return Response.json({ items: [
      { device_family: 'garagedoor', serial_number: 'CG08461867C5', parent_device_id: 'GW230019F787', name: 'Garage', device_model: 'virtualgaragedooropener', state: { door_state: 'closed', online: true } },
      { device_family: 'gateway', serial_number: 'GW230019F787', device_model: 'hub', state: { firmware: '3.14', online: true } },
      { device_family: 'camera', serial_number: 'camera-1' },
    ] });
    return new Response(null, { status: 204 });
  };
  try {
    const client = new MyQClient('configured', storage, { warn() {} }, fakeFetch);
    const doors = await client.getDoors();
    assert.equal(doors.length, 1);
    assert.equal(doors[0].name, 'Garage');
    assert.equal(doors[0].manufacturer, 'Chamberlain');
    assert.equal(doors[0].model, 'Smart Garage Hub');
    assert.equal(doors[0].model_number, null);
    assert.equal(doors[0].firmware, '3.14');
    assert.equal(doors[0].serial_number, 'CG08461867C5');
    assert.equal(doors[0].hardware_serial_number, 'GW230019F787');
    await client.command(doors[0], 'open');
    assert.equal(calls.at(-1).options.method, 'PUT');
    assert.match(calls.at(-1).url, /door_openers\/CG08461867C5\/open$/);
    assert.equal(calls.at(-1).options.headers.Authorization, 'Bearer access');
  } finally {
    await fs.rm(storage, { recursive: true, force: true });
  }
});

