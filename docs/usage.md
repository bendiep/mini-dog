# Using mini dog

[Back to the README](../README.md)

## Search and browse logs

- **Search.** Type any Datadog log query, for example `service:api status:error`, and press Enter. An empty query matches everything. `key:value` pairs in the query are highlighted as you type. Press `/` anywhere to jump to the search box.
- **Time range.** Pick a preset from 15 minutes to 15 days, or choose **Custom range** and enter a start and end time. The custom range starts from the preset you had selected.
- **Page size.** Choose 100, 250, 500, or 1000 logs per page. **Load more** fetches the next page of the same search.
- **Refresh.** The refresh button after the result count runs the last search again, even if you've edited the query box since. Relative ranges like "Past 15 min" restart from when you click it. Like Search, it drops pages from **Load more** and collapses expanded logs. The text before the button shows how long ago the search ran. Neither appears for imported logs.
- **Filter loaded logs.** The filter box narrows the rows already loaded and doesn't call Datadog. Every space-separated word must appear in the message, service, host, status, tags, or attributes. Press Escape to clear it.
- **Status chips.** Click `error`, `warn`, `info`, or `debug` to hide or show logs at that level. Search and Refresh also leave hidden levels out of the Datadog query, so they don't use up the page. You can set them before your first search too. Hidden levels are saved with the search, so reloading the page restores them. Picking a search from History shows all levels again. Until the next search, those chips have a dashed border and show `–` instead of a count, with a hollow dot while the level is hidden; show the level and search again to load them. The colored bar under the header shows how many logs are at each level.
- **Sort.** Click a column header to sort, and click again to reverse.
- **Columns.** The **Columns** menu hides or shows the default columns. It also lists every field found in the loaded logs, with custom attributes as `@path.to.field` and `key:value` tags by key, and shows how many loaded logs have each one. **Reset to default columns** undoes your changes.
- **Resize columns.** Drag the edge of a column header, or focus it and use the left and right arrow keys. Double-click the edge to reset its width.
- **Log details.** Click a row, or press Enter on it, to expand the full message, tags, and attributes. Click a tag to add it to the search box; nothing runs until you press Enter or **Search**, so you can add several. To take one out again, hover over it in the search box and click the **×** that appears. **Copy** puts the whole log on your clipboard as JSON.
- **Open in Datadog.** The link next to the Columns menu opens the current query in Datadog's Log Explorer for the exact time window you searched. "Past 15 min" means the 15 minutes before you pressed Search, not before you clicked the link. Levels hidden when you searched carry over; the filter box doesn't. Each expanded log has its own **Open in Datadog** link that opens it in Datadog's side panel. Bookmarked logs from older searches open with 15 minutes on either side of the log. Both links use `DD_SITE`. mini dog hides them for imported logs, because it doesn't know their site or retention.
- **Import and export.** The **Actions** menu imports and exports JSON or CSV files. Export saves the logs currently shown, so the filter box, status chips, and sort order apply. Click **Load more** first if you want more than one page. JSON keeps the full structure of each log. CSV has one row per log and stores tags and attributes as JSON. mini dog adds a leading `'` to CSV cells that start with `=`, `+`, `-`, or `@`, so spreadsheet apps don't run them as formulas. Both formats save the query, hidden levels, time range, and page size, and importing a file restores them. Older exports without those settings still import. Importing replaces the logs currently loaded, and works without signing in.
- **History.** The **History** button lists your last 25 searches. Select one to restore its query, range, and page size without running it, then press Search when ready. All status chips are turned back on. You can also delete entries. Each query appears once, with the range and page size from its latest run.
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
