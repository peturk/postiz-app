const assert = require('node:assert/strict');
const { test, beforeEach, after } = require('node:test');
require('reflect-metadata');
// Use the in-memory Redis stand-in, never a configured server.
delete process.env.REDIS_URL;
const {
  FacebookProvider,
} = require('../dist/libraries/nestjs-libraries/src/integrations/social/facebook.provider');
const {
  IntegrationTriggerTool,
} = require('../dist/libraries/nestjs-libraries/src/chat/tools/integration.trigger.tool');

const page = '12401';
const person = '12402';
const token = 'local-simulated-page-token';
const realFetch = globalThis.fetch;
let calls;
let routes;

// The provider talks to Meta only through global fetch, so a stub stands in for Graph.
beforeEach(() => {
  calls = [];
  routes = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(String(input));
    const call = {
      method: init.method || 'GET',
      path: url.pathname,
      url: url.toString(),
      query: Object.fromEntries(url.searchParams),
      auth: init.headers?.Authorization,
      body: init.body ? JSON.parse(init.body) : undefined,
    };
    calls.push(call);
    const route = routes.find(
      (r) => r.method === call.method && r.path === call.path
    );
    assert.ok(route, 'unexpected Graph call ' + call.method + ' ' + call.path);
    const [status, body] = route.reply(call);
    if (status === 'network') throw new TypeError('fetch failed');
    return new Response(JSON.stringify(body), { status });
  };
});
after(() => {
  globalThis.fetch = realFetch;
});

const on = (method, path, reply, status = 200) =>
  routes.push({
    method,
    path: '/v27.0/' + path,
    reply: typeof reply === 'function' ? reply : () => [status, reply],
  });
const provider = new FacebookProvider();

test('the Page actions are registered as provider tools', () => {
  const tools = Reflect.getMetadata(
    'custom:tool',
    FacebookProvider.prototype
  ).map((t) => t.methodName);
  assert.deepEqual(tools, [
    'pageDetails',
    'pageBio',
    'setPageBio',
    'setCoverPhoto',
    'setProfilePicture',
    'messengerInbox',
    'messengerConversation',
    'messengerReply',
  ]);
});

test('connecting asks once for the scopes of the Page tools', async () => {
  const { url } = await provider.generateAuthUrl();
  const asked = new URL(url).searchParams.get('scope').split(',');
  for (const scope of ['pages_manage_metadata', 'pages_messaging']) {
    assert.equal(asked.filter((s) => s === scope).length, 1, scope);
  }
});

const draft = { pageId: page, expectedBio: '', bio: 'Bókhald sem stemmir.' };
const currentPage = { id: page, name: 'Test' };

test('a bio edit is bound to the Page token and writes only about once', async () => {
  on('GET', 'me', () => [
    200,
    { ...currentPage, about: calls.length === 1 ? undefined : draft.bio },
  ]);
  on('POST', page, { success: true });
  assert.deepEqual(await provider.setPageBio(token, draft, page), {
    ...currentPage,
    bio: draft.bio,
    changed: true,
  });
  assert.deepEqual(
    calls.map((c) => c.method),
    ['GET', 'POST', 'GET']
  );
  assert.equal(calls[0].query.fields, 'id,name,about');
  assert.deepEqual(calls[1].body, { about: draft.bio });
  for (const call of calls) {
    assert.equal(call.auth, 'Bearer ' + token);
    assert.ok(!call.url.includes(token));
  }
});

test('a true response is verified against the exact replacement text', async () => {
  const expectedBio = 'Our earlier description';
  on('GET', 'me', () => [
    200,
    { ...currentPage, about: calls.length === 1 ? expectedBio : draft.bio },
  ]);
  on('POST', page, true);
  const input = { ...draft, expectedBio };
  const result = await provider.setPageBio(token, input, page);
  assert.equal(result.bio, draft.bio);
  assert.equal(result.changed, true);
  assert.equal(calls.filter((c) => c.method === 'POST').length, 1);
});

test('a failed read after a successful write never replays the POST', async () => {
  on('GET', 'me', () =>
    calls.length === 1 ? [200, currentPage] : [400, { error: { code: 190 } }]
  );
  on('POST', page, { success: true });
  await assert.rejects(provider.setPageBio(token, draft, page), /Read pageBio/);
  assert.equal(calls.filter((c) => c.method === 'POST').length, 1);
  assert.equal(calls.at(-1).method, 'GET');
});

test('a different Page, missing comparison or invalid bio cannot start an edit', async () => {
  for (const change of [
    { pageId: person },
    { expectedBio: undefined },
    { bio: '' },
    { bio: ' ' },
    { bio: 'text ' },
    { bio: 'á'.repeat(256) },
  ]) {
    await assert.rejects(
      provider.setPageBio(token, { ...draft, ...change }, page)
    );
  }
  assert.equal(calls.length, 0);
});

test('a mismatched token, concurrent edit or identical bio never writes', async () => {
  let state = { ...currentPage, id: person };
  on('GET', 'me', () => [200, state]);
  const edit = () => provider.setPageBio(token, draft, page);
  await assert.rejects(edit(), /connected Page/);
  state = { ...currentPage, about: 'Edited elsewhere' };
  await assert.rejects(edit(), /has changed/);
  state.about = draft.bio;
  assert.equal((await edit()).changed, false);
  assert.deepEqual(
    calls.map((c) => c.method),
    ['GET', 'GET', 'GET']
  );
});

for (const [status, reply] of [
  ['network', null],
  [503, { error: { code: 2 } }],
  [200, { success: false }],
  [200, true],
]) {
  test(
    'never replay an unverified bio edit ' + status + ' ' + String(reply),
    async () => {
      on('GET', 'me', currentPage);
      on('POST', page, reply, status);
      await assert.rejects(
        provider.setPageBio(token, draft, page),
        /Read pageBio/
      );
      assert.equal(calls.filter((c) => c.method === 'POST').length, 1);
    }
  );
}

test('the MCP trigger tool accepts the object results the Page tools return', () => {
  const schema = new IntegrationTriggerTool().run().outputSchema;
  assert.ok(
    schema.safeParse({ output: { picture: 'https://cdn/p.png' } }).success
  );
  assert.ok(schema.safeParse({ output: [{ id: 1 }] }).success);
});

test('declining the Page tool scopes does not block connecting the Page', async () => {
  const legacy = [
    'pages_show_list',
    'business_management',
    'pages_manage_posts',
    'pages_manage_engagement',
    'pages_read_engagement',
    'read_insights',
  ];
  globalThis.fetch = async (input) => {
    const url = String(input);
    const body = url.includes('/oauth/access_token')
      ? { access_token: 'user-token' }
      : url.includes('/me/permissions')
      ? {
          data: legacy.map((permission) => ({ permission, status: 'granted' })),
        }
      : {
          id: '1',
          name: 'PK',
          picture: { data: { url: 'https://cdn/u.png' } },
        };
    return new Response(JSON.stringify(body), { status: 200 });
  };
  const result = await provider.authenticate({ code: 'c', codeVerifier: 'v' });
  assert.equal(result.id, '1');
});

test('Page tools send the token in a header, never in the URL', async () => {
  on('GET', page, { id: page, name: 'Sporbók', followers_count: 7 });
  const details = await provider.pageDetails(token, {}, page);
  assert.equal(details.followers, 7);
  assert.equal(calls[0].auth, 'Bearer ' + token);
  assert.ok(!calls[0].url.includes(token));
});

test('setCoverPhoto uploads unpublished, applies quietly and reports the cover Meta shows', async () => {
  on('POST', page + '/photos', { id: 'uploaded-1' });
  on('POST', page, { success: true });
  on('GET', page, {
    id: page,
    cover: { id: 'meta-copy-2', source: 'https://cdn/cover.jpg', offset_y: 30 },
  });

  const result = await provider.setCoverPhoto(
    token,
    { imageUrl: 'https://example.com/c.jpg', offsetY: '30' },
    page
  );

  assert.deepEqual(calls[0].body, {
    url: 'https://example.com/c.jpg',
    published: false,
  });
  assert.deepEqual(calls[1].body, {
    cover: 'uploaded-1',
    offset_y: 30,
    no_feed_story: true,
    no_notification: true,
  });
  assert.deepEqual(result, {
    uploadedPhotoId: 'uploaded-1',
    cover: { id: 'meta-copy-2', url: 'https://cdn/cover.jpg', offsetY: 30 },
  });
});

test('setCoverPhoto refuses a bad link or crop before calling Meta', async () => {
  await assert.rejects(
    provider.setCoverPhoto(
      token,
      { imageUrl: 'http://example.com/c.jpg' },
      page
    ),
    /https/
  );
  await assert.rejects(
    provider.setCoverPhoto(
      token,
      { imageUrl: 'https://example.com/c.jpg', offsetY: '101' },
      page
    ),
    /offsetY/
  );
  assert.equal(calls.length, 0);
});

test('setCoverPhoto stops when Meta rejects the upload', async () => {
  on(
    'POST',
    page + '/photos',
    { error: { message: 'Invalid image', code: 324 } },
    400
  );
  await assert.rejects(
    provider.setCoverPhoto(
      token,
      { imageUrl: 'https://example.com/c.jpg' },
      page
    )
  );
  assert.equal(calls.length, 1);
});

test('setProfilePicture sets the picture without a story and returns the new one', async () => {
  on('POST', page + '/picture', { success: true });
  on('GET', page, {
    id: page,
    picture: { data: { url: 'https://cdn/new.png' } },
  });

  const result = await provider.setProfilePicture(
    token,
    { imageUrl: 'https://example.com/p.png' },
    page
  );

  assert.deepEqual(calls[0].body, {
    picture: 'https://example.com/p.png',
    suppress_stories: true,
  });
  assert.deepEqual(result, { picture: 'https://cdn/new.png' });
});

test('messengerInbox lists threads with the other person and a cursor', async () => {
  on('GET', page + '/conversations', {
    data: [
      {
        id: 't_1',
        updated_time: '2026-11-30T09:00:00+0000',
        unread_count: 1,
        snippet: 'Hæ',
        participants: {
          data: [
            { id: person, name: 'Anna' },
            { id: page, name: 'Sporbók' },
          ],
        },
      },
    ],
    paging: { next: 'https://next', cursors: { after: 'CUR' } },
  });

  const result = await provider.messengerInbox(token, { after: 'PREV' }, page);

  assert.equal(calls[0].query.after, 'PREV');
  assert.equal(calls[0].query.platform, 'messenger');
  assert.deepEqual(result, {
    conversations: [
      {
        id: 't_1',
        updatedAt: '2026-11-30T09:00:00+0000',
        unread: 1,
        snippet: 'Hæ',
        with: ['Anna'],
      },
    ],
    nextCursor: 'CUR',
  });
});

const thread = (messages) => ({
  participants: {
    data: [
      { id: person, name: 'Anna' },
      { id: page, name: 'Sporbók' },
    ],
  },
  messages: { data: messages },
});
const minutesAgo = (m) => new Date(Date.now() - m * 60000).toISOString();
let incoming = 0;
const freshThread = () => {
  const id = 'm_in_' + ++incoming;
  on(
    'GET',
    't_1',
    thread([
      { id: 'm_old', from: { id: page }, created_time: minutesAgo(30) },
      {
        id,
        from: { id: person },
        created_time: minutesAgo(5),
        message: 'Spurning',
      },
    ])
  );
  return id;
};
const reply = (id, text = 'Takk!') =>
  provider.messengerReply(
    token,
    { conversationId: 't_1', replyToMessageId: id, text },
    page
  );
const sends = () => calls.filter((c) => c.method === 'POST').length;

test('messengerReply sends once to the approved latest incoming message', async () => {
  const id = freshThread();
  on('POST', page + '/messages', {
    recipient_id: person,
    message_id: 'm_sent',
  });

  const [first, second] = await Promise.allSettled([reply(id), reply(id)]);

  assert.deepEqual(first.value, { conversationId: 't_1', messageId: 'm_sent' });
  assert.match(second.reason.message, /already sent or attempted/);
  assert.equal(sends(), 1);
  assert.deepEqual(calls.find((c) => c.method === 'POST').body, {
    recipient: { id: person },
    messaging_type: 'RESPONSE',
    message: { text: 'Takk!' },
    reply_to: { mid: id },
  });
});

test('a failed reply is reported with status and code only, and never retried', async () => {
  const id = freshThread();
  on(
    'POST',
    page + '/messages',
    {
      error: { message: 'secret detail ' + token, code: 100 },
    },
    400
  );

  const failure = await reply(id).catch((err) => err);
  assert.match(failure.message, /HTTP 400 \(code 100\)/);
  assert.ok(!failure.message.includes(token));
  await assert.rejects(reply(id), /already sent or attempted/);

  routes = [];
  const unconfirmed = freshThread();
  on('POST', page + '/messages', () => ['network']);
  await assert.rejects(reply(unconfirmed), /did not confirm/);
  await assert.rejects(reply(unconfirmed), /already sent or attempted/);
  assert.equal(sends(), 2);
});

test('messengerReply refuses a thread routed to another app or updated after the message', async () => {
  let extra;
  on('GET', 't_1', () => [
    200,
    {
      ...thread([
        { id: 'm_k', from: { id: person }, created_time: minutesAgo(5) },
      ]),
      ...extra,
    },
  ]);
  extra = { is_owner: false };
  await assert.rejects(reply('m_k'), /another app/);
  extra = { updated_time: minutesAgo(1) };
  await assert.rejects(reply('m_k'), /which message is the latest/);
  assert.equal(sends(), 0);
});

test('messengerReply refuses a moved-on thread, a stranger, a bad time or empty text', async () => {
  let messages;
  on('GET', 't_1', () => [200, thread(messages)]);

  messages = [
    { id: 'm_a', from: { id: person }, created_time: minutesAgo(5) },
    { id: 'm_b', from: { id: person }, created_time: minutesAgo(1) },
  ];
  await assert.rejects(reply('m_a'), /no longer the one you approved/);
  messages = [{ id: 'm_c', from: { id: '999' }, created_time: minutesAgo(1) }];
  await assert.rejects(reply('m_c'), /no longer the one you approved/);
  messages = [
    { id: 'm_d', from: { id: person }, created_time: minutesAgo(25 * 60) },
  ];
  await assert.rejects(reply('m_d'), /24-hour/);
  messages = [{ id: 'm_e', from: { id: person }, created_time: 'not a time' }];
  await assert.rejects(reply('m_e'), /24-hour/);
  await assert.rejects(reply('m_e', '  '), /empty/);
  assert.equal(sends(), 0);
});

test('messengerReply refuses a missing time or two messages at the same time', async () => {
  let messages;
  on('GET', 't_1', () => [200, thread(messages)]);
  const now = minutesAgo(2);

  messages = [{ id: 'm_f', from: { id: person } }];
  await assert.rejects(reply('m_f'), /24-hour/);
  messages = [
    { id: 'm_g', from: { id: person }, created_time: now },
    { id: 'm_h', from: { id: page }, created_time: now },
  ];
  await assert.rejects(reply('m_g'), /which message is the latest/);
  assert.equal(sends(), 0);
});

test('a message that arrives during the claim stops the send', async () => {
  const first = [
    { id: 'm_i', from: { id: person }, created_time: minutesAgo(3) },
  ];
  const later = [
    { id: 'm_i', from: { id: person }, created_time: minutesAgo(3) },
    { id: 'm_j', from: { id: person }, created_time: minutesAgo(1) },
  ];
  let reads = 0;
  on('GET', 't_1', () => [200, thread(++reads === 1 ? first : later)]);
  on('POST', page + '/messages', {
    recipient_id: person,
    message_id: 'm_sent',
  });

  await assert.rejects(reply('m_i'), /no longer the one you approved/);
  assert.equal(sends(), 0);
});

test('a timeout from Meta keeps the claim, so the reply is not sent twice', async () => {
  const id = freshThread();
  on(
    'POST',
    page + '/messages',
    { error: { message: 'Timeout', code: 2 } },
    408
  );
  await assert.rejects(reply(id), /did not confirm/);
  await assert.rejects(reply(id), /already sent or attempted/);
  assert.equal(sends(), 1);
});

test('the Facebook approval asks again for permissions declined earlier', async () => {
  const { url } = await provider.generateAuthUrl();
  assert.match(url, /auth_type=rerequest/);
  assert.match(url, /pages_messaging/);
});
