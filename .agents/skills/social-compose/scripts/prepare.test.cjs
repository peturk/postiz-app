const test = require('node:test');
const assert = require('node:assert/strict');
const { options, review, offlineFlags } = require('./prepare.cjs');
const { validate } = require('../../social-type-clip/scripts/render.cjs');
const draft = {
  brand: 'reiknis',
  status: 'draft',
  source: 'Public demo',
  check: 'Check release',
  title: 'Færsla 1042',
  description: 'Handvirkur innlestur',
  facebook: 'Færsla',
  instagram: 'Færsla',
  visual: 'Sýnigögn',
  framing: 'Báðar tölur sjást.',
  alt: 'Færsla merkt 1042.',
  soundPlan: 'silent',
};
test('one note cannot change the brand or inject CLI flags', () => {
  assert.deepEqual(options([]).brands, ['yarnkin', 'sporbok', 'reiknis']);
  assert.deepEqual(options(['--note', 'sporbok', '--now']), {
    brands: ['sporbok'],
    note: '--now',
  });
  assert.throws(() => options(['--note', 'constructor', 'test']));
  assert.throws(() => options(['--note', 'reiknis', ' ']));
});
test('unattended writer excludes all inherited MCP servers', () => {
  assert.deepEqual(offlineFlags([{ name: 'postiz' }, { name: 'example-2' }]), [
    '-c',
    'mcp_servers.postiz.enabled=false',
    '-c',
    'mcp_servers.example-2.enabled=false',
  ]);
  assert.throws(() => offlineFlags([{ name: 'untrusted.flag' }]));
});
test('one draft per brand, enforce channel limits and omit held copy', () => {
  assert.match(review([draft], ['reiknis']), /1042/);
  assert.doesNotMatch(
    review([{ ...draft, status: 'hold' }], ['reiknis']),
    /1042/
  );
  assert.throws(() => review([draft, draft], ['reiknis', 'sporbok']));
  for (const invalid of [
    { title: ' x ' },
    { title: 'x'.repeat(101) },
    { source: '' },
    { status: 'publish' },
    { visual: ' ' },
    { framing: '' },
    { alt: ' ' },
    { soundPlan: 'unknown' },
    { instagram: 'x'.repeat(2201) },
    { description: 'x'.repeat(5001) },
  ])
    assert.throws(() => review([{ ...draft, ...invalid }], ['reiknis']));
});
test('clips need two or three local captures and an existing brand', () => {
  const scene = { file: 'job.png', title: 'Verk', line: 'Mynd' };
  const brief = { brand: 'sporbok', scenes: [scene, scene] };
  validate(brief);
  for (const file of ['https://example.com/x.png', '../file.png', 'x.mp4'])
    assert.throws(() =>
      validate({ ...brief, scenes: [scene, { ...scene, file }] })
    );
  assert.throws(() => validate({ ...brief, brand: 'unknown' }));
  assert.throws(() => validate({ ...brief, scenes: [scene] }));
});
test('Postiz reads require a unique, exact brand scope', () => {
  const { checkScope } = require('./prepare.cjs');
  const scopes = { yarnkin: ['a'], sporbok: ['b'] };
  const page = { id: 'a', identifier: 'facebook', disabled: false };
  assert.deepEqual(checkScope('yarnkin', scopes, [page]), new Set(['a']));
  for (const entries of [
    [],
    [page, { ...page, id: 'b' }],
    [{ ...page, disabled: true }],
    [{ ...page, id: 'b' }],
    [{ ...page, identifier: 'twitter' }],
  ])
    assert.throws(() => checkScope('yarnkin', scopes, entries));
  assert.throws(() =>
    checkScope('yarnkin', { ...scopes, sporbok: ['a'] }, [page])
  );
  assert.throws(() => checkScope('reiknis', scopes, [page]));
});

test('standard social cut checks actual media and planned audio', () => {
  const { validateStreams } = require('./media.cjs');
  const video = {
    codec_type: 'video',
    codec_name: 'h264',
    width: 1080,
    height: 1920,
    pix_fmt: 'yuv420p',
    avg_frame_rate: '30/1',
    duration: '12.000',
    nb_read_frames: '360',
  };
  const audio = { codec_type: 'audio' };
  validateStreams([video], 1920, 'silent');
  validateStreams([video, audio], 1920, 'audio');
  validateStreams(
    [{ ...video, height: 1350, codec_name: 'png', nb_read_frames: 1 }],
    1350,
    'still'
  );
  for (const patch of [
    { width: 720 },
    { height: 1350 },
    { codec_name: 'mpeg4' },
    { nb_read_frames: 359 },
    { avg_frame_rate: '24/1' },
    { duration: 10 },
    { pix_fmt: 'yuv444p' },
  ])
    assert.throws(() =>
      validateStreams([{ ...video, ...patch }], 1920, 'silent')
    );
  assert.throws(() => validateStreams([video, audio], 1920, 'silent'));
  assert.throws(() => validateStreams([video], 1920, 'audio'));
  assert.throws(() => validateStreams([video, video], 1920, 'silent'));
});

test('approval of finished visuals is tied to exact files and all inspection notes', () => {
  const { verify } = require('./media.cjs');
  const identity = { brand: 'yarnkin', soundPlan: 'silent', digest: 'draft2' };
  const notes = {
    ...identity,
    decision: 'pass',
    framing: 'Both ears visible',
    legibility: '320 px clear',
    motion: 'Clean cuts',
    sound: 'Silent',
    evidence: 'Official art',
  };
  verify(notes, identity);
  for (const change of [
    { brand: 'sporbok' },
    { soundPlan: 'audio' },
    { digest: 'other' },
    { decision: 'hold' },
    { framing: ' ' },
    { motion: '' },
    { sound: undefined },
    { legibility: '' },
    { evidence: '' },
  ])
    assert.throws(() => verify({ ...notes, ...change }, identity));
});
test('missing review records cannot initialize a hold during verification', () => {
  const { parseArgs } = require('./media.cjs');
  const args = ['pack', 'sporbok', 'silent'];
  assert.equal(parseArgs(['init', ...args]).mode, 'init');
  assert.equal(parseArgs(['verify', ...args, 'record.json']).mode, 'verify');
  for (const attempt of [
    ['verify', ...args],
    ['verify', ...args, ''],
    ['init', ...args, 'record.json'],
    [...args, ''],
  ])
    assert.throws(() => parseArgs(attempt));
});
