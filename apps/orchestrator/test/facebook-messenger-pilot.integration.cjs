const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const { mkdtemp, rm, writeFile } = require('node:fs/promises');
const { createServer } = require('node:http');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const {
  runFacebookMessengerPilot,
} = require('../dist/apps/orchestrator/src/pilots/facebook-messenger/facebook-messenger.cli');

const page = '12401';
const person = '12402';
const thread = 't_12403';
const incoming = 'm_latest_incoming';
const token = 'local-simulated-page-token';
const appSecret = 'local-simulated-app-secret';
const proof = createHmac('sha256', appSecret).update(token).digest('hex');
const replyText = 'Takk fyrir skilaboðin.\nVið höfum samband.';

test('Facebook Messenger pilot over a simulated Meta HTTP server', async (t) => {
  process.env.FACEBOOK_MESSENGER_PILOT_PAGE_ID = page;
  process.env.FACEBOOK_MESSENGER_PILOT_PAGE_TOKEN = token;
  process.env.FACEBOOK_MESSENGER_PILOT_APP_SECRET = appSecret;
  const directory = await mkdtemp(join(tmpdir(), 'postiz-messenger-pilot-'));
  const replyFile = join(directory, 'approved-reply.txt');
  t.after(() => rm(directory, { recursive: true, force: true }));
  await writeFile(replyFile, replyText);

  let pageIdentity;
  let participants;
  let messages;
  let sendResult;
  let reflectSend;
  let inboxError;
  let requests;
  let threadDetails;
  let scenario = 0;
  function reset() {
    process.env.FACEBOOK_MESSENGER_PILOT_STATE_DIR = join(
      directory,
      'scenario-' + ++scenario
    );
    pageIdentity = page;
    participants = [{ id: page }, { id: person }];
    messages = [
      {
        id: incoming,
        from: { id: person },
        created_time: new Date(Date.now() - 900).toISOString(),
        message: 'Getið þið hjálpað mér?',
      },
    ];
    sendResult = 'ok';
    reflectSend = true;
    inboxError = false;
    threadDetails = {};
    requests = [];
  }
  reset();

  const server = createServer(async (request, response) => {
    try {
      assert.equal(request.headers.authorization, 'Bearer ' + token);
      const url = new URL(request.url, 'http://127.0.0.1');
      assert.equal(url.searchParams.get('appsecret_proof'), proof);
      requests.push({ method: request.method, url });
      const json = (body, status = 200) => {
        response.writeHead(status, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify(body));
      };
      if (request.method === 'GET' && url.pathname === '/v27.0/me') {
        json({ id: pageIdentity, name: 'Simulated Facebook Page' });
        return;
      }
      if (
        request.method === 'GET' &&
        url.pathname === '/v27.0/' + page + '/conversations'
      ) {
        assert.equal(url.searchParams.get('platform'), 'messenger');
        assert.equal(url.searchParams.get('fields'), 'id,updated_time');
        if (inboxError) {
          json({ error: { code: 10, message: 'Rejected ' + token } }, 400);
          return;
        }
        json({
          data: [{ id: thread, updated_time: messages[0].created_time }],
          paging: {
            next: 'https://example.test/?access_token=' + token,
            cursors: { after: 'cursor-two' },
          },
        });
        return;
      }
      if (request.method === 'GET' && url.pathname === '/v27.0/' + thread) {
        json({
          id: thread,
          participants: { data: participants },
          ...threadDetails,
        });
        return;
      }
      if (
        request.method === 'GET' &&
        url.pathname === '/v27.0/' + thread + '/messages'
      ) {
        json({ data: messages });
        return;
      }
      assert.equal(request.method, 'POST');
      assert.equal(url.pathname, '/v27.0/' + page + '/messages');
      let body = '';
      for await (const chunk of request) body += chunk;
      assert.deepEqual(JSON.parse(body), {
        recipient: { id: person },
        messaging_type: 'RESPONSE',
        message: { text: replyText },
        reply_to: { mid: incoming },
      });
      if (sendResult === 'reject') {
        json({ error: { code: 10 } }, 400);
        return;
      }
      if (reflectSend) {
        messages.unshift({
          id: 'm_new_reply',
          from: { id: page },
          created_time: new Date().toISOString(),
          message: replyText,
        });
      }
      if (sendResult === 'disconnect') {
        response.destroy();
        return;
      }
      json({ recipient_id: person, message_id: 'm_new_reply' });
    } catch (error) {
      response.writeHead(500);
      response.end(String(error));
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const fetchFixture = (input, options) => {
    const url = new URL(input);
    assert.equal(url.origin, 'https://graph.facebook.com');
    return fetch(
      'http://127.0.0.1:' + server.address().port + url.pathname + url.search,
      options
    );
  };
  const run = (...args) => runFacebookMessengerPilot(args, fetchFixture);
  const reply = (messageId = incoming) =>
    run('reply', thread, messageId, replyFile);
  const sends = () => requests.filter(({ method }) => method === 'POST').length;

  await t.test(
    'verify samples the inbox without fetching message text',
    async () => {
      reset();
      const result = await run('verify');
      assert.deepEqual(result, {
        pageId: page,
        pageName: 'Simulated Facebook Page',
        inboxAccessible: true,
        threadSampleCount: 1,
      });
      assert.equal(requests.length, 2);
      assert.equal(requests[1].url.searchParams.get('limit'), '1');
      assert.equal(sends(), 0);
    }
  );

  await t.test(
    'inbox pagination and selected conversation use read-only calls',
    async () => {
      reset();
      assert.equal((await run('inbox', 'cursor-one')).nextCursor, 'cursor-two');
      assert.equal(requests[1].url.searchParams.get('after'), 'cursor-one');
      assert.deepEqual((await run('read', thread)).messages, [
        {
          id: incoming,
          direction: 'incoming',
          createdAt: messages[0].created_time,
          text: messages[0].message,
        },
      ]);
      assert.equal(sends(), 0);
    }
  );

  await t.test(
    'wrong Page and unrelated conversations are rejected',
    async () => {
      reset();
      pageIdentity = person;
      await assert.rejects(run('inbox'), /different identity/);
      assert.equal(requests.length, 1);
      reset();
      participants = [{ id: '999' }, { id: person }];
      await assert.rejects(reply(), /one-person conversation/);
      assert.equal(requests.length, 2);
      assert.equal(sends(), 0);
    }
  );

  await t.test(
    'stale and expired replies are rejected before sending',
    async () => {
      reset();
      await assert.rejects(reply('m_older_incoming'), /changed/);
      messages[0].created_time = new Date(
        Date.now() - 25 * 3600000
      ).toISOString();
      await assert.rejects(reply(), /24-hour reply window/);
      assert.equal(sends(), 0);
    }
  );

  await t.test(
    'a reviewed reply is sent and visible in the conversation',
    async () => {
      reset();
      assert.deepEqual(await reply(), {
        conversationId: thread,
        messageId: 'm_new_reply',
      });
      assert.equal((await run('read', thread)).messages[0].text, replyText);
      await assert.rejects(reply(), /changed/);
      assert.equal(sends(), 1);
    }
  );

  await t.test(
    'a disconnected send reports uncertainty and does not retry',
    async () => {
      reset();
      sendResult = 'disconnect';
      reflectSend = false;
      await assert.rejects(reply(), /did not confirm the reply/);
      await assert.rejects(reply(), /already attempted/);
      assert.equal(sends(), 1);
    }
  );

  await t.test(
    'concurrent replies to one approval perform one write',
    async () => {
      reset();
      reflectSend = false;
      const results = await Promise.allSettled([reply(), reply()]);
      assert.equal(
        results.filter(({ status }) => status === 'fulfilled').length,
        1
      );
      assert.equal(sends(), 1);
    }
  );

  await t.test(
    'a Page reply with the same timestamp prevents a stale send',
    async () => {
      reset();
      messages.push({
        id: 'm_reply_from_facebook',
        from: { id: page },
        created_time: messages[0].created_time,
        message: 'Someone already replied.',
      });
      await assert.rejects(reply(), /order of the latest messages/);
      assert.equal(sends(), 0);
    }
  );

  await t.test('a newer thread is refreshed before sending', async () => {
    reset();
    threadDetails.updated_time = new Date().toISOString();
    await assert.rejects(reply(), /order of the latest messages/);
    assert.equal(sends(), 0);
  });

  await t.test(
    'a missing timestamp cannot mask a newer Page reply',
    async () => {
      reset();
      messages.push(
        { id: 'm_unknown_time', from: { id: person } },
        {
          id: 'm_newer_page_reply',
          from: { id: page },
          created_time: new Date().toISOString(),
        }
      );
      await assert.rejects(reply(), /order of the latest messages/);
      assert.equal(sends(), 0);
    }
  );

  await t.test(
    'a routed thread owned by another app stays read-only',
    async () => {
      reset();
      threadDetails.is_owner = false;
      assert.equal((await run('read', thread)).messages.length, 1);
      await assert.rejects(reply(), /another app/);
      assert.equal(sends(), 0);
    }
  );

  await t.test(
    'an explicit Meta rejection permits retry after it is resolved',
    async () => {
      reset();
      sendResult = 'reject';
      await assert.rejects(reply(), /HTTP 400 \(code 10\)/);
      sendResult = 'ok';
      assert.equal((await reply()).messageId, 'm_new_reply');
      assert.equal(sends(), 2);
    }
  );

  await t.test('provider errors disclose status and code only', async () => {
    reset();
    inboxError = true;
    await assert.rejects(run('verify'), {
      message: 'Meta Graph returned HTTP 400 (code 10).',
    });
  });
});
