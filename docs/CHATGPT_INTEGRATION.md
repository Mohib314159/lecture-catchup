# ChatGPT integration: feasibility of Sign in with ChatGPT

Checked 20–21 December 2026 against OpenAI's official docs (sources at the end). **Fact** means the docs say it. **Inference** means it is our reading of them.

## Verdict: the three paths

Decision from the user: ChatGPT only. No API keys of any kind. It must run on the ChatGPT subscription the user already pays for.

| Path | Feasible? | Why |
|---|---|---|
| **1. Official Sign in with ChatGPT (plan usage)** | **Only with a small local helper.** Not from the MV3 extension alone. No partner approval needed. | The flow needs a loopback HTTP listener on `127.0.0.1` and credential storage outside browser storage. An extension can provide neither. Plan usage is open to "personal projects that run locally" on eligible Plus/Pro plans, so we don't need approval. The helper isn't built: it needs the user's sign-off. |
| **2. Managed chatgpt.com window + handoff** | **Yes. This is what ships now.** | It uses the user's normal ChatGPT session in a browser window we open, with no tokens and no private endpoints. OpenAI publishes no prefill URL parameter for developers, so the prompt goes on the clipboard with a clear "Paste" cue. Approved PDFs are offered as files to drop in. |
| **3. ChatGPT Windows desktop app** | **Clipboard only.** No way to launch or drive the app. | OpenAI documents no URL protocol, command-line prompt argument or share target for the Windows app. Its only documented entry point is the **Alt+Space** companion window hotkey. Catch-up copies the prompt and tells the user to press Alt+Space, then Ctrl+V. It never automates the app or reads its storage. |

About `chatgpt.com/?q=`:

- Third-party guides use it as a "search engine" URL (`?q=…&hints=search`). OpenAI's help centre says that when ChatGPT is the default search engine, a query "will automatically start a conversation".
- It isn't documented as a developer prefill interface. It submits immediately, before the user can attach the PDF or review the text. It also writes the whole prompt into browser history.
- So we don't use it.

## What Sign in with ChatGPT (SIWC) is

- **Fact:** It has two capabilities.
  - **Identity:** verified account info.
  - **ChatGPT plan usage:** an optional permission. It lets an app "use the user's ChatGPT plan for eligible Responses API requests".
- **Fact:** Neither capability grants access to the user's ChatGPT conversations, memory or other account context.
- **Fact:** Requests are billed to "usage included in the user's ChatGPT plan or available credits".
  - Plus users share a five-hour limit across every app that uses their plan.
  - The five-hour limit doesn't apply to Pro.
- **Fact:** Only eligible **Plus and Pro** users can use plan usage.
- **Fact:** The website flow (`/siwc/website`) is a different product: identity-only, for selected commercial partners, with a registered `oaiapp_` client. It gives no inference.

## Who may use plan usage

- **Fact:** Plan usage is available "to open-source projects, personal projects that run locally, and selected private apps".
- **Fact:** Paid or remotely hosted apps must complete the interest form first: https://openai.com/form/sign-in-with-chatgpt-interest/.
- **Fact:** The DevKit (`openai/sign-in-with-chatgpt-devkit`) is "for developers building open-source apps that run on a user's own machine". It's under the *Sign-in with ChatGPT DevKit Noncommercial License v1.0*.
- **Inference:** Catch-up qualifies as a personal, local, noncommercial app. No application is needed for the user's own use.

## Auth flow (token sharing for open source)

**Fact.** Steps:

1. Persist a per-installation host ID before the first sign-in (`urn:uuid:…`, a JWK thumbprint URN, or `did:key`).
2. Start a loopback listener. Then open the **system browser** at `https://auth.openai.com/api/accounts/authorize` with:
   - `client_id=dynamic_agent_client` on first registration, or the issued `oaiapp_…` id afterwards;
   - `agent_name_hint` and `ext_agent_host_id`;
   - `response_type=code`;
   - `scope=openid profile email offline_access resource.invoke chatgpt.tokens.use.direct`;
   - `resource=https://api.openai.com/v1`;
   - fresh `state` and `nonce`;
   - PKCE S256.
3. **Redirect URI:** HTTP loopback on `127.0.0.1` only, e.g. `http://127.0.0.1:1455/auth/callback`.
   - "Do not substitute with `localhost`."
   - Only the port may vary.
   - "Start the listener before opening the browser."
   - No custom-scheme or https redirect is documented.
4. Exchange the code at `https://auth.openai.com/api/accounts/oauth/token` (form POST with PKCE verifier). No client secret or API key is needed.
5. Validate the ID token (signature, issuer, audience, nonce). Confirm `chatgpt.tokens.use.direct` was granted: a valid ID token alone doesn't authorise plan usage.
6. Refresh at the same token endpoint with `grant_type=refresh_token`.
   - Access tokens last 1 h. Refresh tokens last 30 days and rotate.
   - Refreshes must be serialised.
   - Sign-out revokes the refresh token.

No device-code flow is documented. For VMs, the docs say to sign in locally and copy the protected credential file.

## Inference

- **Fact:** Only `POST https://api.openai.com/v1/responses` with `Authorization: Bearer <access token>`.
  - `store: false` and `stream: true` are required.
  - `input` is an array. Use `instructions` instead of system items.
  - `previous_response_id` isn't allowed: send the history each time.
  - Models come from `GET /v1/models`, keeping `visibility == "list"`.
- **Fact:** Don't point it at ChatGPT's `backend-api` endpoints.
- **Fact:** Text, images and files are accepted if the model supports them. The Files upload API, file search, Code Interpreter and audio aren't supported.
- **Fact:** Success means the `response.completed` event has arrived. `response.output_text.delta` carries the text.

## Limits and errors (fact)

| Code | Meaning / required handling |
|---|---|
| `subscription_sharing_usage_limit_exceeded` (429) | Pause plan requests and link to https://chatgpt.com/settings/usage. Don't infer a reset time. |
| `subscription_sharing_user_not_eligible` (403) | Explain it. Don't retry or loop through OAuth. |
| `subscription_sharing_usage_unavailable` / `subscription_sharing_user_unavailable` (503) | Keep credentials. Retry with bounded backoff. |
| `subscription_sharing_invalid_user` (401) | Ask the user to sign in again only after confirmed revocation. |
| `subscription_sharing_unsupported_capability` (400) | Remove the offending input. Don't resend the same body. |
| `subscription_sharing_route_not_supported` (403), `chatpass_v2_*` (403) | Configuration problem. Don't retry. |
| refresh `invalid_grant`, `refresh_token_expired`, … | Clear tokens and sign in again. |

Rules for all of these:

- Plan-usage errors stop inference. Never switch billing silently.
- Usage-limit errors can also arrive mid-stream as `response.failed`.
- The UI guidelines require "Using ChatGPT plan" and "Manage usage" near the composer, and a "Usage limit reached" message.

`web/src/state/assistant/provider.ts` maps all of these codes already, so a future direct provider plugs in.

## Can the extension do it by itself?

- **Redirect: no (fact plus inference).**
  - The documented callback is a loopback listener. An extension service worker can't listen on a port.
  - `chrome.identity.launchWebAuthFlow` needs `https://<id>.chromiumapp.org/`, which isn't a documented redirect.
  - Grabbing the `127.0.0.1` URL from a failed tab navigation would work in practice. It isn't the documented flow, so we don't do it.
  - Third-party projects that use an extension to catch the `localhost:1455` callback aren't OpenAI's and are out of scope.
- **Token storage: no (fact).** The docs say: "Keep tokens out of browser storage…". Credentials belong "in protected local or self-hosted runtime storage", for example owner-only files. Their Electron example keeps tokens in the main process.
  - `chrome.storage` and IndexedDB are browser storage.
- **CORS: not a blocker (inference).** Extension pages with host permissions can call `auth.openai.com` and `api.openai.com`. That doesn't fix the two points above.

## What an optional local helper would be (not built)

It would be a small Node program on the user's PC, built on `@siwc/local`. It would:

- run the loopback sign-in in the system browser;
- keep credentials in an owner-only file under `%APPDATA%`;
- refresh tokens;
- call `/v1/responses` with `store:false, stream:true`.

It would talk to the extension through **Chrome/Edge Native Messaging**. That's one registry entry under HKCU plus a host manifest naming our extension id. It needs no open port, and only our extension can reach it. The panel's provider interface already supports streaming and cancellation, so a `HelperProvider` would be one file.

Costs:

- installing Node (the user already has Node 22 for builds) or a packaged executable;
- a one-time registry step in the Windows launcher;
- the DevKit noncommercial licence;
- a Plus or Pro plan.

Usage would count against the user's ChatGPT plan.

## Terms

- No use-specific prohibitions are listed on the SIWC pages beyond OpenAI's general policies (https://openai.com/policies/) and the DevKit licence.
- The docs require honest disclosure ("You're using your ChatGPT plan" on first use) and a "Manage usage" link.
- Our hard rules go further. We never:
  - read ChatGPT cookies or tokens;
  - call `chatgpt.com/backend-api`;
  - automate the ChatGPT page;
  - bypass limits;
  - attach university files without a per-message tick.

## Recommendation

1. **Now:** ship the managed-window handoff. One click copies the prepared prompt and focuses a single ChatGPT window docked beside Catch-up. Approved PDFs are offered as files to drop in. The ChatGPT conversation is remembered per question, and answers can be pasted back into the local thread.
   - A "ChatGPT desktop app" target does the same copy step, then shows "Press Alt+Space, then Ctrl+V".
2. **Later, if the user wants in-app replies:** build the Native Messaging helper above (about a day). It's optional: the handoff keeps working without it.
3. Don't use unofficial callback interception, cookie reuse, `?q=` auto-submission, desktop-app automation or the website endpoints.

## Sources

- https://developers.openai.com/siwc/token-sharing-open-source
- https://developers.openai.com/cookbook/articles/sign-in-with-chatgpt
- https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations
- https://developers.openai.com/siwc/token-sharing-open-source/sign-in
- https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions
- https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference
- https://developers.openai.com/siwc/token-sharing-open-source/token-reference
- https://developers.openai.com/siwc/token-sharing-open-source/errors-and-recovery
- https://developers.openai.com/siwc/token-sharing-open-source/self-hosted-vms
- https://developers.openai.com/siwc/ui-ux-guidelines
- https://developers.openai.com/siwc/website
- https://developers.openai.com/siwc/llms-full.txt
- https://github.com/openai/sign-in-with-chatgpt-devkit
- https://help.openai.com/en/articles/20001410-sign-in-with-chatgpt
- https://help.openai.com/en/articles/9982051-using-the-chatgpt-windows-app (Alt+Space companion window; no protocol or prompt argument documented)
- https://help.openai.com/en/articles/9237897-chatgpt-search (default search "will automatically start a conversation")
