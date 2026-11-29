<p align="center">
  <img src="public/mini-dog.svg" alt="mini dog logo" width="64" height="64">
</p>

<h1 align="center">mini dog</h1>

Browse Datadog logs in your browser. Search, filter, and sort logs, bookmark individual entries, or import and export JSON and CSV files.

## Demo

### Light theme

![mini dog in light mode showing checkout logs and an expanded, bookmarked error](docs/mini-dog-demo-light.png)

### Dark theme

![mini dog in dark mode showing checkout logs and an expanded, bookmarked error](docs/mini-dog-demo.png)

## Quick start

You need Node.js 24.2 or newer and a Datadog account with permission to read logs. Your organization needs MCP access for Datadog sign-in.

```sh
git clone https://github.com/bendiep/mini-dog.git
cd mini-dog
npm ci
npm start
```

Open <http://localhost:7777> and run a search. Click **Sign in with Datadog** when prompted.

Note: mini dog runs locally for a single user. Bookmarks are stored in your browser's local storage.

## More details

- [Datadog setup](docs/setup.md) covers sign-in, API keys, configuration, and troubleshooting.
- [Maintainer notes](docs/maintainer-notes.md) covers live verification, security, internals, and `npm test`.
