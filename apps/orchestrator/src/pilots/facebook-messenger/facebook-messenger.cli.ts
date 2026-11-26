import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createFacebookMessengerPilot } from './facebook-messenger.graph';

const usage = [
  'messenger-pilot verify',
  'messenger-pilot inbox [cursor]',
  'messenger-pilot read <conversation-id>',
  'messenger-pilot reply <conversation-id> <latest-incoming-message-id> <approved-reply-file>',
].join('\n');

export async function runFacebookMessengerPilot(
  [command, ...values]: string[],
  fetchGraph: typeof fetch = fetch
) {
  if (
    !(
      (command === 'verify' && values.length === 0) ||
      (command === 'inbox' && values.length <= 1) ||
      (command === 'read' && values.length === 1) ||
      (command === 'reply' && values.length === 3)
    )
  ) {
    throw new Error(usage);
  }

  const pilot = createFacebookMessengerPilot(
    {
      pageId: process.env.FACEBOOK_MESSENGER_PILOT_PAGE_ID?.trim() || '',
      pageToken: process.env.FACEBOOK_MESSENGER_PILOT_PAGE_TOKEN || '',
      appSecret: process.env.FACEBOOK_MESSENGER_PILOT_APP_SECRET,
      replyStateDir:
        process.env.FACEBOOK_MESSENGER_PILOT_STATE_DIR ||
        join(homedir(), '.local', 'state', 'postiz', 'messenger-pilot'),
    },
    fetchGraph
  );
  if (command === 'verify') return pilot.verify();
  if (command === 'inbox') return pilot.inbox(values[0]);
  if (command === 'read') return pilot.read(values[0]);

  const [conversationId, messageId, file] = values;
  const text = await readFile(file, 'utf8').catch(() => {
    throw new Error('The approved reply file could not be read.');
  });
  return pilot.reply(conversationId, messageId, text);
}

if (require.main === module) {
  runFacebookMessengerPilot(process.argv.slice(2))
    .then((result) => console.log(JSON.stringify(result, null, 2)))
    .catch((error: Error) => {
      console.error(error.message);
      process.exitCode = 1;
    });
}
