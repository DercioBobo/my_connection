# To do

From the comparison with Termius (December 2026). Top of each list first.

## Next: interface

- [x] Pane headers in splits: host name, folder, maximise, close
- [x] Split with a different host
- [x] Host editor as a side panel, with "Show more" for advanced fields
- [x] Known hosts as its own page in the sidebar (today it is in Settings)
- [x] Group cards with host counts on the home screen
- [x] Server OS logo on host cards, detected when connecting
- [x] Sidebar labels when the window is wide

## Connectivity

- [ ] Jump hosts, with several hops (and import `ProxyJump` from `~/.ssh/config`)
- [x] Port forwarding: local, remote, dynamic (SOCKS), with saved rules
- [ ] SOCKS5/HTTP proxy per host
- [ ] Agent forwarding

## Daily use

- [ ] Startup command and environment variables per host
- [ ] Broadcast typing to several panes
- [ ] Run a snippet on several hosts
- [ ] Snippet variables, e.g. `{{service}}`
- [ ] Nested groups whose settings pass down to their hosts
- [ ] Generate SSH keys
- [ ] Reusable identities (user + password + key)
- [ ] Tags
- [ ] Saved workspaces (tabs and splits)
- [ ] Session logs
- [ ] Local terminal

## SFTP

- [x] Edit a remote file locally, upload on save
- [x] Two-pane view
- [x] Copy between two servers

## Later

- [ ] Import from PuTTY, MobaXterm, SecureCRT, CSV
- [ ] Encrypted export/import, to move to another PC
- [ ] SSH certificates, FIDO2 and Windows Hello keys
- [ ] Custom shortcuts, app lock, auto-update
- [ ] AI: describe a command in plain language
- [ ] Mosh, Telnet, serial

## Not planned

Cloud sync, mobile apps, team vaults, terminal sharing, SSO, cloud provider sync: they need accounts and a backend.
