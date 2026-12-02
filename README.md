<p align="center">
  <img src="public/mini-dog.svg" alt="mini dog logo" width="64" height="64">
</p>

<h1 align="center">mini dog</h1>

Browse Datadog logs in your browser. Search, filter, and sort logs, bookmark individual entries, or import and export JSON and CSV files.

## Demo

### Light theme

![mini dog in light mode showing checkout logs and an expanded, bookmarked error](docs/images/mini-dog-demo-light.png)

### Dark theme

![mini dog in dark mode showing checkout logs and an expanded, bookmarked error](docs/images/mini-dog-demo-dark.png)

## Requirements

- Node.js 24.2 or newer and npm.
- A Datadog account with permission to read logs and MCP access enabled by your organisation. Sign in with Datadog and approve mini dog.
  - Alternatively, use a Datadog API key and an application key with `logs_read_data` permission. See [Datadog setup](docs/setup.md#api-and-application-keys).

## Quick start

```sh
git clone https://github.com/bendiep/mini-dog.git
cd mini-dog
npm ci
npm start
```

Open <http://localhost:7777> and run a search. Click **Sign in with Datadog** when prompted.

Note: mini dog runs locally for a single user. Bookmarks are stored in your browser's local storage.
