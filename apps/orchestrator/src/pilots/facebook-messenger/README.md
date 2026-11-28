# Facebook Messenger pilot

Use this pilot to verify one Facebook Page inbox, read a conversation, and send an approved text reply.
The commands read the inbox on demand and use Meta Graph v27.

## Setup

Use Node 22 and install the workspace with pnpm.

```sh
pnpm install --frozen-lockfile
pnpm run build:orchestrator
```

Inject the numeric Page ID as `FACEBOOK_MESSENGER_PILOT_PAGE_ID` and the Page access token as `FACEBOOK_MESSENGER_PILOT_PAGE_TOKEN`.
Use the credential control plane for the token and optional `FACEBOOK_MESSENGER_PILOT_APP_SECRET`.
Use one `FACEBOOK_MESSENGER_PILOT_STATE_DIR` per host for all pilot replies to the Page.
The default is `~/.local/state/postiz/messenger-pilot`.
The token needs `pages_messaging`, `pages_manage_metadata`, and `pages_read_engagement` for the inbox, along with `pages_show_list` to obtain the Page token.
The issuer needs the `MESSAGING` task on the Page.
Use an app-role tester for the first conversation.
Meta requires App Review for access to people outside app roles.

## Test one conversation

```sh
pnpm --filter postiz-orchestrator messenger-pilot verify
pnpm --filter postiz-orchestrator messenger-pilot inbox
pnpm --filter postiz-orchestrator messenger-pilot read CONVERSATION_ID
```

Use `verify` to confirm the Page identity and the ability to list conversations.
Have the tester start a conversation with the Page.
Use `inbox` to find the thread.
Pass the returned `nextCursor` to `inbox` for the next page.
Use `read` to review up to 25 recent messages and copy the latest incoming message ID.

Save the approved reply in a UTF-8 text file and send it within 24 hours of the latest incoming message.

```sh
pnpm --filter postiz-orchestrator messenger-pilot reply CONVERSATION_ID LATEST_INCOMING_ID approved-reply.txt
pnpm --filter postiz-orchestrator messenger-pilot read CONVERSATION_ID
```

Review the thread just before approving the text because a Messenger edit can keep the same message ID.
The reply command checks the latest message ID and conversation routing immediately before sending.
Each send saves a local attempt marker keyed by the Page, conversation, and message.
The marker contains no reply text or credentials.
The command clears the marker when Meta explicitly rejects the send.
If delivery is uncertain, inspect the thread in Meta Business Suite.
The marker prevents a second attempt for the same incoming message on this host.
Coordinate replies with the person using Business Suite during the pilot.

Meta documents the inbox, message fields and permitted replies. [Page Conversations](https://developers.facebook.com/docs/graph-api/reference/page/conversations/) · [Message reference](https://developers.facebook.com/docs/graph-api/reference/v27.0/message) · [Send API](https://developers.facebook.com/documentation/business-messaging/messenger-platform/send-messages)

## Local verification

The integration test exercises the compiled commands over HTTP with a simulated Meta API.

```sh
node --test apps/orchestrator/test/facebook-messenger-pilot.integration.cjs
```
