# Maintainer notes

[Back to the README](../README.md)

## Last verified

The Datadog MCP sign-in path depends on Datadog features that can change without notice (see [Things to know before sharing it](#things-to-know-before-sharing-it)). This table records the last time each path was checked against real Datadog.

| Path | Last checked | Result |
| --- | --- | --- |
| Sign in with Datadog (MCP) | 26 Nov 2026, 17:05 AEDT | Works. A 1-log search took 541 ms in Datadog. A 1000-log search over 7 days returned all 1000 logs in 45 seconds. |
| API and application keys | Not checked live | Covered only by the mocked tests in `server.test.js`. |
| Automated tests (`npm test`) | 26 Nov 2026 | 20 of 20 pass on Node 24.18.0. |

When you check a path again, update its row. If the sign-in path stops working, switch to API keys (see [API and application keys](setup.md#api-and-application-keys)).

## Things to know before sharing it

mini dog was built for one person's local use. Check these points before you recommend it to a team.

- **The sign-in path relies on a tool for AI agents.** Datadog designed the MCP `execute_code` tool for AI agents, not as a data API. If Datadog changes the tool, its output limit, the `@datadog/datadog-api-client` package it provides, or its response format, searches through sign-in will fail. API keys keep working, because they use the public Logs Search API.
- **Large pages are slow when signed in.** `execute_code` limits how much data one call returns. mini dog splits large pages into smaller calls, and a call that goes over the limit still runs the whole query in Datadog before it fails. In the last check, 1000 logs took 45 seconds. The [How it works](#how-it-works) section describes the splitting.
- **Datadog sees each search's purpose.** Every `execute_code` call sends a short description of why mini dog is running it.
- **The saved token has a broad scope.** The `mcp_all` token in `~/.mini-dog/auth.json` is plain text, not stored in the Keychain. Sign-out revocation is best effort (see [Sign in with Datadog](setup.md#sign-in-with-datadog)).
- **Each user registers an OAuth client.** mini dog registers a new OAuth client with Datadog for every user, and again whenever the port changes. Datadog admins may see many clients named "mini dog".
- **API keys multiply.** Each person using keys needs their own application key, and an API key works across the whole organization.
- **Rate limits are shared.** Datadog applies [API rate limits](https://docs.datadoghq.com/api/latest/rate-limits/) per organization. Many people searching and loading more pages, plus the extra calls from page splitting, use the same quota as your other Datadog integrations.
- **Log copies stay on laptops.** Bookmarks and exports keep log data outside Datadog (see [Where mini dog keeps data](usage.md#where-mini-dog-keeps-data)). If your logs can contain personal or regulated data, check with your security or compliance team first.
- **There's no release process.** mini dog has no version tags or update command, so people copy the folder and keep whatever version they copied.
- **The server handles one person.** It keeps one sign-in and one MCP session per process. Don't host it as a shared service.

## Security notes

- The server listens only on `127.0.0.1`, so other machines on your network can't reach it.
- The server rejects requests whose `Host` header isn't `localhost` or `127.0.0.1`. This stops a malicious website from using DNS rebinding to read your logs through mini dog. It also means you must open mini dog at `localhost` or `127.0.0.1`, not a custom hostname.
- `POST` routes accept only JSON bodies. Browsers can't send JSON from another site without a CORS preflight, and mini dog never approves one, so other sites can't trigger searches or sign you out.
- The sign-in uses PKCE and checks the `state` value on the way back from Datadog.
- The page escapes log content before it renders it, so a log message can't inject HTML or scripts.

## How it works

- `index.html` is the frontend. It sends searches to `POST /api/search` on the local server.
- `columns.js` (column fields and sorting) and `log-file.js` (JSON and CSV import and export) are plain modules that the page and the Node tests both load.
- `server.js` serves the page and the sign-in routes (`/auth/login`, `/auth/callback`, `/auth/logout`). It turns each search into a Datadog Logs Search request sorted newest first. With API keys it calls `api.<DD_SITE>` directly. Otherwise it passes the request to `mcp.js`.
- `mcp.js` runs the OAuth flow against `mcp.<DD_SITE>`, using dynamic client registration and PKCE. It stores and refreshes tokens, and runs each search through the MCP `execute_code` tool so results come back as JSON. When a page is over the tool's output limit, `mcp.js` halves the page size and fetches the page in smaller pieces. It keeps the smaller size, and tries a size 1.5 times larger only after 10 minutes without hitting the limit. If the larger size fails, it goes back to the size that worked.

## Running the tests

```sh
npm test
```

The tests use Node's built-in test runner. They mock every call to Datadog and use a temporary home directory, so they never touch your real `~/.mini-dog` sign-in or make network requests. Passing tests don't prove the sign-in path still works against real Datadog. Check that by hand and update [Last verified](#last-verified).
