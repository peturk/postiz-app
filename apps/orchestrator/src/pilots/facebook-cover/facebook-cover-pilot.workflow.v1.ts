import {
  ActivityCancellationType,
  ApplicationFailure,
  CancellationScope,
  condition,
  defineSignal,
  isCancellation,
  proxyActivities,
  setHandler,
  sleep,
  upsertMemo,
} from '@temporalio/workflow';
import type {
  createFacebookCoverPilotActivities,
  FacebookCover,
  FacebookCoverPilotPlan,
} from './facebook-cover-pilot.graph';

type PilotActivities = ReturnType<typeof createFacebookCoverPilotActivities>;

const { captureFacebookCoverPilot } = proxyActivities<PilotActivities>({
  startToCloseTimeout: '40 seconds',
  scheduleToCloseTimeout: '3 minutes',
  retry: { maximumAttempts: 4, maximumInterval: '15 seconds' },
});
const { applyFacebookCoverPilot } = proxyActivities<PilotActivities>({
  startToCloseTimeout: '40 seconds',
  scheduleToCloseTimeout: '2 minutes',
  heartbeatTimeout: '35 seconds',
  cancellationType: ActivityCancellationType.WAIT_CANCELLATION_COMPLETED,
  retry: { maximumAttempts: 1 },
});
const { restoreFacebookCoverPilot } = proxyActivities<PilotActivities>({
  startToCloseTimeout: '30 seconds',
  scheduleToCloseTimeout: '12 hours',
  retry: { initialInterval: '5 seconds', maximumInterval: '10 minutes' },
});

export const stopFacebookCoverPilot = defineSignal('stopFacebookCoverPilot');

export async function facebookCoverPilotV1(plan: FacebookCoverPilotPlan) {
  if (
    !/^\d+$/.test(plan.pageId) ||
    !/^\d+$/.test(plan.coverPhotoId) ||
    !Number.isSafeInteger(plan.startsAt) ||
    !Number.isSafeInteger(plan.endsAt) ||
    plan.startsAt >= plan.endsAt
  ) {
    throw ApplicationFailure.nonRetryable(
      'Provide a Page, cover photo, and valid start and end times.'
    );
  }

  let stopped = false;
  const applyScope = new CancellationScope();
  setHandler(stopFacebookCoverPilot, () => {
    stopped = true;
    applyScope.cancel();
  });
  if (Date.now() < plan.startsAt)
    await condition(() => stopped, plan.startsAt - Date.now());
  if (stopped || Date.now() >= plan.endsAt) {
    const state = stopped ? 'stopped' : 'expired';
    upsertMemo({ phase: state });
    return { state };
  }

  upsertMemo({ phase: 'capturing' });
  const { pageName, cover } = await captureFacebookCoverPilot(plan);
  if (stopped || Date.now() >= plan.endsAt) {
    const state = stopped ? 'stopped' : 'expired';
    upsertMemo({ phase: state });
    return { state };
  }

  // Publish the recovery photo ID before the first write. Memo data contains no credentials.
  upsertMemo({ pageName, baselineCover: cover, phase: 'applying' });
  let needsRestore = true;
  let appliedCover: FacebookCover | undefined;
  let state: string;
  try {
    const result = await applyScope.run(() =>
      applyFacebookCoverPilot(plan, cover)
    );
    if (result.state !== 'applied' && result.state !== 'apply-unconfirmed') {
      needsRestore = false;
      upsertMemo({
        phase: result.state,
        ...(result.state === 'apply-not-attempted'
          ? { applyIssue: result.reason }
          : {}),
      });
      return result;
    }

    if (result.state === 'applied') appliedCover = result.cover;
    upsertMemo({ phase: appliedCover ? 'active' : 'apply-unconfirmed' });
    if (Date.now() < plan.endsAt)
      await condition(() => stopped, plan.endsAt - Date.now());
  } catch (error) {
    if (!stopped || !isCancellation(error)) throw error;
  } finally {
    // The apply activity may have written even if the caller never received a reply.
    if (needsRestore) {
      state = await CancellationScope.nonCancellable(async () => {
        upsertMemo({ phase: 'restoring' });
        let restored = await restoreFacebookCoverPilot(
          plan,
          cover,
          appliedCover
        );
        if (restored === 'apply-unconfirmed') {
          // A late write can arrive after the initial read and still need to be restored.
          await sleep('10 seconds');
          restored = await restoreFacebookCoverPilot(plan, cover, appliedCover);
        }
        upsertMemo({ phase: restored });
        return restored;
      });
    }
  }

  return { state, stopped };
}
