import { Client, Connection, WorkflowIdReusePolicy } from '@temporalio/client';
import { NativeConnection, Worker } from '@temporalio/worker';
import {
  createFacebookCoverPilotActivities,
  FacebookCoverPilotPlan,
} from './facebook-cover-pilot.graph';

const usage = [
  'cover-pilot preflight <page-photo-id>',
  'cover-pilot worker',
  'cover-pilot schedule <page-photo-id> <start-utc> <end-utc>',
  'cover-pilot status',
  'cover-pilot stop <run-id>',
].join('\n');

function utcTime(value: string): number {
  const timestamp = Date.parse(value);
  const iso = value.includes('.') ? value : value.replace(/Z$/, '.000Z');
  if (
    !Number.isFinite(timestamp) ||
    new Date(timestamp).toISOString() !== iso
  ) {
    throw new Error('Use UTC timestamps such as 2026-12-31T18:00:00Z.');
  }
  return timestamp;
}

export async function runFacebookCoverPilotCli(args: string[]) {
  const [command, ...values] = args;
  const counts = { preflight: 1, worker: 0, schedule: 3, status: 0, stop: 1 };
  if (
    !Object.prototype.hasOwnProperty.call(counts, command) ||
    values.length !== counts[command]
  ) {
    throw new Error(usage);
  }

  const pageId = process.env.FACEBOOK_COVER_PILOT_PAGE_ID?.trim();
  if (!pageId || !/^\d+$/.test(pageId))
    throw new Error('Configure the test Page ID.');
  const taskQueue = `facebook-cover-pilot-${pageId}`;
  const workflowId = `facebook-cover-pilot:${pageId}`;
  const namespace = process.env.TEMPORAL_NAMESPACE || 'default';
  const connectionOptions = {
    address: process.env.TEMPORAL_ADDRESS || 'localhost:7233',
    ...(process.env.TEMPORAL_TLS === 'true' ? { tls: true } : {}),
    ...(process.env.TEMPORAL_API_KEY
      ? { apiKey: process.env.TEMPORAL_API_KEY }
      : {}),
  };

  const activities = () =>
    createFacebookCoverPilotActivities({
      pageId,
      pageToken: process.env.FACEBOOK_COVER_PILOT_PAGE_TOKEN || '',
      appSecret: process.env.FACEBOOK_COVER_PILOT_APP_SECRET,
    });

  if (command === 'preflight') {
    const { pageName, cover } = await activities().captureFacebookCoverPilot({
      pageId,
      coverPhotoId: values[0],
    });
    return { pageId, pageName, regularCover: cover, temporaryCover: values[0] };
  }

  if (command === 'worker') {
    const pilotActivities = activities();
    const connection = await NativeConnection.connect(connectionOptions);
    try {
      const worker = await Worker.create({
        connection,
        namespace,
        taskQueue,
        workflowsPath: require.resolve('./facebook-cover-pilot.workflow.v1'),
        activities: pilotActivities,
      });
      await worker.run();
    } finally {
      await connection.close();
    }
    return;
  }

  const connection = await Connection.connect(connectionOptions);
  try {
    const client = new Client({ connection, namespace });
    if (command === 'status') {
      const { runId, status, memo } = await client.workflow
        .getHandle(workflowId)
        .describe();
      return { workflowId, runId, status: status.name, memo };
    }
    if (command === 'stop') {
      const [runId] = values;
      if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(runId)) {
        throw new Error('Pass the exact run ID returned by schedule.');
      }
      await client.workflow
        .getHandle(workflowId, runId)
        .signal('stopFacebookCoverPilot');
      return { workflowId, runId, state: 'stop-requested' };
    }

    const plan: FacebookCoverPilotPlan = {
      pageId,
      coverPhotoId: values[0],
      startsAt: utcTime(values[1]),
      endsAt: utcTime(values[2]),
    };
    if (plan.endsAt <= Date.now() || plan.startsAt >= plan.endsAt) {
      throw new Error(
        'Give the campaign a future end time after its start time.'
      );
    }
    const { pageName } = await activities().captureFacebookCoverPilot(plan);
    const scheduled = await client.workflow.start('facebookCoverPilotV1', {
      args: [plan],
      taskQueue,
      workflowId,
      workflowIdReusePolicy: WorkflowIdReusePolicy.ALLOW_DUPLICATE,
      memo: { pageName, campaign: plan, phase: 'scheduled' },
    });
    return {
      pageId,
      pageName,
      workflowId,
      runId: scheduled.firstExecutionRunId,
    };
  } finally {
    await connection.close();
  }
}

if (require.main === module) {
  runFacebookCoverPilotCli(process.argv.slice(2))
    .then((output) => {
      if (output) console.log(JSON.stringify(output, null, 2));
    })
    .catch((error: Error) => {
      console.error(error.message);
      process.exitCode = 1;
    });
}
