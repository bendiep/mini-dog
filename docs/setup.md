# Datadog setup

[Back to the README](../README.md)

## Authentication

mini dog supports two ways to authenticate. If you set both API keys, mini dog uses them and ignores any saved sign-in. It has no setting to choose between the two per search.

| | Sign in with Datadog | API and application keys |
| --- | --- | --- |
| How mini dog searches | Runs the Logs Search API inside Datadog's MCP sandbox through the `execute_code` tool | Calls `api.<DD_SITE>/api/v2/logs/events/search` directly |
| Whose permissions apply | Your Datadog user's | The application key owner's, limited by the key's scopes |
| Where the credential lives | `~/.mini-dog/auth.json` | Environment variables when you start the server |
| Can break if Datadog changes | The MCP server, the `execute_code` tool, or its output limit | Only the public Logs Search API |

mini dog doesn't support other credentials. It can't take a bearer token you got some other way, use a service account as a separate mode, or read credentials from the macOS Keychain.

### Sign in with Datadog

If you haven't set API keys, mini dog uses Datadog's OAuth sign-in. Your organization needs access to the [Datadog MCP server](https://docs.datadoghq.com/bits_ai/mcp_server/).

1. Start mini dog and run a search.
2. Click **Sign in with Datadog** in the error message.
3. Approve access on the Datadog page that opens. Datadog sends you back to mini dog.

mini dog saves the sign-in in `~/.mini-dog/auth.json` with owner-only file permissions, and refreshes the access token when it expires. The header shows your Datadog name. Open the account menu to sign out.

Signing out deletes the saved tokens and asks Datadog to revoke them. Datadog doesn't document token revocation for MCP sign-ins, so mini dog ignores the response and can't confirm the tokens stopped working. If you think a token leaked, remove mini dog's access in Datadog as well.

The sign-in requests the `mcp_all` scope, so the saved token can do anything the Datadog MCP server allows for your user, not only read logs.

### API and application keys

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

## Troubleshooting

- **`npm start` exits without printing a URL.** Your Node version is too old. Upgrade to 24.2 or newer.
- **"Forbidden host".** You opened mini dog through a hostname other than `localhost` or `127.0.0.1`.
- **"Could not reach Datadog", or sign-in discovery fails.** Check your network connection, and check that `DD_SITE` matches your Datadog account's site.
- **"This sign-in link expired".** mini dog restarted during sign-in. Click **Sign in with Datadog** again.
- **"Datadog rejected app registration", or searches fail with a "Datadog MCP" or "Datadog search failed" error.** Your organization may not have MCP server access, or Datadog may have changed the MCP server. Use API keys instead.
- **HTTP 403 from Datadog.** Your user or application key can't read logs.
- **Signed-in searches of 1000 logs take close to a minute.** This is the page splitting described in [How it works](maintainer-notes.md#how-it-works). Use a smaller page size, or use API keys.
