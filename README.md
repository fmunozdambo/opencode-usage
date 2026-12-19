# OpenCode Usage

OpenCode Desktop plugin showing the **Console credit balance** and
**OpenCode Go usage limits** (5-hour, weekly, and monthly windows) as
used-percentage progress bars.

The plugin runs in Desktop and reads the active OpenCode Console or OpenCode Go
sign-in from the OpenCode server Desktop uses.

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
- Active OpenCode Console or OpenCode Go sign-in in OpenCode.
- Outbound HTTPS access from the Desktop machine to `opencode.ai` for the
  usage and billing endpoints.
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

The plugin makes these read-only calls:

- `GET /api/credential` on the OpenCode server Desktop uses to read the active
  `opencode` (Console OAuth) or `opencode-go` credential.
- `https://opencode.ai/zen/go/v1/usage`
- `https://opencode.ai/console/api/go/status`
- `https://opencode.ai/console/api/billing/status`

The plugin keeps the credential in memory and sends it as a Bearer token to
those `opencode.ai` endpoints.

## Package layout

- `gui/plugin.toml`: OpenCode Desktop GUI manifest (contract `1.22`,
  capability `network`).
- `gui/init.js`: Desktop sidebar footer, title bar, panel, Settings page,
  commands, and theme handling.
- `gui/usage.js`: credential selection, direct API requests, and response
  parsers.
- `gui/icons/`: `dollar.svg` and `refresh.svg`.
- `package.json` exports `./gui-experimental` → `./gui/plugin.toml`.
