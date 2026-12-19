# OpenCode Usage

OpenCode plugin showing the **Console credit balance** and **OpenCode Go
usage limits** (5-hour, weekly, and monthly windows) as used-percentage progress
bars in both the OpenCode terminal UI and OpenCode Desktop.

## Features

### Desktop (OpenCode Desktop)

- **Left sidebar section**: compact, native-styled Console balance and OpenCode
  Go 5-hour, weekly, and monthly progress bars with `% used` and reset
  countdowns, plus a refresh button. Click the header/chevron to collapse it;
  hover a window for its exact reset time and used/limit USD. The section uses
  OpenCode's semantic theme tokens and follows theme/scheme changes live.
- **Title bar summary**: compact `$19.61 · 5h 7% · wk 4% · mo 23%` (click to
  open).
- **Panel "Usage & Balance"**: Console balance; OpenCode Go windows with
  progress bars, `% used`, exact reset time and countdown, used/limit USD, and
  plan renewal info.
- **Settings › OpenCode Usage**: the same balance and Go usage breakdown as a
  settings page with a Refresh action.
- **Commands**: `OpenCode Usage: Open usage & balance` and
  `OpenCode Usage: Refresh usage & balance`.

### Terminal (TUI)

- **Sidebar panel**: OpenCode Go 5-hour, weekly, and monthly windows as text
  progress bars with `% used` and reset countdowns, plus Console balance
  (`$19.61`); click the header to collapse/expand.
- **Home and prompt footer**: compact `$19.61 · 5h 7% · wk 4% · mo 23%`.
- **Palette commands**:
  - **Refresh OpenCode usage (toast)**
  - **Collapse or expand OpenCode usage**

Percentages are the used percentage for each OpenCode Go window.

## Install

Requirements:

- OpenCode `2.6.4` or newer (`1.22` GUI contract for Desktop).
- Signed in to OpenCode Go or OpenCode Console on the server that runs the
  plugin so the plugin can read usage data.

Install the plugin from this repository:

```sh
opencode plugin add 'github:fmunozdambo/opencode-usage'
```

Or pin a release tag:

```sh
opencode plugin add 'github:fmunozdambo/opencode-usage#v0.4.0'
```

If HTTPS Git authentication is not available, use SSH:

```sh
opencode plugin add 'git+ssh://git@github.com/fmunozdambo/opencode-usage.git'
```

Restart the OpenCode server/Desktop/TUI after installing. Desktop asks once to
enable **OpenCode Usage** and lists the requested `server-rpc` capability (it
calls the server part's RPC). After editing plugin files, reload from
**Settings › Extensions › Plugins** or relaunch Desktop; run
`opencode-desktop --plugin-index` to inspect loaded GUI plugins.

### Desktop connected to a remote server

OpenCode Desktop loads third-party GUI plugins from the machine running
Desktop, not from a remote server. When using Desktop against a remote server:

1. Install the plugin on the **Mac/Desktop machine** (so Desktop loads the GUI
   part).
2. Also install the plugin on the **remote server** (so the server exposes the
   `opencode-usage` RPC and has the OpenCode credential).

Connecting Desktop to a server that does not have the plugin installed makes
the GUI show an error instead of data. If Desktop uses its own local server only,
installing once on the Mac is enough.

The web/browser client cannot load third-party GUI plugins at all; the GUI
features require OpenCode Desktop.

### Remote Git repositories

This repository is intended to be usable as a private plugin repo. Accessing
it with `opencode plugin add` requires GitHub authentication for the private
repository (for example `gh auth login` or a configured SSH key). Making the
repository public lets anyone install the same command without credentials.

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
- `cacheSeconds` (default `15`, minimum `0`): server-side response cache TTL.
- `sidebarCollapsed` (default `false`): start the Desktop sidebar section
  collapsed; the header/chevron still expands it in the window.

## Data sources

Read-only calls made by the server part using the credential already stored by
OpenCode:

- `https://opencode.ai/zen/go/v1/usage`
- `https://opencode.ai/console/api/go/status`
- `https://opencode.ai/console/api/billing/status`

The server part resolves the active `opencode` (Console OAuth sign-in) or
`opencode-go` credential through `ctx.integration.connection.resolve`, so the
token never reaches the TUI or Desktop UI. Results are cached briefly and
shared across clients attached to the same server process.

## Package layout

- `src/index.ts`: server part and RPC registration.
- `src/rpc.ts`: typed `opencode-usage` RPC contract (`usage`, `refresh`).
- `src/usage.ts`: usage/balance fetchers and response parsers.
- `src/tui.mjs`: TUI sidebar, footer, and palette commands.
- `gui/`: OpenCode Desktop GUI part (`plugin.toml`, `init.js`, icons).

The package exports all parts from one entry:

```json
{
  "exports": {
    ".": "./src/index.ts",
    "./tui": "./src/tui.mjs",
    "./rpc": "./src/rpc.ts",
    "./gui-experimental": "./gui/plugin.toml"
  }
}
```
