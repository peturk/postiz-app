import {
  AnalyticsData,
  AuthTokenDetails,
  PendingCheckResponse,
  PostDetails,
  PostResponse,
  SocialProvider,
} from '@gitroom/nestjs-libraries/integrations/social/social.integrations.interface';
import { makeId } from '@gitroom/nestjs-libraries/services/make.is';
import dayjs from 'dayjs';
import {
  BadBody,
  SocialAbstract,
  ValidityMedia,
} from '@gitroom/nestjs-libraries/integrations/social.abstract';
import {
  FacebookDto,
  FACEBOOK_PRESET_MAX_CHARS,
} from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/facebook.dto';
import { DribbbleDto } from '@gitroom/nestjs-libraries/dtos/posts/providers-settings/dribbble.dto';
import { Integration } from '@prisma/client';
import { hasExtension } from '@gitroom/helpers/utils/has.extension';
import { timer } from '@gitroom/helpers/utils/timer';
import { Rules } from '@gitroom/nestjs-libraries/chat/rules.description.decorator';
import { Tool } from '@gitroom/nestjs-libraries/integrations/tool.decorator';
import { ioRedis } from '@gitroom/nestjs-libraries/redis/redis.service';

// Granted on connect for the Page tools (cover, picture, Messenger).
const pageToolScopes = ['pages_manage_metadata', 'pages_messaging'];

@Rules(
  "Facebook posts can be text only, or include photos or a video. If it's a story, it must have at least one attachment (photo or video), and each media is published as a separate story."
)
export class FacebookProvider extends SocialAbstract implements SocialProvider {
  identifier = 'facebook';
  name = 'Facebook Page';
  isBetweenSteps = true;
  scopes = [
    'pages_show_list',
    'business_management',
    'pages_manage_posts',
    'pages_manage_engagement',
    'pages_read_engagement',
    'read_insights',
    ...pageToolScopes,
  ];
  override maxConcurrentJob = 500; // Facebook has reasonable rate limits
  editor = 'normal' as const;
  maxLength() {
    return 63206;
  }
  dto = FacebookDto;

  override async checkValidity(
    [firstPost]: Array<ValidityMedia[]>,
    settings: any
  ): Promise<string | true> {
    if (settings?.post_type === 'story') {
      if (!firstPost?.length) {
        return 'Story should have at least one media';
      }
    }
    return true;
  }

  override handleErrors(
    body: string,
    status: number
  ):
    | {
        type: 'refresh-token' | 'bad-body';
        value: string;
      }
    | undefined {
    // Access token validation errors - require re-authentication
    if (body.indexOf('Error validating access token') > -1) {
      return {
        type: 'refresh-token' as const,
        value: 'Please re-authenticate your Facebook account',
      };
    }

    if (body.indexOf('REVOKED_ACCESS_TOKEN') > -1) {
      return {
        type: 'refresh-token' as const,
        value: 'Access token has been revoked, please re-authenticate',
      };
    }

    if (body.indexOf('1366046') > -1) {
      return {
        type: 'bad-body' as const,
        value: 'Photos should be smaller than 4 MB and saved as JPG, PNG',
      };
    }

    if (body.indexOf('1390008') > -1) {
      return {
        type: 'bad-body' as const,
        value: 'You are posting too fast, please slow down',
      };
    }

    // Content policy violations
    if (body.indexOf('1346003') > -1) {
      return {
        type: 'bad-body' as const,
        value: 'Content flagged as abusive by Facebook',
      };
    }

    if (body.indexOf('1404006') > -1) {
      return {
        type: 'bad-body' as const,
        value:
          "We couldn't post your comment, A security check in facebook required to proceed.",
      };
    }

    if (body.indexOf('2069019') > -1) {
      return {
        type: 'bad-body' as const,
        value: 'Invalid file',
      };
    }

    if (body.indexOf('1404102') > -1) {
      return {
        type: 'bad-body' as const,
        value: 'Content violates Facebook Community Standards',
      };
    }

    // Permission errors
    if (body.indexOf('1404078') > -1) {
      return {
        type: 'refresh-token' as const,
        value: 'Page publishing authorization required, please re-authenticate',
      };
    }

    if (body.indexOf('1366051') > -1) {
      return {
        type: 'bad-body' as const,
        value: 'These photos were already posted.',
      };
    }

    if (body.indexOf('1609008') > -1) {
      return {
        type: 'bad-body' as const,
        value: 'Cannot post Facebook.com links',
      };
    }

    // Parameter validation errors
    if (body.indexOf('2061006') > -1) {
      return {
        type: 'bad-body' as const,
        value: 'Invalid URL format in post content',
      };
    }

    if (body.indexOf('1349125') > -1) {
      return {
        type: 'bad-body' as const,
        value: 'Invalid content format',
      };
    }

    if (body.indexOf('1404112') > -1) {
      return {
        type: 'bad-body' as const,
        value:
          'For security reasons, your account has limited access to the site for a few days',
      };
    }

    if (body.indexOf('Name parameter too long') > -1) {
      return {
        type: 'bad-body' as const,
        value: 'Post content is too long',
      };
    }

    // Service errors - checking specific subcodes first
    if (body.indexOf('1363047') > -1) {
      return {
        type: 'bad-body' as const,
        value: 'Facebook service temporarily unavailable',
      };
    }

    if (body.indexOf('1609010') > -1) {
      return {
        type: 'bad-body' as const,
        value: 'Facebook service temporarily unavailable',
      };
    }

    if (body.indexOf('4854002') > -1) {
      return {
        type: 'bad-body' as const,
        value:
          'Confirm your identity before you can publish as this Page. Open the Facebook app on your phone and follow the instructions',
      };
    }
    if (body.indexOf('(#100) No permission to publish the video') > -1) {
      return {
        type: 'bad-body' as const,
        value: 'Facebook return: No permission to publish the video',
      };
    }
    if (body.indexOf('490') > -1) {
      return {
        type: 'refresh-token' as const,
        value: 'Access token expired, please re-authenticate',
      };
    }

    if (status === 401) {
      return {
        type: 'bad-body' as const,
        value:
          'An unknown error occurred, please try again later or contact support',
      };
    }

    return undefined;
  }

  async refreshToken(refresh_token: string): Promise<AuthTokenDetails> {
    return {
      refreshToken: '',
      expiresIn: 0,
      accessToken: '',
      id: '',
      name: '',
      picture: '',
      username: '',
    };
  }

  async generateAuthUrl() {
    const state = makeId(6);
    return {
      url:
        'https://www.facebook.com/v20.0/dialog/oauth' +
        `?client_id=${process.env.FACEBOOK_APP_ID}` +
        `&redirect_uri=${encodeURIComponent(
          `${process.env.FRONTEND_URL}/integrations/social/facebook`
        )}` +
        `&state=${state}` +
        `&scope=${this.scopes.join(',')}` +
        // Ask again for permissions declined earlier, such as the Page tool scopes.
        '&auth_type=rerequest',
      codeVerifier: makeId(10),
      state,
    };
  }

  async reConnect(
    id: string,
    requiredId: string,
    accessToken: string
  ): Promise<Omit<AuthTokenDetails, 'refreshToken' | 'expiresIn'>> {
    const information = await this.fetchPageInformation(accessToken, {
      page: requiredId,
    });

    return {
      id: information.id,
      name: information.name,
      accessToken: information.access_token,
      picture: information.picture,
      username: information.username,
    };
  }

  async authenticate(params: {
    code: string;
    codeVerifier: string;
    refresh?: string;
  }) {
    const getAccessToken = await (
      await fetch(
        'https://graph.facebook.com/v20.0/oauth/access_token' +
          `?client_id=${process.env.FACEBOOK_APP_ID}` +
          `&redirect_uri=${encodeURIComponent(
            `${process.env.FRONTEND_URL}/integrations/social/facebook${
              params.refresh ? `?refresh=${params.refresh}` : ''
            }`
          )}` +
          `&client_secret=${process.env.FACEBOOK_APP_SECRET}` +
          `&code=${params.code}`
      )
    ).json();

    const { access_token } = await (
      await fetch(
        'https://graph.facebook.com/v20.0/oauth/access_token' +
          '?grant_type=fb_exchange_token' +
          `&client_id=${process.env.FACEBOOK_APP_ID}` +
          `&client_secret=${process.env.FACEBOOK_APP_SECRET}` +
          `&fb_exchange_token=${getAccessToken.access_token}&fields=access_token,expires_in`
      )
    ).json();

    const { data } = await (
      await fetch(
        `https://graph.facebook.com/v20.0/me/permissions?access_token=${access_token}`
      )
    ).json();

    const permissions = data
      .filter((d: any) => d.status === 'granted')
      .map((p: any) => p.permission);
    // Page tools are optional: declining their scopes must not block publishing.
    this.checkScopes(
      this.scopes.filter((scope) => !pageToolScopes.includes(scope)),
      permissions
    );

    const { id, name, picture } = await (
      await fetch(
        `https://graph.facebook.com/v20.0/me?fields=id,name,picture&access_token=${access_token}`
      )
    ).json();

    return {
      id,
      name,
      accessToken: access_token,
      refreshToken: access_token,
      expiresIn: dayjs().add(59, 'days').unix() - dayjs().unix(),
      picture: picture?.data?.url || '',
      username: '',
    };
  }

  async pages(accessToken: string) {
    const seenIds = new Set<string>();
    const allPages: any[] = [];

    const fetchPaginated = async (startUrl: string) => {
      let nextUrl: string | undefined = startUrl;
      while (nextUrl) {
        const response = await (await fetch(nextUrl)).json();
        if (response.data) {
          for (const page of response.data) {
            if (!seenIds.has(page.id)) {
              seenIds.add(page.id);
              allPages.push(page);
            }
          }
        }
        nextUrl = response.paging?.next;
      }
    };

    // Fetch pages the user explicitly shared during the OAuth dialog
    await fetchPaginated(
      `https://graph.facebook.com/v20.0/me/accounts?fields=id,username,name,access_token,picture.type(large)&limit=100&access_token=${accessToken}`
    );

    // Also fetch pages via Business Manager API to discover pages
    // not selected during the OAuth page selection step
    try {
      let bizUrl:
        | string
        | undefined = `https://graph.facebook.com/v20.0/me/businesses?access_token=${accessToken}`;

      while (bizUrl) {
        const bizResponse = await (await fetch(bizUrl)).json();
        if (bizResponse.data) {
          for (const business of bizResponse.data) {
            try {
              await fetchPaginated(
                `https://graph.facebook.com/v20.0/${business.id}/owned_pages?fields=id,username,name,access_token,picture.type(large)&limit=100&access_token=${accessToken}`
              );
            } catch {
              // Continue with other businesses
            }

            try {
              await fetchPaginated(
                `https://graph.facebook.com/v20.0/${business.id}/client_pages?fields=id,username,name,access_token,picture.type(large)&limit=100&access_token=${accessToken}`
              );
            } catch {
              // Continue with other businesses
            }
          }
        }
        bizUrl = bizResponse.paging?.next;
      }
    } catch {
      // Business Manager API not available for all users
    }

    return allPages;
  }

  async fetchPageInformation(accessToken: string, data: { page: string }) {
    const pageId = data.page;
    const fields = 'id,username,name,access_token,picture.type(large)';

    const searchPaginated = async (startUrl: string) => {
      let url: string | undefined = startUrl;
      while (url) {
        const response = await (await fetch(url)).json();
        if (response.data) {
          const page = response.data.find(
            (p: any) => String(p.id) === String(pageId)
          );
          if (page) {
            return {
              id: page.id,
              name: page.name,
              access_token: page.access_token,
              picture: page.picture?.data?.url || '',
              username: page.username,
            };
          }
        }
        url = response.paging?.next;
      }
      return null;
    };

    // 1. Check /me/accounts
    const fromAccounts = await searchPaginated(
      `https://graph.facebook.com/v20.0/me/accounts?fields=${fields}&limit=100&access_token=${accessToken}`
    );
    if (fromAccounts) return fromAccounts;

    // 2. Check Business Manager owned_pages and client_pages
    try {
      let bizUrl:
        | string
        | undefined = `https://graph.facebook.com/v20.0/me/businesses?access_token=${accessToken}`;

      while (bizUrl) {
        const bizResponse = await (await fetch(bizUrl)).json();
        if (bizResponse.data) {
          for (const business of bizResponse.data) {
            try {
              const fromOwned = await searchPaginated(
                `https://graph.facebook.com/v20.0/${business.id}/owned_pages?fields=${fields}&limit=100&access_token=${accessToken}`
              );
              if (fromOwned) return fromOwned;
            } catch {
              // Continue with other businesses
            }

            try {
              const fromClient = await searchPaginated(
                `https://graph.facebook.com/v20.0/${business.id}/client_pages?fields=${fields}&limit=100&access_token=${accessToken}`
              );
              if (fromClient) return fromClient;
            } catch {
              // Continue with other businesses
            }
          }
        }
        bizUrl = bizResponse.paging?.next;
      }
    } catch {
      // Business Manager API not available for all users
    }

    throw new Error('Page not found in your accounts');
  }

  // Single, read-only status check of a story video - the polling loop that
  // used to live inside post() is now driven by the post workflow.
  private async fbVideoStatus(videoId: string, accessToken: string) {
    const { status } = await (
      await this.fetch(
        `https://graph.facebook.com/v20.0/${videoId}?fields=status&access_token=${accessToken}`,
        undefined,
        '',
        0,
        true
      )
    ).json();

    const videoStatus = status?.video_status || 'in_progress';

    if (videoStatus === 'error') {
      throw new BadBody(
        this.identifier,
        JSON.stringify({ status }),
        '{}',
        'Video processing failed'
      );
    }

    return videoStatus === 'upload_complete' || videoStatus === 'ready';
  }

  async postPending(
    id: string,
    accessToken: string,
    postDetails: PostDetails<FacebookDto>[],
    integration: Integration
  ): Promise<PostResponse[]> {
    const [firstPost] = postDetails;
    const isStory = firstPost?.settings?.post_type === 'story';

    if (isStory) {
      // Only upload the media here - uploads are invisible until the
      // publish calls, which run one at a time in finalizePost so a failure
      // can never re-publish the stories that already went out.
      const items = [];
      for (const media of firstPost?.media || []) {
        if (hasExtension(media.path, 'mp4')) {
          const { video_id, upload_url } = await (
            await this.fetch(
              `https://graph.facebook.com/v20.0/${id}/video_stories?upload_phase=start&access_token=${accessToken}`,
              {
                method: 'POST',
              },
              'start video story upload'
            )
          ).json();

          await this.fetch(
            upload_url,
            {
              method: 'POST',
              headers: {
                Authorization: `OAuth ${accessToken}`,
                file_url: media.path,
              },
            },
            'upload video story'
          );

          items.push({ kind: 'video', mediaId: video_id });
        } else {
          const { id: photoId } = await (
            await this.fetch(
              `https://graph.facebook.com/v20.0/${id}/photos?access_token=${accessToken}`,
              {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                  url: media.path,
                  published: false,
                }),
              },
              'upload photo story'
            )
          ).json();

          items.push({ kind: 'photo', mediaId: photoId });
        }
      }

      return [
        {
          id: firstPost.id,
          postId: '',
          releaseURL: '',
          status: 'pending',
          pendingData: {
            postType: 'story',
            items,
            publishedCount: 0,
            lastPostId: '',
          },
        },
      ];
    }

    return this.postNonStory(id, accessToken, postDetails);
  }

  override async checkPostStatus(
    accessToken: string,
    pendingData: {
      postType: 'story';
      items: { kind: 'video' | 'photo'; mediaId: string }[];
      publishedCount: number;
      lastPostId: string;
      attempting?: number | null;
      confirmed?: boolean;
    },
    integration: Integration
  ): Promise<PendingCheckResponse> {
    // A confirmed publish attempt died without reporting its result: Facebook
    // has no API to ask whether a story was published, so never publish that
    // item again - stop with an explicit warning instead.
    if (pendingData.attempting != null && pendingData.confirmed) {
      throw new BadBody(
        this.identifier,
        '{}',
        '{}',
        'Facebook may have already published part of the story, please check your page before posting again to avoid duplicates'
      );
    }

    // wait for every not-yet-published video to finish processing, photos are
    // ready as soon as they are uploaded
    for (const item of pendingData.items.slice(pendingData.publishedCount)) {
      if (item.kind !== 'video') {
        continue;
      }

      if (!(await this.fbVideoStatus(item.mediaId, accessToken))) {
        return { status: 'pending', pendingData };
      }
    }

    // witness the armed publish so finalizePost knows the attempt is uniquely
    // accounted for before it mutates anything
    if (pendingData.attempting != null && !pendingData.confirmed) {
      return {
        status: 'ready',
        pendingData: { ...pendingData, confirmed: true },
      };
    }

    return { status: 'ready', pendingData };
  }

  override async finalizePost(
    accessToken: string,
    pendingData: {
      postType: 'story';
      items: { kind: 'video' | 'photo'; mediaId: string }[];
      publishedCount: number;
      lastPostId: string;
      attempting?: number | null;
      confirmed?: boolean;
    },
    integration: Integration
  ): Promise<PendingCheckResponse> {
    // Publish exactly one story per call, with an arm -> confirm -> publish
    // handshake: the publish only runs after checkPostStatus witnessed the
    // intent, so a run that dies mid-publish is detectable and the item is
    // never published twice.
    if (pendingData.attempting == null || !pendingData.confirmed) {
      return {
        status: 'pending',
        pendingData: {
          ...pendingData,
          attempting: pendingData.publishedCount,
          confirmed: false,
        },
      };
    }

    const item = pendingData.items[pendingData.publishedCount];

    const { post_id: storyPostId } = await (
      await this.fetch(
        item.kind === 'video'
          ? `https://graph.facebook.com/v20.0/${integration.internalId}/video_stories?upload_phase=finish&video_id=${item.mediaId}&access_token=${accessToken}`
          : `https://graph.facebook.com/v20.0/${integration.internalId}/photo_stories?photo_id=${item.mediaId}&access_token=${accessToken}`,
        {
          method: 'POST',
        },
        item.kind === 'video'
          ? 'finish video story upload'
          : 'publish photo story'
      )
    ).json();

    const publishedCount = pendingData.publishedCount + 1;

    if (publishedCount < pendingData.items.length) {
      return {
        status: 'pending',
        pendingData: {
          ...pendingData,
          publishedCount,
          lastPostId: storyPostId,
          attempting: null,
          confirmed: false,
        },
      };
    }

    return {
      status: 'completed',
      postId: storyPostId,
      releaseURL: `https://www.facebook.com/stories/${storyPostId}`,
    };
  }

  // Old blocking behavior, kept for workflow versions before v1.0.6 that don't
  // know how to resolve a `pending` response.
  async post(
    id: string,
    accessToken: string,
    postDetails: PostDetails<FacebookDto>[],
    integration: Integration
  ): Promise<PostResponse[]> {
    const [firstPost] = postDetails;
    const [response] = await this.postPending(
      id,
      accessToken,
      postDetails,
      integration
    );

    if (response.status !== 'pending') {
      return [response];
    }

    let pendingData = response.pendingData;
    const started = Date.now();

    // eslint-disable-next-line no-constant-condition
    while (true) {
      // Cap below the 10-minute activity timeout of the old workflows using
      // this method: failing here (non-retryable) is safe, timing the
      // activity out is not - a retried activity would publish again.
      if (Date.now() - started > 8 * 60 * 1000) {
        throw new BadBody(
          this.identifier,
          '{}',
          '{}',
          'Video processing timed out'
        );
      }

      const check = await this.checkPostStatus(
        accessToken,
        pendingData,
        integration
      );

      if (check.status === 'pending') {
        pendingData = check.pendingData;
        await timer(10000);
        continue;
      }

      const result =
        check.status === 'ready'
          ? await this.finalizePost(accessToken, check.pendingData, integration)
          : check;

      if (result.status === 'completed') {
        return [
          {
            id: firstPost.id,
            postId: result.postId,
            releaseURL: result.releaseURL,
            status: 'success',
          },
        ];
      }

      pendingData = result.pendingData;
    }
  }

  private async postNonStory(
    id: string,
    accessToken: string,
    postDetails: PostDetails<FacebookDto>[]
  ): Promise<PostResponse[]> {
    const [firstPost] = postDetails;

    let finalId = '';
    let finalUrl = '';
    if (hasExtension(firstPost?.media?.[0]?.path, 'mp4')) {
      const {
        id: videoId,
        permalink_url,
        ...all
      } = await (
        await this.fetch(
          `https://graph.facebook.com/v20.0/${id}/videos?access_token=${accessToken}&fields=id,permalink_url`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              file_url: firstPost?.media?.[0]?.path!,
              description: firstPost.message,
              published: true,
            }),
          },
          'upload mp4'
        )
      ).json();

      finalUrl = 'https://www.facebook.com/reel/' + videoId;
      finalId = videoId;
    } else {
      const uploadPhotos = !firstPost?.media?.length
        ? []
        : await Promise.all(
            firstPost.media.map(async (media) => {
              const { id: photoId } = await (
                await this.fetch(
                  `https://graph.facebook.com/v20.0/${id}/photos?access_token=${accessToken}`,
                  {
                    method: 'POST',
                    headers: {
                      'Content-Type': 'application/json',
                    },
                    body: JSON.stringify({
                      url: media.path,
                      published: false,
                    }),
                  },
                  'upload images slides'
                )
              ).json();

              return { media_fbid: photoId };
            })
          );

      // Background presets are only valid on text-only posts (no media) and
      // Facebook caps them at ~130 chars, so we only attach the preset when it
      // can apply.
      const presetId =
        !uploadPhotos?.length &&
        firstPost?.settings?.text_format_preset_id &&
        (firstPost.message?.length || 0) <= FACEBOOK_PRESET_MAX_CHARS
          ? firstPost.settings.text_format_preset_id
          : undefined;

      const publishFeed = async (withPreset: boolean) =>
        (
          await this.fetch(
            `https://graph.facebook.com/v20.0/${id}/feed?access_token=${accessToken}&fields=id,permalink_url`,
            {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                ...(uploadPhotos?.length
                  ? { attached_media: uploadPhotos }
                  : {}),
                ...(firstPost?.settings?.url
                  ? { link: firstPost.settings.url }
                  : {}),
                ...(withPreset && presetId
                  ? { text_format_preset_id: presetId }
                  : {}),
                message: firstPost.message,
                published: true,
              }),
            },
            'finalize upload'
          )
        ).json();

      // Facebook exposes no official preset list and adds/retires backgrounds
      // over time, so a stale text_format_preset_id can make FB reject the whole
      // post. Observed Graph API responses for a bad preset:
      //   - malformed id  -> HTTP 400, code 100, message names
      //                      "text_format_preset_id" explicitly
      //   - retired numeric id -> HTTP 500, code 1, generic "unknown error"
      //     (our fetch() retries 500s and then reports it with the body stripped)
      // So retry once without the preset on an explicit preset error or a
      // generic/unknown failure, but never on a recognized auth/token error
      // (dropping the background can't fix that). A retry that only succeeds once
      // the preset is removed confirms the preset was the cause.
      const isPresetRejection = (err: any): boolean => {
        const detail = `${err?.details?.[0]?.json ?? ''} ${err?.message ?? ''}`;
        if (
          /access token|re-authenticate|revoked|"code":\s*190\b/i.test(detail)
        ) {
          return false;
        }
        return (
          /text_format_preset_id/i.test(detail) ||
          /"code":\s*1\b/.test(detail) ||
          String(err?.message) === 'Unknown Error'
        );
      };

      let feedResult: any;
      try {
        feedResult = await publishFeed(!!presetId);
      } catch (err) {
        if (!presetId || !isPresetRejection(err)) {
          throw err;
        }
        // Surface the (recovered) rejection in the logs, since the fallback
        // below makes the activity succeed and Facebook's error would otherwise
        // be swallowed silently.
        console.warn(
          'Facebook rejected text_format_preset_id - dropping the background and publishing as plain text',
          {
            preset: presetId,
            facebook: (err as any)?.details?.[0]?.json,
            message: (err as any)?.message,
          }
        );
        feedResult = await publishFeed(false);
      }

      const { id: postId, permalink_url, ...all } = feedResult;

      finalUrl = permalink_url;
      finalId = postId;
    }

    return [
      {
        id: firstPost.id,
        postId: finalId,
        releaseURL: finalUrl,
        status: 'success',
      },
    ];
  }

  async comment(
    id: string,
    postId: string,
    lastCommentId: string | undefined,
    accessToken: string,
    postDetails: PostDetails<FacebookDto>[],
    integration: Integration
  ): Promise<PostResponse[]> {
    const [commentPost] = postDetails;
    const replyToId = lastCommentId || postId;

    const data = await (
      await this.fetch(
        `https://graph.facebook.com/v20.0/${replyToId}/comments?access_token=${accessToken}&fields=id,permalink_url`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            ...(commentPost.media?.length
              ? { attachment_url: commentPost.media[0].path }
              : {}),
            message: commentPost.message,
          }),
        },
        'add comment'
      )
    ).json();

    return [
      {
        id: commentPost.id,
        postId: data.id,
        releaseURL: data.permalink_url,
        status: 'success',
      },
    ];
  }

  // Page tools use a current Graph version and send the token in a header,
  // so it never appears in URLs, logs or traces.
  private pageGraph(
    path: string,
    accessToken: string,
    query: Record<string, string> = {}
  ) {
    const url = new URL(`https://graph.facebook.com/v27.0/${path}`);
    for (const [key, value] of Object.entries(query)) {
      url.searchParams.set(key, value);
    }
    return {
      url: url.toString(),
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
    };
  }

  private async pageRead(
    path: string,
    accessToken: string,
    query: Record<string, string>,
    identifier: string
  ) {
    const { url, headers } = this.pageGraph(path, accessToken, query);
    return (await this.fetch(url, { headers }, identifier)).json();
  }

  private async pageWrite(
    path: string,
    accessToken: string,
    body: Record<string, unknown>,
    identifier: string
  ) {
    const { url, headers } = this.pageGraph(path, accessToken);
    return (
      await this.fetch(
        url,
        { method: 'POST', headers, body: JSON.stringify(body) },
        identifier
      )
    ).json();
  }

  private publicImageUrl(value: string | undefined) {
    if (!value || !/^https:\/\/\S+$/.test(value)) {
      throw new Error('Pass imageUrl as a public https link to the image');
    }
    return value;
  }

  private async pageSnapshot(id: string, accessToken: string) {
    const page = await this.pageRead(
      id,
      accessToken,
      {
        fields:
          'id,name,link,followers_count,cover{id,source,offset_y},picture.type(large){url}',
      },
      'page details'
    );
    return {
      id: page.id,
      name: page.name,
      link: page.link,
      followers: page.followers_count,
      cover: page.cover
        ? {
            id: page.cover.id,
            url: page.cover.source,
            offsetY: page.cover.offset_y,
          }
        : null,
      picture: page.picture?.data?.url || null,
    };
  }

  @Tool({
    description:
      'Read the Page name, link, follower count, current cover and profile picture',
    dataSchema: [],
  })
  async pageDetails(accessToken: string, _data: unknown, id: string) {
    return this.pageSnapshot(id, accessToken);
  }

  @Tool({
    description: 'Read the connected Facebook Page ID, name and current bio',
    dataSchema: [],
  })
  async pageBio(accessToken: string, _data: unknown, id: string) {
    // Check the identity represented by the Page token, even in a workspace
    // where the operator manages several different Pages.
    const page = await this.pageRead(
      'me',
      accessToken,
      { fields: 'id,name,about' },
      'read Page bio'
    );
    if (
      page.id !== id ||
      !page.name ||
      (page.about != null && typeof page.about !== 'string')
    ) {
      throw new Error('Facebook did not confirm the connected Page and bio');
    }
    return { id, name: page.name, bio: page.about ?? '' };
  }

  @Tool({
    description:
      'Replace the live Facebook Page bio with approved text. Read pageBio first. Does not publish a post.',
    dataSchema: [
      {
        key: 'pageId',
        type: 'string',
        description: 'Facebook Page ID confirmed by the operator',
      },
      {
        key: 'expectedBio',
        type: 'string',
        description:
          'Exact bio from pageBio, including an empty string if unset',
      },
      {
        key: 'bio',
        type: 'string',
        description: 'Approved replacement text, up to 255 characters',
      },
    ],
  })
  async setPageBio(
    accessToken: string,
    data: { pageId?: string; expectedBio?: string; bio?: string },
    id: string
  ) {
    const { pageId, expectedBio, bio } = data;
    if (pageId !== id || !/^\d+$/.test(id) || typeof expectedBio !== 'string') {
      throw new Error('Confirm the Page ID and current bio with pageBio first');
    }
    if (
      typeof bio !== 'string' ||
      !bio.trim() ||
      bio !== bio.trim() ||
      Array.from(bio).length > 255
    ) {
      throw new Error(
        'Pass 1 to 255 characters without surrounding whitespace'
      );
    }
    const current = await this.pageBio(accessToken, {}, id);
    if (current.bio === bio) return { ...current, changed: false };
    if (current.bio !== expectedBio) {
      throw new Error('The bio has changed. Read pageBio and review it again.');
    }

    // As for Messenger, never replay a POST after an ambiguous response.
    const { url, headers } = this.pageGraph(id, accessToken);
    const unconfirmed = 'Read pageBio to check the result before another edit.';
    const response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({ about: bio }),
      signal: AbortSignal.timeout(15000),
    }).catch(() => null);
    const result = await response?.json().catch(() => null);
    if (!response?.ok || !(result === true || result?.success === true)) {
      const code = Number.isInteger(result?.error?.code)
        ? ' (code ' + result.error.code + ')'
        : '';
      throw new Error(
        'Facebook did not confirm the edit' + code + '. ' + unconfirmed
      );
    }
    // A read failure after a write must not trigger a refresh-and-retry of
    // the entire operation by IntegrationTriggerTool.
    const updated = await this.pageBio(accessToken, {}, id).catch(() => null);
    if (updated?.bio !== bio) throw new Error(unconfirmed);
    return { ...updated, changed: true };
  }

  @Tool({
    description:
      'Replace the Page cover photo with an image from a public link, without a feed story or notification. Changes the live Page.',
    dataSchema: [
      {
        key: 'imageUrl',
        type: 'string',
        description:
          'Public https link to the new cover image (at least 851x315)',
      },
      {
        key: 'offsetY',
        type: 'string',
        description:
          'Optional vertical crop position from 0 (top) to 100 (bottom), default 50',
      },
    ],
  })
  async setCoverPhoto(
    accessToken: string,
    data: { imageUrl?: string; offsetY?: string },
    id: string
  ) {
    const imageUrl = this.publicImageUrl(data.imageUrl);
    const offsetY = data.offsetY ? Number(data.offsetY) : 50;
    if (!Number.isInteger(offsetY) || offsetY < 0 || offsetY > 100) {
      throw new Error('offsetY must be a whole number from 0 to 100');
    }

    const photo = await this.pageWrite(
      `${id}/photos`,
      accessToken,
      { url: imageUrl, published: false },
      'upload cover photo'
    );
    await this.pageWrite(
      id,
      accessToken,
      {
        cover: photo.id,
        offset_y: offsetY,
        no_feed_story: true,
        no_notification: true,
      },
      'set cover photo'
    );

    // Meta can store the applied cover as a copy with a new photo id,
    // so report what the Page shows now instead of the uploaded id.
    const page = await this.pageSnapshot(id, accessToken);
    return { uploadedPhotoId: photo.id, cover: page.cover };
  }

  @Tool({
    description:
      'Replace the Page profile picture with an image from a public link, without a feed story. Changes the live Page.',
    dataSchema: [
      {
        key: 'imageUrl',
        type: 'string',
        description: 'Public https link to a square image (at least 320x320)',
      },
    ],
  })
  async setProfilePicture(
    accessToken: string,
    data: { imageUrl?: string },
    id: string
  ) {
    const imageUrl = this.publicImageUrl(data.imageUrl);
    await this.pageWrite(
      `${id}/picture`,
      accessToken,
      { picture: imageUrl, suppress_stories: true },
      'set profile picture'
    );

    const page = await this.pageSnapshot(id, accessToken);
    return { picture: page.picture };
  }

  @Tool({
    description:
      'List the latest Messenger conversations of the Page, newest first',
    dataSchema: [
      {
        key: 'after',
        type: 'string',
        description:
          'Optional nextCursor from a previous call, for the next page',
      },
    ],
  })
  async messengerInbox(
    accessToken: string,
    data: { after?: string },
    id: string
  ) {
    const inbox = await this.pageRead(
      `${id}/conversations`,
      accessToken,
      {
        platform: 'messenger',
        limit: '20',
        fields: 'id,updated_time,unread_count,snippet,participants',
        ...(data.after ? { after: data.after } : {}),
      },
      'messenger inbox'
    );

    return {
      conversations: (inbox.data || []).map((conversation: any) => ({
        id: conversation.id,
        updatedAt: conversation.updated_time,
        unread: conversation.unread_count,
        snippet: conversation.snippet,
        with: (conversation.participants?.data || [])
          .filter((p: any) => String(p.id) !== String(id))
          .map((p: any) => p.name),
      })),
      nextCursor: inbox.paging?.next ? inbox.paging?.cursors?.after : undefined,
    };
  }

  private async readMessengerConversation(
    accessToken: string,
    conversationId: string | undefined,
    id: string
  ) {
    if (!conversationId || !/^[\w-]{1,160}$/.test(conversationId)) {
      throw new Error('Pass conversationId from messengerInbox');
    }

    const conversation = await this.pageRead(
      conversationId,
      accessToken,
      {
        fields:
          'participants,updated_time,is_owner,messages.limit(25){id,from,created_time,message}',
      },
      'messenger conversation'
    );

    const others = (conversation.participants?.data || []).filter(
      (p: any) => String(p.id) !== String(id)
    );
    if (others.length !== 1) {
      throw new Error('Only one-person conversations are supported');
    }
    const [person] = others;

    const messages = (conversation.messages?.data || [])
      .map((message: any) => ({
        id: message.id,
        from:
          String(message.from?.id) === String(id)
            ? 'page'
            : String(message.from?.id) === String(person.id)
            ? 'person'
            : 'unknown',
        createdAt: message.created_time,
        text: message.message,
      }))
      .sort(
        (a: any, b: any) => Date.parse(b.createdAt) - Date.parse(a.createdAt)
      );

    return {
      person,
      messages,
      updatedAt: conversation.updated_time as string | undefined,
      isOwner: conversation.is_owner as boolean | undefined,
    };
  }

  // The reply target must be the newest message, sent by the person, at a
  // known time inside Meta's 24-hour window, with no other message at that time.
  private approvedIncoming(
    {
      messages,
      updatedAt,
      isOwner,
    }: {
      messages: { id: string; from: string; createdAt: string }[];
      updatedAt?: string;
      isOwner?: boolean;
    },
    replyToMessageId: string | undefined
  ) {
    if (isOwner === false) {
      throw new Error('Meta routes this conversation to another app');
    }
    const [latest] = messages;
    if (!latest || latest.from !== 'person' || latest.id !== replyToMessageId) {
      throw new Error(
        'The latest message is no longer the one you approved. Read the conversation again.'
      );
    }
    const time = Date.parse(latest.createdAt);
    const age = Date.now() - time;
    if (!Number.isFinite(time) || age < 0 || age >= 24 * 3600 * 1000) {
      throw new Error(
        'The message is outside the 24-hour reply window, or its time is unknown'
      );
    }
    if (
      messages.some(
        (message) =>
          message.id !== latest.id && !(Date.parse(message.createdAt) < time)
      ) ||
      (updatedAt !== undefined && !(Date.parse(updatedAt) <= time))
    ) {
      throw new Error(
        'Meta did not confirm which message is the latest. Read the conversation again.'
      );
    }
    return latest;
  }

  @Tool({
    description:
      'Read the latest 25 messages of one Messenger conversation, newest first',
    dataSchema: [
      {
        key: 'conversationId',
        type: 'string',
        description: 'Conversation id from messengerInbox',
      },
    ],
  })
  async messengerConversation(
    accessToken: string,
    data: { conversationId?: string },
    id: string
  ) {
    const { person, messages } = await this.readMessengerConversation(
      accessToken,
      data.conversationId,
      id
    );
    return { conversationId: data.conversationId, with: person.name, messages };
  }

  @Tool({
    description:
      'Send an approved text reply in a Messenger conversation. Sends only when the given message is still the latest incoming message and less than 24 hours old, and at most once per incoming message. Sends a real message.',
    dataSchema: [
      {
        key: 'conversationId',
        type: 'string',
        description: 'Conversation id from messengerInbox',
      },
      {
        key: 'replyToMessageId',
        type: 'string',
        description:
          'Id of the latest incoming message, from messengerConversation',
      },
      {
        key: 'text',
        type: 'string',
        description: 'The approved reply text',
      },
    ],
  })
  async messengerReply(
    accessToken: string,
    data: { conversationId?: string; replyToMessageId?: string; text?: string },
    id: string
  ) {
    if (!data.text?.trim()) {
      throw new Error('The reply text is empty');
    }

    const { person, messages, updatedAt, isOwner } =
      await this.readMessengerConversation(
        accessToken,
        data.conversationId,
        id
      );

    const approved = this.approvedIncoming(
      { messages, updatedAt, isOwner },
      data.replyToMessageId
    );

    // One reply per incoming message, also across parallel calls and pods.
    const claim = `facebook:messenger-reply:${id}:${approved.id}`;
    if (!(await ioRedis.set(claim, 'sent', 'EX', 7 * 24 * 3600, 'NX'))) {
      throw new Error('A reply to this message was already sent or attempted');
    }

    // A new message may have arrived while claiming; check the thread again.
    // The claim is never released, so a message gets at most one reply attempt.
    const again = await this.readMessengerConversation(
      accessToken,
      data.conversationId,
      id
    );
    this.approvedIncoming(again, data.replyToMessageId);

    // Sent once without the shared retry loop: a retried POST could deliver twice.
    const unconfirmed =
      'Meta did not confirm the reply. Check the conversation in Meta Business Suite; this message cannot be replied to again from here.';
    const { url, headers } = this.pageGraph(`${id}/messages`, accessToken);
    let response: Response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          recipient: { id: person.id },
          messaging_type: 'RESPONSE',
          message: { text: data.text },
          reply_to: { mid: approved.id },
        }),
      });
    } catch {
      throw new Error(unconfirmed);
    }
    const sent = await response.json().catch(() => ({}));
    if (!response.ok || !sent.message_id) {
      const code = Number.isInteger(sent.error?.code)
        ? ` (code ${sent.error.code})`
        : '';
      throw new Error(
        `Meta did not confirm the reply: HTTP ${response.status}${code}. Check the conversation in Meta Business Suite; this message cannot be replied to again from here.`
      );
    }

    return { conversationId: data.conversationId, messageId: sent.message_id };
  }

  async analytics(
    id: string,
    accessToken: string,
    date: number
  ): Promise<AnalyticsData[]> {
    const until = dayjs().endOf('day').unix();
    const since = dayjs().subtract(date, 'day').unix();

    // Reach/impression metrics (page_impressions_unique, page_posts_impressions_unique,
    // page_video_views) were deprecated by Meta on 2026-06-15 and now return an
    // "invalid metric" error. They are replaced by the Media Views metrics, which
    // require Graph API v23.0+:
    //   - page_total_media_view_unique: total unique views on the page's media (reach)
    //   - page_media_view: total media views, broken down between paid and organic
    const { data } = await (
      await fetch(
        `https://graph.facebook.com/v23.0/${id}/insights?metric=page_total_media_view_unique,page_media_view,page_post_engagements,page_daily_follows&access_token=${accessToken}&period=day&since=${since}&until=${until}`
      )
    ).json();

    // page_media_view returns paid/organic breakdowns as an object; sum them to
    // keep the single-total UI working.
    const sumValue = (value: any): number => {
      if (value && typeof value === 'object') {
        return Object.values(value as Record<string, number>).reduce(
          (sum: number, v: number) => sum + (Number(v) || 0),
          0
        );
      }
      return Number(value) || 0;
    };

    return (
      data?.map((d: any) => ({
        label:
          d.name === 'page_total_media_view_unique'
            ? 'Page Impressions'
            : d.name === 'page_post_engagements'
            ? 'Posts Engagement'
            : d.name === 'page_daily_follows'
            ? 'Page followers'
            : 'Media views',
        percentageChange: 5,
        data: d?.values?.map((v: any) => ({
          total: sumValue(v.value),
          date: dayjs(v.end_time).format('YYYY-MM-DD'),
        })),
      })) || []
    );
  }

  async postAnalytics(
    integrationId: string,
    accessToken: string,
    postId: string,
    date: number
  ): Promise<AnalyticsData[]> {
    const today = dayjs().format('YYYY-MM-DD');

    try {
      // Fetch post insights from Facebook Graph API.
      // post_impressions_unique was deprecated by Meta on 2026-06-15; it is replaced
      // by post_total_media_view_unique (unique media views = reach), available on
      // Graph API v23.0+. Engagement metrics below are unaffected.
      const { data } = await (
        await fetch(
          `https://graph.facebook.com/v23.0/${postId}/insights?metric=post_total_media_view_unique,post_reactions_by_type_total,post_clicks,post_clicks_by_type&access_token=${accessToken}`
        )
      ).json();

      if (!data || data.length === 0) {
        return [];
      }

      const result: AnalyticsData[] = [];

      for (const metric of data) {
        const value = metric.values?.[0]?.value;
        if (value === undefined) continue;

        let label = '';
        let total = '';

        switch (metric.name) {
          case 'post_total_media_view_unique':
            label = 'Impressions';
            total = String(value);
            break;
          case 'post_clicks':
            label = 'Clicks';
            total = String(value);
            break;
          case 'post_clicks_by_type':
            // This returns an object with click types
            if (typeof value === 'object') {
              const totalClicks = Object.values(
                value as Record<string, number>
              ).reduce((sum: number, v: number) => sum + v, 0);
              label = 'Clicks by Type';
              total = String(totalClicks);
            }
            break;
          case 'post_reactions_by_type_total':
            // This returns an object with reaction types
            if (typeof value === 'object') {
              const totalReactions = Object.values(
                value as Record<string, number>
              ).reduce((sum: number, v: number) => sum + v, 0);
              label = 'Reactions';
              total = String(totalReactions);
            }
            break;
        }

        if (label) {
          result.push({
            label,
            percentageChange: 0,
            data: [{ total, date: today }],
          });
        }
      }

      return result;
    } catch (err) {
      console.error('Error fetching Facebook post analytics:', err);
      return [];
    }
  }
}
