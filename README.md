# mini dog

mini dog is a small web app for browsing Datadog logs. You run it on your own machine, open it in your browser, type a Datadog log query, and get a table of results that you can sort, filter, and export.

It has no npm dependencies. The whole app is one Node.js server (`server.js`), one Datadog sign-in and MCP client (`mcp.js`), one HTML page (`index.html`), and two small shared modules (`columns.js` and `log-file.js`).

## Last verified

The Datadog MCP sign-in path depends on Datadog features that can change without notice (see [Things to know before sharing it](#things-to-know-before-sharing-it)). This table records the last time each path was checked against real Datadog.

| Path | Last checked | Result |
| --- | --- | --- |
| Sign in with Datadog (MCP) | 26 Nov 2026, 17:05 AEDT | Works. A 1-log search took 541 ms in Datadog. A 1000-log search over 7 days returned all 1000 logs in 45 seconds. |
| API and application keys | Not checked live | Covered only by the mocked tests in `server.test.js`. |
| Automated tests (`npm test`) | 26 Nov 2026 | 20 of 20 pass on Node 24.18.0. |

When you check a path again, update its row. If the sign-in path stops working, switch to API keys (see [Option 2](#option-2-api-and-application-keys)).

## Requirements

- Node.js 24.2 or newer. The server uses `import.meta.main`, which older versions don't have. Run `node --version` to check.
- A Datadog account that can read logs.
- For the sign-in option, your Datadog organization needs access to the [Datadog MCP server](https://docs.datadoghq.com/bits_ai/mcp_server/).

## Quick start

```sh
cd mini-dog
npm start
```

Open <http://localhost:7777> and run a search. If you haven't set up authentication, the error message shows a **Sign in with Datadog** link.

## Authentication

mini dog supports two ways to authenticate. If you set both API keys, mini dog uses them and ignores any saved sign-in. It has no setting to choose between the two per search.

| | Sign in with Datadog | API and application keys |
| --- | --- | --- |
| How mini dog searches | Runs the Logs Search API inside Datadog's MCP sandbox through the `execute_code` tool | Calls `api.<DD_SITE>/api/v2/logs/events/search` directly |
| Whose permissions apply | Your Datadog user's | The application key owner's, limited by the key's scopes |
| Where the credential lives | `~/.mini-dog/auth.json` | Environment variables when you start the server |
| Speed for 1000 logs | About 45 seconds in the last check | One API call |
| Can break if Datadog changes | The MCP server, the `execute_code` tool, or its output limit | Only the public Logs Search API |

mini dog doesn't support other credentials. It can't take a bearer token you got some other way, use a service account as a separate mode, or read credentials from the macOS Keychain.

### Option 1: Sign in with Datadog (default)

If you haven't set API keys, mini dog uses Datadog's OAuth sign-in.

1. Start mini dog and run a search.
2. Click **Sign in with Datadog** in the error message.
3. Approve access on the Datadog page that opens. Datadog sends you back to mini dog.

mini dog saves the sign-in in `~/.mini-dog/auth.json` with owner-only file permissions, and refreshes the access token when it expires. The header shows your Datadog name. Open the account menu to sign out.

Signing out deletes the saved tokens and asks Datadog to revoke them. Datadog doesn't document token revocation for MCP sign-ins, so mini dog ignores the response and can't confirm the tokens stopped working. If you think a token leaked, remove mini dog's access in Datadog as well.

The sign-in requests the `mcp_all` scope, so the saved token can do anything the Datadog MCP server allows for your user, not only read logs.

### Option 2: API and application keys

Set both keys when you start the server:

```sh
DD_API_KEY=<your-api-key> DD_APP_KEY=<your-application-key> npm start
```

- Create an API key under **Organization Settings → API Keys**.
- Create an application key under **Organization Settings → Application Keys**, or in your personal settings. Scope it to `logs_read_data` only. An unscoped key has every permission its owner has.

Don't commit the keys or leave them in shared shell history. Load them from a password manager or a local file that git ignores.

## Configuration

mini dog reads all its settings from environment variables.

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `7777` | Port the local server listens on. |
| `DD_SITE` | `datadoghq.com` | Your Datadog site, for example `datadoghq.eu` or `us5.datadoghq.com`. |
| `DD_API_KEY` | (unset) | Datadog API key. mini dog uses it only if `DD_APP_KEY` is also set. |
| `DD_APP_KEY` | (unset) | Datadog application key. mini dog uses it only if `DD_API_KEY` is also set. |

This example uses an EU account and a different port:

```sh
DD_SITE=datadoghq.eu PORT=8080 npm start
```

If you change the port while using the sign-in option, mini dog registers itself with Datadog again and you need to sign in again.

## Using the app

- **Search.** Type any Datadog log query, for example `service:api status:error`, and press Enter. An empty query matches everything. `key:value` pairs in the query are highlighted as you type. Press `/` anywhere to jump to the search box.
- **Time range.** Pick a preset from 15 minutes to 15 days, or choose **Custom range** and enter a start and end time. The custom range starts from the preset you had selected.
- **Page size.** Choose 100, 250, 500, or 1000 logs per page. **Load more** fetches the next page of the same search.
- **Refresh.** The refresh button after the result count runs the last search again, even if you've edited the query box since. Relative ranges like "Past 15 min" restart from when you click it. Like Search, it drops pages from **Load more** and collapses expanded logs. The text before the button shows how long ago the search ran. Neither appears for imported logs.
- **Filter loaded logs.** The filter box narrows the rows already loaded and doesn't call Datadog. Every space-separated word must appear in the message, service, host, status, tags, or attributes. Press Escape to clear it.
- **Status chips.** Click `error`, `warn`, `info`, or `debug` to hide or show logs at that level. The colored bar under the header shows how many logs are at each level.
- **Sort.** Click a column header to sort, and click again to reverse.
- **Columns.** The **Columns** menu hides or shows the default columns. It also lists every field found in the loaded logs, with custom attributes as `@path.to.field` and `key:value` tags by key, and shows how many loaded logs have each one. **Reset to default columns** undoes your changes.
- **Resize columns.** Drag the edge of a column header, or focus it and use the left and right arrow keys. Double-click the edge to reset its width.
- **Log details.** Click a row, or press Enter on it, to expand the full message, tags, and attributes. **Copy** puts the whole log on your clipboard as JSON.
- **Open in Datadog.** The link next to the Columns menu opens the current query in Datadog's Log Explorer for the exact time window you searched. "Past 15 min" means the 15 minutes before you pressed Search, not before you clicked the link. The filter box and status chips don't carry over. Each expanded log has its own **Open in Datadog** link that opens it in Datadog's side panel. Bookmarked logs from older searches open with 15 minutes on either side of the log. Both links use `DD_SITE`. mini dog hides them for imported logs, because it doesn't know their site or retention.
- **Import and export.** The **Actions** menu imports and exports JSON or CSV files. Export saves the logs currently shown, so the filter box, status chips, and sort order apply. Click **Load more** first if you want more than one page. JSON keeps the full structure of each log. CSV has one row per log and stores tags and attributes as JSON. mini dog adds a leading `'` to CSV cells that start with `=`, `+`, `-`, or `@`, so spreadsheet apps don't run them as formulas. Both formats save the query, time range, and page size, and importing a file restores them. Older exports without those settings still import. Importing replaces the logs currently loaded, and works without signing in.
- **History.** The **History** button lists your last 25 searches. Select one to run it again, or delete it. Each query appears once, with the range and page size from its latest run.
- **Bookmarks.** Click the star next to a log's time to bookmark it. The **Bookmarks** button lists every bookmarked log, newest first. Click a bookmark to expand it, or click its star to remove it.
- **Theme.** The buttons in the top right switch between light, dark, and your system setting.

## Where mini dog keeps data

| Data | Location | Contains log content |
| --- | --- | --- |
| Sign-in tokens | `~/.mini-dog/auth.json` | No, but anyone who can read it can read your logs |
| Last search, history, columns, column widths, theme | Browser local storage | Queries only |
| Bookmarks | Browser local storage | Yes, a full copy of each bookmarked log |
| Exports | Wherever you save the file | Yes |

Bookmarks and exports keep copies of logs on your machine after Datadog's retention deletes the originals. Datadog's access controls, sensitive data scrubbing, and audit trail don't apply to those copies.

## Things to know before sharing it

mini dog was built for one person's local use. Check these points before you recommend it to a team.

- **The sign-in path relies on a tool for AI agents.** Datadog designed the MCP `execute_code` tool for AI agents, not as a data API. If Datadog changes the tool, its output limit, the `@datadog/datadog-api-client` package it provides, or its response format, searches through sign-in will fail. API keys keep working, because they use the public Logs Search API.
- **Large pages are slow when signed in.** `execute_code` limits how much data one call returns. mini dog splits large pages into smaller calls, and a call that goes over the limit still runs the whole query in Datadog before it fails. In the last check, 1000 logs took 45 seconds. The [How it works](#how-it-works) section describes the splitting.
- **Datadog sees each search's purpose.** Every `execute_code` call sends a short description of why mini dog is running it.
- **The saved token has a broad scope.** The `mcp_all` token in `~/.mini-dog/auth.json` is plain text, not stored in the Keychain. Sign-out revocation is best effort (see [Option 1](#option-1-sign-in-with-datadog-default)).
- **Each user registers an OAuth client.** mini dog registers a new OAuth client with Datadog for every user, and again whenever the port changes. Datadog admins may see many clients named "mini dog".
- **API keys multiply.** Each person using keys needs their own application key, and an API key works across the whole organization.
- **Rate limits are shared.** Datadog applies [API rate limits](https://docs.datadoghq.com/api/latest/rate-limits/) per organization. Many people searching and loading more pages, plus the extra calls from page splitting, use the same quota as your other Datadog integrations.
- **Log copies stay on laptops.** Bookmarks and exports keep log data outside Datadog (see [Where mini dog keeps data](#where-mini-dog-keeps-data)). If your logs can contain personal or regulated data, check with your security or compliance team first.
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

## Troubleshooting

- **`npm start` exits without printing a URL.** Your Node version is too old. Upgrade to 24.2 or newer.
- **"Forbidden host".** You opened mini dog through a hostname other than `localhost` or `127.0.0.1`.
- **"Could not reach Datadog", or sign-in discovery fails.** Check your network connection, and check that `DD_SITE` matches your Datadog account's site.
- **"This sign-in link expired".** mini dog restarted during sign-in. Click **Sign in with Datadog** again.
- **"Datadog rejected app registration", or searches fail with a "Datadog MCP" or "Datadog search failed" error.** Your organization may not have MCP server access, or Datadog may have changed the MCP server. Use API keys instead.
- **HTTP 403 from Datadog.** Your user or application key can't read logs.
- **Signed-in searches of 1000 logs take close to a minute.** This is the page splitting described in [How it works](#how-it-works). Use a smaller page size, or use API keys.
