const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { setTimeout: wait } = require('node:timers/promises');
const { test } = require('node:test');
const { Client, Connection } = require('@temporalio/client');
const {
  NativeConnection,
  Worker,
  bundleWorkflowCode,
} = require('@temporalio/worker');
const {
  runFacebookCoverPilotCli,
} = require('../dist/apps/orchestrator/src/pilots/facebook-cover/facebook-cover-pilot.cli');
const {
  createFacebookCoverPilotActivities,
} = require('../dist/apps/orchestrator/src/pilots/facebook-cover/facebook-cover-pilot.graph');

const pageId = '167001';
const regularPhoto = '167002';
const themePhoto = '167003';
const manualPhoto = '167004';
const accessToken = 'simulated-page-token';
const baseline = { id: regularPhoto, offset_x: 40, offset_y: 60 };

async function until(predicate) {
  const deadline = Date.now() + 15_000;
  while (!(await predicate())) {
    assert.ok(
      Date.now() < deadline,
      'The simulated Page did not reach the expected state'
    );
    await wait(25);
  }
}

test(
  'Facebook cover pilot over local Temporal and a simulated Meta HTTP server',
  { timeout: 90_000 },
  async (t) => {
    const { TEMPORAL_ADDRESS: address, TEMPORAL_NAMESPACE: namespace } =
      process.env;
    assert.match(address, /^127\.0\.0\.1:\d+$/);
    assert.equal(namespace, 'postiz-cover-pilot');
    process.env.FACEBOOK_COVER_PILOT_PAGE_ID = pageId;
    process.env.FACEBOOK_COVER_PILOT_PAGE_TOKEN = accessToken;
    delete process.env.FACEBOOK_COVER_PILOT_APP_SECRET;
    delete process.env.TEMPORAL_API_KEY;
    process.env.TEMPORAL_TLS = 'false';

    let cover;
    let writes;
    let onWrite;
    let onPhotoRead;
    let failPageRead;
    let simulatedIdentity;
    function reset() {
      cover = { ...baseline };
      writes = [];
      onWrite = undefined;
      onPhotoRead = undefined;
      failPageRead = false;
      simulatedIdentity = pageId;
    }
    reset();

    const graph = createServer(async (request, response) => {
      try {
        assert.equal(request.headers.authorization, `Bearer ${accessToken}`);
        const { pathname } = new URL(request.url, 'http://127.0.0.1');
        const json = (body, status = 200) => {
          response.writeHead(status, { 'Content-Type': 'application/json' });
          response.end(JSON.stringify(body));
        };
        if (request.method === 'GET' && pathname === '/v27.0/me') {
          if (failPageRead) {
            failPageRead = false;
            json({ error: { code: 2 } }, 503);
            return;
          }
          json({ id: simulatedIdentity, name: 'Simulated Test Page', cover });
          return;
        }
        if (
          request.method === 'GET' &&
          [regularPhoto, themePhoto].some((id) => pathname === `/v27.0/${id}`)
        ) {
          const photoId = pathname.split('/').at(-1);
          onPhotoRead?.(photoId);
          json({ id: photoId, from: { id: pageId } });
          return;
        }
        assert.equal(request.method, 'POST');
        assert.equal(pathname, `/v27.0/${pageId}`);
        let input = '';
        for await (const chunk of request) input += chunk;
        const body = JSON.parse(input);
        assert.equal(body.no_feed_story, true);
        assert.equal(body.no_notification, true);
        assert.ok([regularPhoto, themePhoto].includes(body.cover));
        writes.push(body);
        const result = onWrite?.(body);
        if (result === 'reject') {
          json({ error: { code: 2 } }, 503);
          return;
        }
        const nextCover = {
          id: body.cover,
          offset_x: body.offset_x ?? 50,
          offset_y: body.offset_y ?? 50,
        };
        if (result === 'late-write') {
          void wait(500).then(() => {
            cover = nextCover;
          });
          response.destroy();
          return;
        }
        cover = nextCover;
        if (result === 'disconnect') {
          response.destroy();
          return;
        }
        json({ success: true });
      } catch (error) {
        response.writeHead(500);
        response.end(String(error));
      }
    });
    await new Promise((resolve) => graph.listen(0, '127.0.0.1', resolve));
    const originalFetch = global.fetch;
    global.fetch = (input, options) => {
      const url = new URL(input);
      assert.equal(url.origin, 'https://graph.facebook.com');
      return originalFetch(
        `http://127.0.0.1:${graph.address().port}${url.pathname}${url.search}`,
        options
      );
    };
    t.after(() => {
      global.fetch = originalFetch;
      return new Promise((resolve) => graph.close(resolve));
    });

    const connection = await Connection.connect({ address });
    const workerConnection = await NativeConnection.connect({ address });
    const client = new Client({ connection, namespace });
    const taskQueue = `facebook-cover-pilot-${pageId}`;
    const workflowId = `facebook-cover-pilot:${pageId}`;
    const workflowBundle = await bundleWorkflowCode({
      workflowsPath: require.resolve(
        '../dist/apps/orchestrator/src/pilots/facebook-cover/facebook-cover-pilot.workflow.v1'
      ),
    });
    const activities = createFacebookCoverPilotActivities({
      pageId,
      pageToken: accessToken,
    });
    let worker;
    let running;
    async function startWorker() {
      worker = await Worker.create({
        connection: workerConnection,
        namespace,
        taskQueue,
        workflowBundle,
        activities,
      });
      running = worker.run();
    }
    async function stopWorker() {
      if (worker?.getState() === 'RUNNING') worker.shutdown();
      await running;
    }
    t.after(async () => {
      await stopWorker();
      await workerConnection.close();
      await connection.close();
    });
    await startWorker();

    async function schedule(startIn, endIn) {
      const now = Date.now();
      const { runId } = await runFacebookCoverPilotCli([
        'schedule',
        themePhoto,
        new Date(now + startIn).toISOString(),
        new Date(now + endIn).toISOString(),
      ]);
      return client.workflow.getHandle(workflowId, runId);
    }

    async function stop() {
      const { runId } = await runFacebookCoverPilotCli(['status']);
      return runFacebookCoverPilotCli(['stop', runId]);
    }

    await t.test(
      'preflight is read-only and rejects the wrong Page token identity',
      async () => {
        const snapshot = await runFacebookCoverPilotCli([
          'preflight',
          themePhoto,
        ]);
        assert.equal(snapshot.pageName, 'Simulated Test Page');
        assert.equal(snapshot.regularCover.photoId, regularPhoto);
        simulatedIdentity = '99999';
        await assert.rejects(
          runFacebookCoverPilotCli(['preflight', themePhoto]),
          /different identity/
        );
        assert.deepEqual(writes, []);
        reset();
      }
    );

    await t.test(
      'start and restore run at the scheduled times across a real worker restart',
      async () => {
        reset();
        const handle = await schedule(1_200, 3_800);
        assert.equal(cover.id, regularPhoto);
        await until(() => cover.id === themePhoto);
        const status = await runFacebookCoverPilotCli(['status']);
        assert.equal(status.memo.baselineCover.photoId, regularPhoto);
        await stopWorker();
        await startWorker();
        assert.equal((await handle.result()).state, 'restored');
        assert.deepEqual(cover, baseline);
        assert.deepEqual(
          writes.map(({ cover: photo }) => photo),
          [themePhoto, regularPhoto]
        );
      }
    );

    await t.test(
      'an applied write with a lost response is recognized without a duplicate write',
      async () => {
        reset();
        onWrite = (body) =>
          body.cover === themePhoto && writes.length === 1
            ? 'disconnect'
            : undefined;
        const handle = await schedule(0, 3_000);
        assert.equal((await handle.result()).state, 'restored');
        assert.deepEqual(
          writes.map(({ cover: photo }) => photo),
          [themePhoto, regularPhoto]
        );
      }
    );

    await t.test(
      'a stop restores the original crop or preserves a manually selected cover',
      async () => {
        reset();
        let handle = await schedule(0, 20_000);
        await until(() => cover.id === themePhoto);
        await stop();
        assert.deepEqual(await handle.result(), {
          state: 'restored',
          stopped: true,
        });
        assert.deepEqual(cover, baseline);

        reset();
        handle = await schedule(0, 20_000);
        await until(() => cover.id === themePhoto);
        cover = { id: manualPhoto, offset_x: 33, offset_y: 22 };
        await stop();
        assert.deepEqual(await handle.result(), {
          state: 'cover-changed',
          stopped: true,
        });
        assert.equal(cover.id, manualPhoto);
        assert.equal(writes.length, 1);
      }
    );

    await t.test(
      'a crop changed after capture is preserved before applying',
      async () => {
        reset();
        let themeReads = 0;
        onPhotoRead = (id) => {
          if (id === themePhoto && ++themeReads === 2) cover.offset_x = 73;
        };
        const handle = await schedule(0, 2_000);
        assert.equal((await handle.result()).state, 'cover-changed');
        assert.equal(cover.offset_x, 73);
        assert.deepEqual(writes, []);
      }
    );

    await t.test(
      'a failure before any write preserves an operator who selected the theme photo',
      async () => {
        reset();
        let themeReads = 0;
        onPhotoRead = (id) => {
          if (id === themePhoto && ++themeReads === 2) {
            cover = { id: themePhoto, offset_x: 30, offset_y: 40 };
            failPageRead = true;
          }
        };
        const handle = await schedule(0, 2_000);
        const outcome = await handle.result().catch(() => null);
        assert.deepEqual(cover, { id: themePhoto, offset_x: 30, offset_y: 40 });
        assert.deepEqual(writes, []);
        assert.equal(outcome?.state, 'apply-not-attempted');
      }
    );

    await t.test(
      'a stop sends no later apply after a failed write',
      async () => {
        reset();
        onWrite = () => (writes.length === 1 ? 'reject' : undefined);
        const handle = await schedule(0, 20_000);
        await until(() => writes.length === 1);
        await stop();
        assert.deepEqual(await handle.result(), {
          state: 'apply-unconfirmed',
          stopped: true,
        });
        assert.equal(cover.id, regularPhoto);
        assert.equal(writes.length, 1);
      }
    );

    await t.test(
      'the final recheck restores a delayed apply after a lost response and stop',
      async () => {
        reset();
        onWrite = (body) =>
          body.cover === themePhoto ? 'late-write' : undefined;
        const handle = await schedule(0, 20_000);
        await until(() => writes.length === 1);
        await stop();
        assert.deepEqual(await handle.result(), {
          state: 'restored',
          stopped: true,
        });
        assert.deepEqual(cover, baseline);
        assert.deepEqual(
          writes.map(({ cover: photo }) => photo),
          [themePhoto, regularPhoto]
        );
      }
    );

    await t.test(
      'an operator recrop of the active cover is preserved',
      async () => {
        reset();
        const handle = await schedule(0, 20_000);
        await until(
          async () =>
            (await runFacebookCoverPilotCli(['status'])).memo.phase === 'active'
        );
        cover.offset_y = 77;
        await stop();
        assert.deepEqual(await handle.result(), {
          state: 'cover-changed',
          stopped: true,
        });
        assert.equal(cover.offset_y, 77);
        assert.equal(writes.length, 1);
      }
    );

    await t.test(
      'a worker that wakes after expiry leaves the cover alone',
      async () => {
        reset();
        await stopWorker();
        const handle = await schedule(0, 550);
        await wait(650);
        await startWorker();
        assert.equal((await handle.result()).state, 'expired');
        assert.deepEqual(writes, []);
      }
    );
  }
);
