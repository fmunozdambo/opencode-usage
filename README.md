# OpenCode Usage

[![MIT License](https://img.shields.io/github/license/fmunozdambo/opencode-usage.svg)](LICENSE)
[![Latest release](https://img.shields.io/github/v/release/fmunozdambo/opencode-usage.svg)](https://github.com/fmunozdambo/opencode-usage/releases)

OpenCode Desktop plugin showing the **Console credit balance** and
**OpenCode Go usage limits** (5-hour, weekly, and monthly windows) as
used-percentage progress bars.

The plugin runs in Desktop and reads the active OpenCode Console or OpenCode Go
sign-in from the OpenCode server Desktop uses.

![OpenCode Usage panel and sidebar footer in OpenCode Desktop](docs/screenshot-desktop.png)

## Features

### OpenCode Desktop

- **Left sidebar footer**: sits at the left-bottom below the session list with
  compact, native-styled Console balance and OpenCode Go 5-hour, weekly, and
  monthly progress bars (`% used` + reset countdown), plus a refresh button.
- **Collapsed summary**: click the header/chevron to collapse the section; it
  then shows the window closest to 100% (for example `wk 96%`), colored by
  status.
- **Usage colors**: neutral under 80%, orange (`status-warning`) from 80%, and
  red (`status-danger`) from 95% or when the window is rate-limited. Progress
  bars and percentages use the same threshold colors.
- **Title bar summary**: compact `$19.61 · 5h 7% · wk 4% · mo 23%` (click to
  open).
- **Panel "Usage & Balance"**: Console balance; OpenCode Go windows with
  progress bars, `% used`, exact reset time and countdown, and plan renewal
  info.
- **Settings › OpenCode Usage**: the same balance and Go usage breakdown as a
  settings page with a Refresh action.
- **Commands**: `OpenCode Usage: Open usage & balance` and
  `OpenCode Usage: Refresh usage & balance`.
- **Locale-aware formatting**: amounts, percentages, reset dates, and updated
  times use OpenCode's interface-language formatting; balance values and
  percentages use Desktop's animated `ui.metric` digits.
- **Icons**: custom `dollar` icon for the title bar, panel, and Settings page;
  built-in `refresh` and chevron icons elsewhere.

Percentages are the used percentage for each OpenCode Go window.

### Sidebar states

| Expanded | Collapsed |
| --- | --- |
| ![Expanded OpenCode Usage sidebar footer](docs/screenshot-sidebar-expanded.png) | ![Collapsed OpenCode Usage sidebar summary](docs/screenshot-sidebar-collapsed.png) |

## Requirements

- OpenCode Desktop with GUI plugin contract `1.22` (OpenCode `2.6.4` or
  newer).
- Active OpenCode Console or OpenCode Go sign-in in OpenCode.
- Outbound HTTPS access from the Desktop machine to the selected Console
  server (default `opencode.ai`) for the usage and billing endpoints.
- Approval of the plugin's `network` capability in Desktop.

## Install

```sh
opencode plugin add github:fmunozdambo/opencode-usage
```

Relaunch OpenCode Desktop. Desktop asks once to enable **OpenCode Usage**;
approve its `network` capability so it can fetch usage and balance data.

To update it later:

```sh
opencode plugin update
```

To remove it:

```sh
opencode plugin remove github:fmunozdambo/opencode-usage
```

For local development, place or link the `gui/` folder (the folder containing
`plugin.toml`) at `~/.config/opencode/plugins/opencode-usage`, then reload from
**Settings › Extensions › Plugins** or relaunch Desktop.

## Configuration

Optional plugin options can be set in `opencode.json(c)` when configuring the
package entry directly:

```jsonc
{
  "plugins": [
    {
      "package": "github:fmunozdambo/opencode-usage",
      "options": {
        "refreshSeconds": 60,
        "cacheSeconds": 15,
        "sidebarCollapsed": false
      }
    }
  ]
}
```

- `refreshSeconds` (default `60`, minimum `15`): UI polling interval.
- `cacheSeconds` (default `15`, minimum `0`): Desktop-side response cache TTL
  for unchanged credentials; manual refresh and the Refresh command bypass it.
- `sidebarCollapsed` (default `false`): start the Desktop sidebar section
  collapsed; the header/chevron still expands it in the window.

## Privacy & data sources

The plugin makes these read-only calls to the local OpenCode server:

- `GET /api/credential` to read stored credentials.
- `GET /api/experimental/usage/limits`, only after a `401`, so OpenCode's
  server can resolve usage limits (refreshing an expiring OAuth credential)
  before one retry.

The local `/api/credential` endpoint returns every stored integration
credential to the plugin. The plugin immediately filters that response to
`opencode` (Console OAuth) and `opencode-go` entries, then keeps only the
selected credential's token and metadata in memory. It does not log or persist
credentials.

For the selected credential, the plugin calls the Console server that issued
it:

- Usage: `<console-origin>/zen/go/v1/usage`
- Console status: `<console-server>/api/go/status`
- Billing: `<console-server>/api/billing/status`

`console-server` defaults to `https://opencode.ai/console`; a legacy
`https://console.opencode.ai` value is normalized to that default. Custom
Console servers recorded in the credential's metadata are honored, and the
Bearer token is sent only to that server/origin. Workspace scoping headers
(`x-opencode-org-id` for Go usage and `x-org-id` for Console requests) are sent
from the credential metadata when present.

If the server cannot renew an expired credential, the plugin reports the `401`
error. It collects no telemetry and sends no data anywhere else.

## Limitations

- **OpenCode Desktop only.** The TUI and OpenCode Android/iOS apps do not load
  Desktop GUI plugins.
- Uses OpenCode's experimental GUI plugin API (`contract 1.22`) and
  experimental local usage-limits refresh endpoint; future OpenCode releases
  may require a plugin update.
- Usage data depends on the selected Console server and on the credential being
  valid or refreshable by the local OpenCode server.

## Development

OpenCode Desktop loads `gui/init.js` and `gui/usage.js` directly as CommonJS
JavaScript with its embedded plugin runtime. No Node.js installation, build
step, or `node_modules` are needed to use the plugin. TypeScript/JSX entry
files are also supported by OpenCode Desktop's embedded transformer if you
prefer types during development.

CI runs the repository test harness on Node.js 26. The tests use standard Node
APIs and also run on older Node.js releases; Node.js is not needed to use the
plugin:

```sh
npm test      # mock Desktop host + plugin assertions
npm run check # syntax checks + tests
```

Package layout:

- `gui/plugin.toml`: OpenCode Desktop GUI manifest (contract `1.22`,
  capability `network`).
- `gui/init.js`: Desktop sidebar footer, title bar, panel, Settings page,
  commands, theme/locale handling, and icon/metric usage.
- `gui/usage.js`: credential selection, direct API requests, and response
  parsers.
- `gui/icons/dollar.svg`: custom dollar icon for the title bar, panel, and
  Settings page.
- `test/gui.test.cjs`: mock-host tests with fixture data in
  `test/fixtures/`.
- `docs/`: anonymized README screenshots.
- `package.json` exports `./gui-experimental` → `./gui/plugin.toml`.

## License

[MIT](LICENSE)
