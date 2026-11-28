<p align="center">
  <img src="public/mini-dog.svg" alt="mini dog logo" width="64" height="64">
</p>

<h1 align="center">mini dog</h1>

Browse Datadog logs in your browser. Search, filter, and sort logs, bookmark individual entries, or import and export JSON and CSV files.

## Demo

Both screenshots show fictional checkout logs under the demo account John Doe.

### Light theme

![mini dog in light mode showing checkout logs and an expanded, bookmarked error](docs/mini-dog-demo-light.png)

### Dark theme

![mini dog in dark mode showing checkout logs and an expanded, bookmarked error](docs/mini-dog-demo.png)

## Quick start

You need Node.js 24.2 or newer and a Datadog account with permission to read logs. There are no npm dependencies to install.

```sh
git clone https://github.com/bendiep/mini-dog.git
cd mini-dog
npm start
```

Open <http://localhost:7777> and try `service:api status:error`. On your first search, click **Sign in with Datadog** when prompted, then run the search again.

Datadog sign-in requires your organization to have MCP access. You can also start mini dog with a [Datadog API key and application key](docs/setup.md#api-and-application-keys). If your account uses a site other than `datadoghq.com`, set [`DD_SITE`](docs/setup.md#configuration) before starting.

## Usage

- Pick a time range and select **Load more** to fetch the next page.
- Filter the logs you've loaded or click a column header to sort them. Click a row to see its full message and attributes.
- Use **Actions** to export the visible results or open a saved JSON or CSV file. You can open saved files without signing in.

mini dog runs locally for one person. Bookmarks and exports keep copies of logs on your machine. See [where mini dog keeps data](docs/usage.md#where-mini-dog-keeps-data).

## More details

- [Datadog setup](docs/setup.md) covers sign-in, API keys, configuration, and troubleshooting.
- [Using mini dog](docs/usage.md) covers search, columns, history, bookmarks, and file formats.
- [Maintainer notes](docs/maintainer-notes.md) covers live verification, security, internals, and `npm test`.
