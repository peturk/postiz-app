const assert = require('node:assert/strict');
const { test, beforeEach, after } = require('node:test');
require('reflect-metadata');
process.env.LINKEDIN_CLIENT_ID = 'local-simulated-client';
process.env.FRONTEND_URL = 'https://postiz.test';
const {
  LINKEDIN_API_VERSION,
  LinkedinProvider,
} = require('../dist/libraries/nestjs-libraries/src/integrations/social/linkedin.provider');
const {
  LinkedinPageProvider,
} = require('../dist/libraries/nestjs-libraries/src/integrations/social/linkedin.page.provider');
const {
  IntegrationService,
} = require('../dist/libraries/nestjs-libraries/src/database/prisma/integrations/integration.service');

const token = 'local-simulated-linkedin-token';
const realFetch = globalThis.fetch;
let calls;
let answer;

// The provider talks to LinkedIn only through global fetch, so a stub stands in for it.
beforeEach(() => {
  calls = [];
  answer = {};
  globalThis.fetch = async (input, init = {}) => {
    calls.push({ url: new URL(String(input)), headers: init.headers });
    return new Response(JSON.stringify(answer), { status: 200 });
  };
});
after(() => {
  globalThis.fetch = realFetch;
});

for (const provider of [new LinkedinProvider(), new LinkedinPageProvider()]) {
  // prompt=none asks LinkedIn to sign in silently, which fails for everyone
  // who has not approved the app before: nobody could connect a first time.
  test(provider.identifier + ' lets LinkedIn ask for approval', async () => {
    const { url, state } = await provider.generateAuthUrl();
    const query = new URL(url).searchParams;
    assert.equal(query.has('prompt'), false);
    assert.equal(query.get('state'), state);
    assert.deepEqual(query.get('scope').split(' '), provider.scopes);
    assert.equal(
      query.get('redirect_uri'),
      'https://postiz.test/integrations/social/' + provider.identifier
    );
  });
}

test('the page picker lists what an admin may post on and names the API version', async () => {
  const page = (id, role, details = true) => ({
    role,
    organizationalTarget: 'urn:li:organization:' + id,
    ...(details
      ? {
          'organizationalTarget~': {
            vanityName: 'profun-' + id,
            localizedName: 'Prófun ' + id,
          },
        }
      : {}),
  });
  answer = {
    elements: [
      page('12401', 'ADMINISTRATOR'),
      page('12402', 'CONTENT_ADMINISTRATOR'),
      page('12403', 'ANALYST'),
      // LinkedIn can leave the details of a page out of a 200 answer
      page('12404', 'ADMINISTRATOR', false),
    ],
  };
  const pages = await new LinkedinPageProvider().companies(token);
  assert.deepEqual(
    pages.map(({ id, username, name }) => ({ id, username, name })),
    [
      { id: '12401', username: 'profun-12401', name: 'Prófun 12401' },
      { id: '12402', username: 'profun-12402', name: 'Prófun 12402' },
    ]
  );
  assert.equal(calls[0].url.searchParams.has('role'), false);
  assert.equal(calls[0].headers['LinkedIn-Version'], LINKEDIN_API_VERSION);
});

test('a page connection never takes the id of the personal channel', async () => {
  const personal = new LinkedinProvider();
  const page = new LinkedinPageProvider();
  answer = { access_token: token, sub: 'member-1', scope: page.scopes.join(' ') };
  const params = { code: 'local-simulated-code', codeVerifier: '' };
  assert.equal((await personal.authenticate(params)).id, 'member-1');
  assert.equal(
    (await page.authenticate(params)).id,
    'linkedin-page_member-1'
  );
});

test('the engagement of a page averages the days with impressions', async () => {
  const day = (start, impressionCount, engagement) => ({
    timeRange: { start },
    totalShareStatistics: { impressionCount, engagement },
  });
  const provider = new LinkedinPageProvider();
  const engagementOf = async (elements) => {
    answer = { elements };
    const numbers = await provider.analytics('12401', token, 7);
    return numbers.find((n) => n.label === 'Engagement');
  };
  const seen = await engagementOf([day(0, 8, 0.25), day(86400000, 0, 0)]);
  assert.equal(seen.average, true);
  assert.ok(seen.data.length > 0);
  // the screens print a ratio as a percentage
  assert.equal(seen.ratio, true);
  assert.ok(seen.data.every(({ total }) => total === 0.25));
  assert.deepEqual((await engagementOf([])).data, []);
});

test('the total of a ratio keeps two decimals of its percentage', () => {
  const [engagement] = IntegrationService.prototype.withPeriodTotals([
    {
      label: 'Engagement',
      average: true,
      ratio: true,
      data: [{ total: 0.0341 }, { total: 0.0344 }],
    },
  ]);
  assert.equal(engagement.total, '0.0343');
});

test('an average compares with the whole period before', () => {
  const engagement = (totals) => [
    {
      label: 'Engagement',
      average: true,
      ratio: true,
      data: totals.map((total) => ({ total })),
    },
  ];
  const [now] = IntegrationService.prototype.withPeriodTotals(
    engagement([0.04, 0.04, 0.04]),
    engagement([0.02, 0.02, 0.02, 0.08, 0.08, 0.08, 0.08]),
    7
  );
  assert.equal(now.previous.total, '0.0543');
});

for (const [kind, parameter] of [
  ['share', 'shares'],
  ['ugcPost', 'ugcPosts'],
]) {
  test('the statistics of one ' + kind + ' use ' + parameter, async () => {
    answer = {
      elements: [
        {
          totalShareStatistics: {
            impressionCount: 42,
            clickCount: 3,
            engagement: 0.125,
          },
        },
      ],
    };
    const post = 'urn:li:' + kind + ':7001';
    const numbers = await new LinkedinPageProvider().postAnalytics(
      '12401',
      token,
      post,
      7
    );
    const [statistics] = calls;
    assert.equal(statistics.url.searchParams.get(parameter), 'List(' + post + ')');
    // LinkedIn refuses a time range together with a list of posts
    assert.equal(statistics.url.searchParams.has('timeIntervals'), false);
    assert.equal(
      statistics.headers['LinkedIn-Version'],
      LINKEDIN_API_VERSION
    );
    const impressions = numbers.find((n) => n.label === 'Impressions');
    assert.equal(Number(impressions.data[0].total), 42);
    const engagement = numbers.find((n) => n.label === 'Engagement');
    assert.equal(engagement.ratio, true);
    assert.equal(Number(engagement.data[0].total), 0.125);
  });
}
