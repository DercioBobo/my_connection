# My Connection

A calm, modern SSH client for Windows. Hosts, tabs, split panes, SFTP, snippets
and a command palette, with strict security defaults. The interface is in
Portuguese (PT-PT) by default, with English available in Settings.

## Install

### Use the installer

`npm run dist` creates two files in `release/1.3.0/`:

| File | What it is |
| --- | --- |
| `My Connection-Setup-1.3.0.exe` | Installer (NSIS). Installs for the current user, so no admin rights are needed. You can choose the folder. Adds Start menu and desktop shortcuts. |
| `My Connection-Portable-1.3.0.exe` | Single file you can run from anywhere, no install. |

The builds are **not code-signed**, so Windows SmartScreen may warn on first
launch: choose *More info → Run anyway*.

### Run from source

Requirements: Windows 10/11 and Node.js 22.12 or newer (developed on Node 26).

```powershell
npm install
npm run dev
```

npm 11+ blocks package install scripts by default. This project's
`package.json` already allows the one it needs (`electron-winstaller`) and
skips ssh2's optional native addon (ssh2 then uses its pure JavaScript crypto).
If `npm run dev` says the Electron binary is missing, run `npx install-electron`.

### Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Starts the app with hot reload (F12 opens DevTools in dev only). |
| `npm run typecheck` | TypeScript strict checks for main, preload and renderer. |
| `npm test` | Unit and integration tests (Vitest). |
| `npm run build` | Typecheck and production bundle into `out/`. |
| `npm run dist` | Build plus Windows installer and portable `.exe`. |
| `npm run test-server` | Local demo SSH server on `127.0.0.1:2222` (see below). |
| `npm run e2e` | Drives the built app with Playwright against the demo server; screenshots in `e2e-shots/`. Run `npm run build` first. |

## Usage

- **Quick connect**: the field at the top of the home screen accepts
  `user@host`, `host`, `user@host:2222`, `ssh -p 2222 user@host`,
  `ssh -l user host` and `ssh://user@host:port`. Press Enter: a dialog opens,
  filled in from what you typed, where you choose how to sign in (password,
  private key, agent or 2FA) and type the password. Tick **Save as host** to
  keep it in your list (with name, group and colour); otherwise nothing is
  saved and the password is used for this connection only.
- **History**: the right-hand column of the home screen lists every successful
  connection, newest first. Click one to connect again (a saved host connects
  straight away; a quick connection reopens the dialog, because its password
  was never kept). Hover an entry to remove it, or use **Clear**.
- **Hosts**: *New host* or *Import from ~/.ssh/config*. Double-click a host
  (or focus it and press Enter) to connect. Right-click or the `⋯` button for
  Edit (or F2), Duplicate and Delete. Hosts are edited in a panel on the right; port and colour are under *Show more*, and closing with unsaved changes asks first. Search, filter by group, and sort by name or last used (remembered). Recent connections are in the History panel on the right. The host colour
  appears on its tab: use red for production.
- **Authentication**: password, private key file (with passphrase), SSH agent
  (Windows OpenSSH agent, or Pageant) and keyboard-interactive (2FA). The app
  first asks the server which methods it accepts, so a 2FA-only server goes
  straight to the 2FA questions.
- **Key vault** (key icon in the sidebar): add a private key once, with a
  name and optionally its passphrase (saved encrypted), then pick it from the
  **Key** list in any host. Keys found in `~/.ssh` are offered with one-click
  **Add**. Each key shows its type, SHA256 fingerprint and how many hosts use
  it. If the file moves, edit the key once and every host follows. Choosing
  *Another file…* in a host adds that file to the vault by default. Removing a
  key from the vault does not delete the file; hosts that used it keep its path.
- **Tabs**: drag to reorder, double-click to rename, right-click for
  Duplicate, Split and Close, middle-click to close. A coloured dot shows the
  state: amber connecting, green connected, grey disconnected. Closing a live
  session asks first, and so does quitting the app.
- **Splits**: `Ctrl+Shift+D` splits right, `Ctrl+Shift+E` splits down. Drag the
  divider (or focus it and use the arrow keys). Each pane is its own SSH
  session. Those two open the same host again; to put **another host** beside it,
  press `Ctrl+Shift+S` (or the split button at the top right), pick a saved host
  and press Enter (right) or Shift+Enter (below). In a split, a bar above each pane shows the host (in
  its colour), its state and the folder the shell reports. Double-click the bar,
  or `Ctrl+Shift+M`, to maximise the pane and to show them all again; the hidden
  ones keep running.
- **SFTP**: `Ctrl+Shift+B` or the folder button opens the files panel for the
  active session. Drag files or folders from Explorer onto it to upload, or use
  the upload button. Right-click a file for Download, Rename and Delete.
  Transfers are streamed, show progress and can be cancelled.
- **Groups** show as cards on the home screen (host count, how many are connected);
  open one to see its hosts. Hosts without a group are listed below; search covers all.
  A new host made inside a group starts in it.
- **Server logos**: after connecting, the app reads the server's `/etc/os-release` over
  SFTP (no command is run) and shows its logo (Ubuntu, Debian, Alpine, Rocky, macOS,
  Windows…) on the host card. Changing a host's address forgets it until the next connection.
- **Known hosts** page (sidebar): every server key you accepted, which saved hosts use
  it, copy the fingerprint, remove it.
- The sidebar shows names next to its icons when the window is 1280 px or wider. The
  button next to the app name folds it to icons only (remembered), to give the terminal
  more room; click the logo to bring the names back. Also in the command palette.
- **Port forwarding** (sidebar: Portas): saved rules per host. **Local** (ssh -L) makes a
  port on this PC reach a service as the server sees it (a database on its localhost);
  **remote** (ssh -R) makes a port on the server reach something on this PC; **SOCKS**
  (ssh -D) is a proxy for your browser whose connections leave from the server. Start a
  rule and, if its host is not connected, the connection opens in a background tab; the
  rule runs while that host is connected, waits if the connection drops, and comes back
  with it. "Start whenever this host connects" starts it with any terminal to the host.
  Rules listen on 127.0.0.1 by default (a warning shows when another address would open
  it to the network). Busy ports and refused destinations are explained on the rule.
- **Files page** (sidebar): two folders side by side, each on **this PC** or a
  server (an open session, or a saved host it connects to without leaving the page).
  Copy with the arrow buttons or by dragging between the sides: upload, download
  straight into the folder shown, or **server to server** (streamed through the app,
  nothing written to this PC). Ctrl+click and Shift+click select several. Windows
  Explorer files can be dropped on a server side.
- **Edit remote files on this PC**: double-click a file (or right-click → *Edit on
  this PC*) in the Files panel or page. It opens in the app Windows uses for it
  (Notepad if none), and every save is uploaded back. If the file changed on the
  server since it was opened, you are asked before it is replaced. The temporary
  copy is deleted when the session closes or the app quits; files over 50 MB are
  refused (download them instead).
- **Side panel**: beside the terminal, in its colours, with tabs for **Snippets**,
  **History**, **Files** and **Theme**. One button at the top right opens it on the
  tab used last. The Theme tab sets light/dark, letter size and the terminal colour
  scheme for every session: Neutral, One Dark, Dracula, Tokyo Night, Catppuccin
  (Mocha, Latte), GitHub (dark, light), Nord, Gruvbox (dark, light), Monokai and
  Solarized (dark, light). The same schemes are in Settings.
- **Command history**: `Ctrl+Shift+H` or the History tab of the side panel opens, next to the
  terminal, the commands run on the active session's host (per saved host, or
  per user@address:port for quick connections), newest first. Search it;
  double-click a command to type it into the terminal without Enter, ▶ to run it, or save it
  as a snippet. Commands are read from the screen when Enter is pressed, so Tab
  completion and ↑ recall are saved as actually run. Not saved: anything typed
  at prompts that do not echo (passwords), full-screen programs (vim, htop),
  and commands that start with a space. Stored encrypted (last 1000 per host);
  without Windows encryption it is kept only until the app closes. It can be
  turned off in Settings → Connection.
  The same list includes the server shell's own history (what ↑ walks through
  there): when a session connects, the end of `~/.bash_history`, `~/.zsh_history`
  or fish's history is read once in the background over SFTP, and the commands
  not seen before are added (marked *server*). A command you remove or clear is
  not imported again. Bash writes its file when a shell exits, so commands from
  other sessions appear on the next connection.
- **Suggestions while typing**: at a prompt, typing 2+ characters lists matching
  snippets and commands from the host history (the text can be anywhere: `migrate` finds
  `php artisan migrate --force`). When the word being typed is a path (`cd `,
  `ls`, `cat`, `vim`… or anything with a `/`), the server's folders and files are
  listed first, read over SFTP from the folder shown in the prompt; choosing a folder
  lists what is inside it next, like Tab. `cd` lists only folders. Tab is left to the shell (↑ recall works when
  the list is hidden): while the list is shown, **↑/↓** choose and **Enter** puts the
  chosen command on the line (Enter again runs it); **→** at the end of the line
  takes the first; **Esc** hides the list for that line; or click one. Nothing is
  chosen until you press an arrow, so Enter alone runs exactly what you typed. Can be turned off in Settings.
- **Snippets**: a page of its own (sidebar), like the key vault; new and edited
  snippets open in a centred dialog. Clicking a snippet types it into the active
  session without pressing Enter; **Run** sends it and presses Enter; both go
  back to that terminal. One-line snippets are also suggested while typing
  (matched by name or command, listed before history).
- **Command palette**: `Ctrl+Shift+P` finds hosts, open tabs, snippets and
  actions. Enter chooses; Shift+Enter runs a snippet.
- **Copy and paste**: `Ctrl+Shift+C` / `Ctrl+Shift+V`, or right-click (copies
  the selection if there is one, otherwise pastes). `Ctrl+C` also copies when
  text is selected. Pasting several lines asks first and shows what will be
  pasted.
- **Click to move the cursor**: click in the command you are typing, or in the
  text of a full-screen editor (nano, vim), and the cursor goes there. Clicks on
  earlier output do nothing; programs that use the mouse get the click.
- **Instant typing**: on slow connections the keys you type show at once, before
  the server echoes them, and are corrected if the server answers something else.
  Passwords are never shown this way.
- **Reconnect**: if a connection drops, the terminal text stays and a bar
  offers to reconnect. The app retries by itself with backoff (1, 2, 4, 8,
  16 s, 5 attempts) and you can cancel. It never retries after an
  authentication failure or a host key problem. Reconnecting opens a **new
  shell**; programs that were running are not restored.

### Keyboard shortcuts

The app only uses `Ctrl+Shift` combinations (and `Ctrl+Tab`), so shell keys such
as `Ctrl+W`, `Ctrl+K`, `Ctrl+R` and `Ctrl+V` always reach the server. So does
`Ctrl+C`, unless text is selected: then it copies.

| Keys | Action |
| --- | --- |
| Ctrl+Shift+P | Command palette |
| Ctrl+Shift+T | New tab (focuses quick connect) |
| Ctrl+Shift+W | Close tab |
| Ctrl+Tab / Ctrl+Shift+Tab | Next / previous tab |
| Ctrl+Shift+D / Ctrl+Shift+E | Split right / down |
| Ctrl+Shift+S | Split with another host |
| Ctrl+Shift+M | Maximise the pane / show all |
| Ctrl+Shift+F | Search in the terminal |
| Ctrl+Shift+B | Files (SFTP) panel |
| Ctrl+Shift+H | Command history panel |
| Ctrl+C with text selected | Copy (otherwise interrupts, as usual) |
| Ctrl+Shift+C / Ctrl+Shift+V | Copy / paste (also Shift+Insert to paste) |

### Try it without a server

```powershell
npm run test-server
```

Starts a small demo SSH server on `127.0.0.1:2222`. Log in with `demo` /
`demo` (password) or `twofa` / `demo` + code `123456` (2FA). It is not a real
shell: it understands `help`, `ls`, `size`, `colors`, `utf8`, `seq N`,
`clear`, `edit` (a tiny full-screen editor) and `exit`, and its SFTP folder is a temporary directory on your PC.

## Where data is stored

Everything lives in `%APPDATA%\My Connection\` (Settings → About shows the exact
path):

| File | Contents |
| --- | --- |
| `config.json` | Hosts, key vault entries (name, path, type, fingerprint), snippets and settings. No secrets. |
| `commands.json` | Command history per host, each list encrypted with `safeStorage`. |
| `history.json` | Connection history (where and how, never passwords), last 50. |
| `known_hosts.json` | Host key fingerprints you accepted (SHA256). |
| `secrets.json` | Saved passwords and key passphrases (per host, or per vault key), encrypted with Electron `safeStorage` (Windows DPAPI, tied to your Windows account). |
| `*.bak` | The previous version of each file. |

Files are written atomically (temporary file, flush, rename) and the previous
version is kept as `.bak`; if a file is damaged the backup is loaded. The
installer does not delete this folder when you uninstall.

## Security

- Electron windows run with `contextIsolation`, `sandbox`, no
  `nodeIntegration`, a strict Content Security Policy, and no remote content:
  every request that is not part of the app is blocked. Navigation and new
  windows are blocked; only `http`/`https` links open, in your browser.
- The renderer gets a small typed API from the preload script. It never sees
  `ipcRenderer`. Main validates every IPC payload (types, ranges, unknown keys
  rejected) and only accepts messages from the app's own window.
- Passwords and passphrases are only saved if Windows encryption is available;
  otherwise you are asked on each connection. They never go back to the
  renderer: it only knows whether one is saved. For keys, only the file path is
  stored, never the key.
- Host keys are checked on every connection. The first time, you see the
  SHA256 fingerprint and decide. If a known key **changes**, the connection is
  blocked and both fingerprints are shown. Nothing is ever accepted
  automatically. To accept a legitimate change, remove the old entry in
  Settings → Known hosts and connect again.
- Passwords, keys and terminal content are never logged.

## Known limitations

- Command history reads the prompt from the screen. Commands typed ahead of a
  prompt that just changed (for example right after `cd`) may be missed, and a
  shell with an unusual prompt (not ending in `$ `, `# `, `> ` or `% `) is only
  recorded when you wait for the prompt before typing.

- No port forwarding, jump hosts, cloud sync, accounts or telemetry (out of
  scope for v1).
- Private keys: OpenSSH, PEM and PuTTY `.ppk` version 2 are supported. `.ppk`
  version 3 is not: convert it in PuTTYgen (*Conversions → Export OpenSSH
  key*). The error message explains this.
- SSH agent: the app uses `SSH_AUTH_SOCK`, then the Windows OpenSSH agent
  pipe, then Pageant. If none is running, the agent step is skipped.
- Each split pane opens its own SSH connection (and asks for the password again
  unless it is saved).
- If more panes are open than the GPU allows WebGL contexts for (about 16),
  the extra terminals use the slower DOM renderer automatically.
- The builds are not code-signed, and there is no auto-update.
- ssh2's optional native crypto addon is not built; the pure JavaScript
  implementation is used, which is slower on very large SFTP transfers.

## Project layout

```
src/
  shared/    types, IPC schemas and validators, quick-connect and ssh-config parsers,
             host-key decisions, error mapping (no Electron imports)
  main/      app and window, security, IPC handlers, storage, SSH sessions, SFTP
  preload/   the typed window.api bridge
  renderer/  React UI: components, Zustand stores, i18n (pt-PT, en), xterm registry
tests/       unit tests and the ssh2 Server integration test
scripts/     icon generator, demo SSH server, Playwright end-to-end script
```
