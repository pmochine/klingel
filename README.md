<p align="center">
  <img src="docs/images/banner.webp" width="100%" alt="A brass doorbell panel at a Berlin apartment door. Two bells glow red, and a white glove points at one of them.">
</p>

<h1 align="center">Klingel</h1>

<p align="center">
  <em>(KLING-el), German for doorbell.</em>
</p>

<p align="center">
  <strong>Every project has a name on the door.</strong><br>
  Klingel shows you who's ringing.
</p>

<p align="center">
  <a href="#install">Install</a> ·
  <a href="#where-the-names-come-from">Names</a> ·
  <a href="#languages-and-themes">Languages and themes</a> ·
  <a href="#configuration">Configuration</a> ·
  <a href="CONTRIBUTING.md">Contributing</a> ·
  <a href="#issues">Issues</a>
</p>

---

Klingel lists your coding projects on a local page and in the terminal. See who needs you, who's working and what's ready to review. Even the quiet projects have a place. Tap a project to open the right chat in T3 Code.

Unofficial. Not affiliated with or endorsed by T3 Tools, Inc.

<picture>
  <source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme: dark)" srcset="docs/images/klingel-dark.png">
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/klingel-light.png">
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/klingel-dark.gif">
  <img src="docs/images/klingel-light.gif" width="100%" alt="One of 13 projects needs an answer. Tapping Online shop opens its Weekend discount chat about sale items. In real use it opens in T3 Code. The demo returns to all 13 projects.">
</picture>

## Requirements

- macOS or Linux
- Node.js 22 or newer
- [T3 Code](https://github.com/pingdotgg/t3code) with the `t3` command on your `PATH`. Developed against `t3` 0.1.18.

[herdr](https://herdr.dev) and cmux are optional and stay off unless you turn them on.

## Install

Try the demo with invented projects. It reads no configuration and runs no T3 commands. Demo edits stay in memory until the server stops.

```sh
npx klingel --demo
```

Then add your own projects and start the page.

```sh
npx klingel init ~/code
npx klingel
```

Open `http://127.0.0.1:43110`. The `init` command looks for Git repositories up to four folders deep. It shows a preview and asks before writing.

To get the command `klingel`, install globally with `npm install -g klingel`.

| Command | What it does |
| --- | --- |
| `klingel` | start the page (`--port` to change the port) |
| `klingel --demo` | start with invented projects |
| `klingel init [folder...]` | find repositories and add them (`--yes` skips the question) |
| `klingel list [query]` | projects, state and open chats (`--json` for scripts) |
| `klingel path <name>` | print the folder of a project |
| `klingel open <name>` | open it in T3 Code (`--herdr` for herdr) |
| `klingel service install` | start at login, macOS only, needs the global install |

## Where the names come from

Folder names are a starting point. `init` suggests the folder name for a project and the parent folder name for its group. It shows both before it writes.

Rename any project or group on the local page under **Settings → Projects and groups**, or use `klingel rename`. Select a name to edit it, or focus it in the main list and press **F2**. Clear the name and save to restore the folder name.

Pick a group to move a project. Use **Show in list** to hide or restore a project or group. Hidden entries stay in the editor. If everything is hidden, the page links straight to it.

Only Klingel’s configuration changes. Your folders and T3 projects keep their names. Chats keep their titles from T3 Code. A later `init` only adds new repositories.

| Command | What it does |
| --- | --- |
| `klingel rename <name> <new name>` | rename a project |
| `klingel rename --group <old> <new>` | rename a group |
| `klingel move <project> <group>` | move a project into a group, creating it if needed |
| `klingel hide <name>` | hide a project or group |
| `klingel show <name>` | show it again |
| `klingel edit` | print the configuration path and open it with `$VISUAL` or `$EDITOR` if set |

Quote names with spaces, as in `klingel rename paper-kite "Paper Kite"`. If several names match, Klingel lists them. Use `group/project` to pick one, or `--group` to hide or show a group.

## Languages and themes

The page follows your browser language and system theme. Open **Settings** beside the name to choose a language, a mode (System, Light or Dark) and colors (Original, Berlin door, Plum, Sand or Forest). Each browser remembers its choices.

The page supports English, German, Spanish, French, Italian, Brazilian Portuguese, Dutch, Polish, Turkish, Ukrainian, Arabic (right to left), Japanese, Korean and Simplified Chinese. Other languages fall back to English. The command line stays in English.

## Phone access (optional)

The server only listens on `127.0.0.1`. To reach it from your phone, use [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve). It stays inside your tailnet. Never use Funnel, which publishes to the whole internet.

1. Add your machine's tailnet name and your Tailscale login to the configuration.

```json
{
  "hosts": ["my-machine.my-tailnet.ts.net:8453"],
  "allowedLogins": ["you@example.com"],
  "groups": []
}
```

Keep your existing `groups`. The empty list only makes the example complete.

2. Run `tailscale serve --bg --https=8453 http://127.0.0.1:43110`.
3. Open `https://my-machine.my-tailnet.ts.net:8453` on the phone. You can add it to the home screen.

An allowed Tailscale login can read the visible list and follow links into the T3 Code app. The name editor, hidden entries and window controls are available only on the local computer. See [Security](SECURITY.md).

## Configuration

`~/.config/klingel/config.json`. The page picks up changes without a restart, except for `port`.

```json
{
  "port": 43110,
  "herdr": false,
  "cmux": false,
  "groups": [
    { "name": "Studio", "order": 1, "projects": [
      { "name": "paper-kite", "path": "~/code/studio/paper-kite" },
      { "name": "old-site", "path": "~/code/studio/old-site", "hidden": true }
    ] }
  ]
}
```

- A project needs `name` and an absolute `path` (`~/` works).
- `order` sorts groups and projects. `hidden` removes a group or project, including other entries for the same folder.
- Set `t3` to the T3 project ID to open a project without a chat from your phone.
- When you rename a group, `initName` remembers its suggested name for future scans. If a group has no single parent folder, clearing its name restores the original group name.
- With `"herdr": true`, a group or project can set `session`. A project can also set `workspace` by ID or label.
- Set `"open": "herdr"` to open herdr on click. Set `"cmux": true` to bring the cmux window with that session to the front.

## Privacy

- No telemetry and no requests to outside services.
- Chat titles are read from `t3`, held in memory and shown to you. No chat content is stored or logged. The log holds fixed messages only.
- Your browser remembers the view, folded group names, language, mode and colors.
- The server checks `Host` and `Origin` and sends a strict content security policy. It runs commands without a shell and limits their time and output.
- Anyone who can run programs on your computer can read and edit the list. It is meant for a single-user machine.

## Limits

- "To review" needs herdr. T3 Code does not report whether you have seen a finished chat, so without herdr finished chats count as quiet.
- `init` finds Git repositories only. You can add other folders with `klingel edit`.
- Linked worktrees and submodules are skipped by `init`.
- Opening a project that has no chat uses `t3 app`, which needs the T3 Code desktop app. If T3 Code does not know the project, this command adds it.
- The links that open a new draft on a phone are not documented by T3 Code and may change.
- Each refresh runs `t3` once per project, three at a time. With very many projects the first load takes a while.
- Windows is not supported.

## Uninstall

```sh
klingel service uninstall                 # if you installed the service
tailscale serve --bg --https=8453 off    # if you set up phone access
npm uninstall -g klingel
rm -r ~/.config/klingel
```

## Issues

[Open an issue on GitHub](https://github.com/pmochine/klingel/issues) or contact [@philippmochine on X](https://x.com/philippmochine). For security problems, follow the [security policy](SECURITY.md).

## License

MIT, see [LICENSE](LICENSE).
