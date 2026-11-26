import { createHmac } from 'node:crypto';
import { Context } from '@temporalio/activity';
import { ApplicationFailure } from '@temporalio/common';

export interface FacebookCoverPilotCredentials {
  pageId: string;
  pageToken: string;
  appSecret?: string;
}

export interface FacebookCover {
  photoId: string;
  offsetX?: number;
  offsetY?: number;
}

export interface FacebookCoverPilotPlan {
  pageId: string;
  coverPhotoId: string;
  startsAt: number;
  endsAt: number;
}

interface MetaCover {
  id?: string;
  cover_id?: string;
  offset_x?: number;
  offset_y?: number;
}

interface GraphResponse {
  id?: string;
  name?: string;
  from?: { id?: string };
  cover?: MetaCover;
  success?: boolean;
  error?: { code?: number; is_transient?: boolean };
}

const graphOrigin = 'https://graph.facebook.com/v27.0/';

function reject(message: string): never {
  throw ApplicationFailure.nonRetryable(message, 'FacebookCoverPilotRejected');
}

function readOffset(offset: number | undefined): number | undefined {
  if (
    offset !== undefined &&
    (!Number.isInteger(offset) || offset < 0 || offset > 100)
  ) {
    reject('The pilot can restore only integer cover offsets from 0 to 100.');
  }
  return offset;
}

function photoIdOf(cover: MetaCover | undefined): string | undefined {
  return cover?.id ?? cover?.cover_id;
}

function matchesCover(
  cover: MetaCover | undefined,
  expected: FacebookCover
): boolean {
  return (
    photoIdOf(cover) === expected.photoId &&
    (expected.offsetX === undefined || expected.offsetX === cover?.offset_x) &&
    (expected.offsetY === undefined || expected.offsetY === cover?.offset_y)
  );
}

function observedCover(cover: MetaCover): FacebookCover {
  return {
    photoId: photoIdOf(cover),
    offsetX: cover.offset_x,
    offsetY: cover.offset_y,
  };
}

function temporaryCover(plan: FacebookCoverPilotPlan): FacebookCover {
  return { photoId: plan.coverPhotoId, offsetX: 50, offsetY: 50 };
}

export function createFacebookCoverPilotActivities(
  credentials: FacebookCoverPilotCredentials,
  fetchGraph: typeof fetch = fetch
) {
  if (!/^\d+$/.test(credentials.pageId) || !credentials.pageToken.trim()) {
    reject('Configure a numeric test Page ID and its Page access token.');
  }

  const proof = credentials.appSecret
    ? createHmac('sha256', credentials.appSecret)
        .update(credentials.pageToken)
        .digest('hex')
    : undefined;

  async function graph(
    path: string,
    fields?: string,
    cover?: FacebookCover
  ): Promise<GraphResponse> {
    const url = new URL(path, graphOrigin);
    if (fields) url.searchParams.set('fields', fields);
    if (proof) url.searchParams.set('appsecret_proof', proof);

    let response: Response;
    try {
      response = await fetchGraph(url, {
        method: cover ? 'POST' : 'GET',
        redirect: 'error',
        signal: AbortSignal.timeout(8_000),
        headers: {
          Authorization: `Bearer ${credentials.pageToken}`,
          ...(cover ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(cover
          ? {
              body: JSON.stringify({
                cover: cover.photoId,
                offset_x: cover.offsetX,
                offset_y: cover.offsetY,
                no_feed_story: true,
                no_notification: true,
              }),
            }
          : {}),
      });
    } catch {
      throw new Error('Could not reach the Meta Graph API.');
    }

    const result = (await response
      .json()
      .catch(() => null)) as GraphResponse | null;
    if (!response.ok || !result || result.error) {
      const code = result?.error?.code;
      const message = `Meta Graph returned HTTP ${response.status}${
        Number.isInteger(code) ? ` (code ${code})` : ''
      }.`;
      const transient =
        result?.error?.is_transient ||
        [1, 2, 4, 17, 32, 341, 613].includes(code) ||
        response.status === 408 ||
        response.status === 429 ||
        response.status >= 500;
      if (
        !transient &&
        (result?.error || (response.status >= 400 && response.status < 500))
      ) {
        reject(message);
      }
      throw new Error(message);
    }
    return result;
  }

  async function readPage(pageId: string) {
    if (pageId !== credentials.pageId)
      reject('The campaign targets a different Page than this worker.');
    const page = await graph(
      'me',
      'id,name,cover{id,cover_id,offset_x,offset_y}'
    );
    if (page.id !== pageId)
      reject('The Page access token belongs to a different identity.');
    return page;
  }

  async function verifyPhoto(pageId: string, photoId: string) {
    if (!/^\d+$/.test(photoId)) reject('Use a numeric Meta Page photo ID.');
    const photo = await graph(photoId, 'id,from{id}');
    if (photo.id !== photoId || photo.from?.id !== pageId) {
      reject('Meta did not confirm that the photo belongs to the test Page.');
    }
  }

  async function setCover(pageId: string, target: FacebookCover) {
    const result = await graph(pageId, undefined, target);
    if (result.success !== true)
      throw new Error('Meta did not confirm the cover update.');
    const page = await readPage(pageId);
    if (photoIdOf(page.cover) !== target.photoId)
      throw new Error('The cover update is not visible in Meta yet.');
    return page.cover;
  }

  return {
    async captureFacebookCoverPilot(
      plan: Pick<FacebookCoverPilotPlan, 'pageId' | 'coverPhotoId'>
    ) {
      const page = await readPage(plan.pageId);
      const photoId = photoIdOf(page.cover);
      if (!/^\d+$/.test(photoId || ''))
        reject('Set a regular cover on the test Page before scheduling.');
      if (photoId === plan.coverPhotoId)
        reject('Choose a different photo for the temporary cover.');

      const cover = observedCover(page.cover);
      readOffset(cover.offsetX);
      readOffset(cover.offsetY);
      await verifyPhoto(plan.pageId, photoId);
      await verifyPhoto(plan.pageId, plan.coverPhotoId);
      return { pageName: page.name, cover };
    },

    async applyFacebookCoverPilot(
      plan: FacebookCoverPilotPlan,
      baseline: FacebookCover
    ) {
      const activity = Context.current();
      activity.heartbeat();
      let page: GraphResponse;
      try {
        page = await readPage(plan.pageId);
      } catch (error) {
        return {
          state: 'apply-not-attempted',
          reason: error instanceof Error ? error.message : 'Page read failed.',
        } as const;
      }
      if (!matchesCover(page.cover, baseline))
        return { state: 'cover-changed' } as const;
      if (Date.now() >= plan.endsAt) return { state: 'expired' } as const;
      activity.heartbeat();
      if (activity.cancellationSignal.aborted)
        return { state: 'stopped' } as const;
      const target = temporaryCover(plan);
      try {
        const cover = await setCover(plan.pageId, target);
        return { state: 'applied', cover: observedCover(cover) } as const;
      } catch (error) {
        if (error instanceof ApplicationFailure && error.nonRetryable)
          throw error;
        // A disconnected response may still have reached Meta. Only read the Page again.
        const observed = await readPage(plan.pageId).catch(() => undefined);
        if (matchesCover(observed?.cover, target)) {
          return {
            state: 'applied',
            cover: observedCover(observed.cover),
          } as const;
        }
        return { state: 'apply-unconfirmed' } as const;
      }
    },

    async restoreFacebookCoverPilot(
      plan: FacebookCoverPilotPlan,
      baseline: FacebookCover,
      appliedCover?: FacebookCover
    ) {
      const page = await readPage(plan.pageId);
      let cover = page.cover;
      if (photoIdOf(cover) === plan.coverPhotoId) {
        if (!matchesCover(cover, appliedCover ?? temporaryCover(plan))) {
          return appliedCover
            ? ('cover-changed' as const)
            : ('apply-unconfirmed' as const);
        }
        cover = await setCover(plan.pageId, baseline);
      } else if (photoIdOf(cover) !== baseline.photoId) {
        return 'cover-changed' as const;
      } else if (!appliedCover && matchesCover(cover, baseline)) {
        return 'apply-unconfirmed' as const;
      }
      if (!matchesCover(cover, baseline)) {
        return 'restored-photo-crop-differs' as const;
      }
      return 'restored' as const;
    },
  };
}
