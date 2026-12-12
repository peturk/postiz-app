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
