# OpenCode Usage

GUI-only OpenCode Desktop plugin showing the **Console credit balance** and
**OpenCode Go usage limits** (5-hour, weekly, and monthly windows) as
used-percentage progress bars.

It runs entirely on the Desktop machine and talks to the same OpenCode server
Desktop is connected to. No server plugin, TUI part, or RPC registration is
needed on the server.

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
  progress bars, `% used`, exact reset time and countdown, used/limit USD, and
  plan renewal info.
- **Settings › OpenCode Usage**: the same balance and Go usage breakdown as a
  settings page with a Refresh action.
- **Commands**: `OpenCode Usage: Open usage & balance` and
  `OpenCode Usage: Refresh usage & balance`.

Percentages are the used percentage for each OpenCode Go window.

## Install

Requirements:

- OpenCode Desktop with GUI plugin contract `1.22` (OpenCode `2.6.4` or
  newer).
- The OpenCode server Desktop is connected to is signed in to OpenCode Console
  or OpenCode Go. The server can be remote (such as `ops`) or local.
- Outbound HTTPS access from the Mac/Desktop machine to `opencode.ai` so the
  GUI can call the usage and billing endpoints.
- Approve the plugin's `network` capability in Desktop when prompted.

The plugin is a local OpenCode Desktop plugin folder. Extract the release
tarball into Desktop's plugin directory on the Mac and relaunch Desktop:

```sh
gh release download v0.5.0 -R fmunozdambo/opencode-usage \
  -p 'opencode-usage-gui-v0.5.0.tar.gz' -D ~/Downloads --clobber

rm -rf ~/.config/opencode/plugins/opencode-usage
mkdir -p ~/.config/opencode/plugins/opencode-usage
tar -xzf ~/Downloads/opencode-usage-gui-v0.5.0.tar.gz \
  -C ~/.config/opencode/plugins/opencode-usage
```

Desktop asks once to enable **OpenCode Usage**. After editing plugin files,
reload from **Settings › Extensions › Plugins** or relaunch Desktop; run
`opencode-desktop --plugin-index` to inspect loaded GUI plugins.

### Remote servers

Desktop loads third-party GUI plugins from the machine running Desktop, not
from a remote server. With this GUI-only plugin:

1. Install it only on the **Mac/Desktop machine**.
2. Do **not** install a server plugin on the remote server. Desktop's existing
   server connection and credential are enough.
3. Keep Desktop connected to any OpenCode server whose Console/Go sign-in
   should be read.

### Local copy from this repository

Copy or link the `gui/` folder itself as the plugin folder; `plugin.toml` must
sit at the root of `~/.config/opencode/plugins/opencode-usage/`:

```sh
rm -rf ~/.config/opencode/plugins/opencode-usage
cp -R /path/to/opencode-usage/gui ~/.config/opencode/plugins/opencode-usage
```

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

## Data sources

The GUI-only plugin makes these read-only calls:

- `GET /api/credential` on the connected OpenCode server to read the active
  `opencode` (Console OAuth) or `opencode-go` credential.
- `https://opencode.ai/zen/go/v1/usage`
- `https://opencode.ai/console/api/go/status`
- `https://opencode.ai/console/api/billing/status`

The credential is held in memory only, is never logged or written by the
plugin, and is sent only as a Bearer token to those `opencode.ai` endpoints.
If the connected server has no active Console or OpenCode Go sign-in, the
sidebar displays a signed-out message.

## Package layout

- `gui/plugin.toml`: OpenCode Desktop GUI manifest (contract `1.22`,
  capability `network`).
- `gui/init.js`: Desktop sidebar footer, title bar, panel, Settings page,
  commands, and theme handling.
- `gui/usage.js`: credential selection, direct API requests, and response
  parsers.
- `gui/icons/`: `dollar.svg` and `refresh.svg`.
- `package.json` exports only `./gui-experimental` → `./gui/plugin.toml`.
