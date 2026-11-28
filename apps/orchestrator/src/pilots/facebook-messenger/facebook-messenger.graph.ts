import { createHash, createHmac } from 'node:crypto';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

interface Credentials {
  pageId: string;
  pageToken: string;
  replyStateDir: string;
  appSecret?: string;
}

interface GraphList<Item> {
  data: Item[];
  paging?: { next?: string; cursors?: { after?: string } };
}

interface Conversation {
  id: string;
  updated_time?: string;
  is_owner?: boolean;
  participants?: GraphList<{ id: string }>;
}

interface Message {
  id: string;
  created_time?: string;
  from?: { id: string };
  message?: string;
}

const graphOrigin = 'https://graph.facebook.com/v27.0/';
const replyWindowMs = 24 * 60 * 60 * 1000;
const unconfirmedReply =
  'Meta did not confirm the reply. Check the conversation for delivery.';

class ReplyRejected extends Error {}

export function createFacebookMessengerPilot(
  { pageId, pageToken, appSecret, replyStateDir }: Credentials,
  fetchGraph: typeof fetch = fetch
) {
  if (!/^\d+$/.test(pageId) || !pageToken.trim()) {
    throw new Error('Configure the numeric Facebook Page ID and Page token.');
  }
  const proof = appSecret
    ? createHmac('sha256', appSecret).update(pageToken).digest('hex')
    : undefined;

  async function graph<Result>(
    path: string,
    query: Record<string, string> = {},
    reply?: {
      recipient: { id: string };
      message: { text: string };
      reply_to: { mid: string };
    }
  ): Promise<Result> {
    const url = new URL(path, graphOrigin);
    for (const [key, value] of Object.entries(query))
      url.searchParams.set(key, value);
    if (proof) url.searchParams.set('appsecret_proof', proof);

    const request: RequestInit = {
      headers: {
        Authorization: 'Bearer ' + pageToken,
        ...(reply ? { 'Content-Type': 'application/json' } : {}),
      },
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    };
    if (reply) {
      request.method = 'POST';
      request.body = JSON.stringify({ ...reply, messaging_type: 'RESPONSE' });
    }

    let response: Response;
    try {
      response = await fetchGraph(url, request);
    } catch {
      throw new Error(reply ? unconfirmedReply : 'Could not reach Meta Graph.');
    }
    const result = await response.json().catch(() => null);
    if (!response.ok || !result || result.error) {
      const code = result?.error?.code;
      const detail = Number.isInteger(code) ? ' (code ' + code + ')' : '';
      const error =
        'Meta Graph returned HTTP ' + response.status + detail + '.';
      if (reply) {
        if (
          response.status >= 400 &&
          response.status < 500 &&
          response.status !== 408 &&
          Number.isInteger(code)
        ) {
          throw new ReplyRejected(error);
        }
        throw new Error(unconfirmedReply);
      }
      throw new Error(error);
    }
    return result as Result;
  }

  async function readPage() {
    const page = await graph<{ id: string; name: string }>('me', {
      fields: 'id,name',
    });
    if (page.id !== pageId || !page.name) {
      throw new Error('The Page token belongs to a different identity.');
    }
    return { pageId, pageName: page.name };
  }

  async function readInbox(limit: number, after?: string) {
    const inbox = await graph<GraphList<Conversation>>(
      pageId + '/conversations',
      {
        platform: 'messenger',
        fields: 'id,updated_time',
        limit: String(limit),
        ...(after ? { after } : {}),
      }
    );
    if (!Array.isArray(inbox.data)) {
      throw new Error('Meta did not return a Messenger conversation list.');
    }
    return {
      threads: inbox.data.map(({ id, updated_time }) => ({
        id,
        updatedAt: updated_time,
      })),
      nextCursor: inbox.paging?.next ? inbox.paging.cursors?.after : undefined,
    };
  }

  async function readConversation(conversationId: string) {
    if (!/^[a-zA-Z0-9_-]{1,160}$/.test(conversationId)) {
      throw new Error('Pass a valid Messenger conversation ID from the inbox.');
    }
    const thread = await graph<Conversation>(conversationId, {
      fields: 'id,participants,updated_time,is_owner',
    });
    const participants = new Set(
      thread.participants?.data?.map(({ id }) => id)
    );
    if (
      thread.id !== conversationId ||
      participants.size !== 2 ||
      !participants.delete(pageId)
    ) {
      throw new Error(
        'Meta did not confirm a one-person conversation for this Page.'
      );
    }
    const [recipient] = participants;
    if (!/^\d+$/.test(recipient)) {
      throw new Error('Meta did not return a valid Page-scoped recipient ID.');
    }
    const result = await graph<GraphList<Message>>(
      conversationId + '/messages',
      {
        fields: 'id,from{id},created_time,message',
        limit: '25',
      }
    );
    if (!Array.isArray(result.data)) {
      throw new Error('Meta did not return a Messenger message list.');
    }
    const directions = new Map([
      [pageId, 'page'],
      [recipient, 'incoming'],
    ]);
    const messages = result.data.map(({ id, from, created_time, message }) => ({
      id,
      direction: directions.get(from?.id) ?? 'unknown',
      createdAt: created_time,
      text: message,
    }));
    messages.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    return {
      recipient,
      messages,
      updatedAt: thread.updated_time,
      isOwner: thread.is_owner,
    };
  }

  async function claimReply(conversationId: string, messageId: string) {
    const key = createHash('sha256')
      .update(JSON.stringify([pageId, conversationId, messageId]))
      .digest('hex');
    const attempt = join(replyStateDir, key + '.attempt');
    try {
      await mkdir(replyStateDir, { recursive: true, mode: 0o700 });
      await writeFile(attempt, '', { flag: 'wx', mode: 0o600 });
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === 'EEXIST') {
        throw new Error(
          'A reply was already attempted for this incoming message.'
        );
      }
      throw new Error('Could not save the local reply attempt.');
    }
    return attempt;
  }

  return {
    async verify() {
      const page = await readPage();
      const { threads } = await readInbox(1);
      return {
        ...page,
        inboxAccessible: true,
        threadSampleCount: threads.length,
      };
    },

    async inbox(after?: string) {
      await readPage();
      return readInbox(20, after);
    },

    async read(conversationId: string) {
      await readPage();
      const { messages } = await readConversation(conversationId);
      return { conversationId, messages };
    },

    async reply(
      conversationId: string,
      approvedIncomingId: string,
      text: string
    ) {
      if (!text.trim()) throw new Error('The approved reply is empty.');
      await readPage();
      const { recipient, messages, updatedAt, isOwner } =
        await readConversation(conversationId);
      if (isOwner === false) {
        throw new Error('Meta routes this conversation to another app.');
      }
      const [latest] = messages;
      if (
        !latest ||
        latest.direction !== 'incoming' ||
        latest.id !== approvedIncomingId
      ) {
        throw new Error(
          'The latest incoming message changed. Review the conversation again.'
        );
      }
      const latestTime = Date.parse(latest.createdAt);
      const threadTime =
        updatedAt === undefined ? undefined : Date.parse(updatedAt);
      const uncertainOrder = messages.some(({ id, createdAt }) => {
        const time = Date.parse(createdAt);
        return (
          !Number.isFinite(time) || (id !== latest.id && time === latestTime)
        );
      });
      if (
        uncertainOrder ||
        (threadTime !== undefined &&
          (!Number.isFinite(threadTime) || threadTime > latestTime))
      ) {
        throw new Error(
          'Meta did not confirm the order of the latest messages.'
        );
      }
      const age = Date.now() - latestTime;
      if (!(age >= 0 && age < replyWindowMs)) {
        throw new Error(
          'The incoming message is outside the standard 24-hour reply window.'
        );
      }
      const attempt = await claimReply(conversationId, latest.id);
      const result = await graph<{ recipient_id: string; message_id: string }>(
        pageId + '/messages',
        {},
        {
          recipient: { id: recipient },
          message: { text },
          reply_to: { mid: latest.id },
        }
      ).catch(async (error) => {
        if (error instanceof ReplyRejected) await unlink(attempt);
        throw error;
      });
      if (result.recipient_id !== recipient || !result.message_id) {
        throw new Error(unconfirmedReply);
      }
      return { conversationId, messageId: result.message_id };
    },
  };
}
