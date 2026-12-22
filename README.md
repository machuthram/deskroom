# Deskroom

Your server as a desktop in the browser. On a computer you get windows, a menu bar and a Dock. On a phone you get a home screen with full-screen apps. The files you see are the real files on your server.

- **Files**: browse, open, rename, copy, move, upload by drag and drop, and delete to a Trash you can restore from. A folder with 10,000 files opens in under half a second.
- **Search**: finds files by name across all your drives.
- **Terminal**: your login shell. On a phone it adds a row of extra keys: Esc, Tab, Ctrl, Alt, Shift, arrows, Home/End and Page Up/Down.
- **Notes**: Markdown notes and to-dos, saved as plain `.md` files, with drawings.
- **Text Editor** and **Viewer** for text, pictures, video, audio and PDF.
- **Docker**: see your containers, their logs and their stats. Starting and stopping them is something you turn on.
- **Your own services**: list them in `server-apps.json` and they show up as apps.

No build step and no dependencies. Just Node.js and Python, which most servers already have.

It starts locked down: it shows your files but doesn't change them, has no terminal and no Docker app, asks for a code from an authenticator app, and answers only this machine and private networks. You open up what you need ([Modes](#modes)). Whoever signs in can then do what you allowed, so read [Security](#security) before you make it reachable from other devices.

## Run it with Docker

```sh
mkdir -p ~/Deskroom
docker run -d --name deskroom --restart unless-stopped \
  --user "$(id -u):$(id -g)" --memory 256m --cpus 1 --pids-limit 256 \
  -p 127.0.0.1:8080:8080 \
  -v deskroom-config:/config \
  -v "$HOME/Deskroom":/data \
  ghcr.io/machuthram/deskroom
docker exec deskroom cat /config/.config/deskroom/password /config/.config/deskroom/2fa
```

The first line it prints is your password. The second is a key: add it to an authenticator app (Aegis, 2FAS, Google Authenticator, 1Password and others). Then open `http://127.0.0.1:8080` and sign in with the password and the app's 6-digit code.

- It starts in **safe mode**: you can look at your files but not change them, and there is no terminal and no Docker app. Add `-e DESKROOM_MODE=standard` to change files and get a terminal. See [Modes](#modes).
- `-v "$HOME/Deskroom":/data` is the folder you see. Mount the folders you work in, not your whole home: it holds keys and passwords (`~/.ssh`, `~/.config`). `--user` makes Deskroom open and save files as you. Mount a folder with `:ro` to keep it from changing in every mode.
- More drives: mount more folders and list them, for example `-e DESKROOM_DRIVES="C:Files:/data,D:Media:/media:ro" -v /srv/media:/media:ro`.
- **The terminal is a shell inside the container**, not on your server. For a shell on the server itself, run Deskroom without Docker (below).
- The Docker app needs to reach Docker. Give it [a read-only socket proxy](#docker) rather than Docker's socket itself.
- Your own links: `-v /path/to/server-apps.json:/app/server-apps.json:ro`.
- The image is small and has no ffmpeg, so big pictures show without previews. It has a health check, so `docker ps` shows whether Deskroom answers.

Update with `docker pull ghcr.io/machuthram/deskroom`, then remove and start the container again. The image is rebuilt every week, so security fixes in its base reach you without waiting for a new Deskroom version. To stay on one version, use its tag, such as `ghcr.io/machuthram/deskroom:0.3.0`; to go back, start the tag you had before. Your password, your two-factor key and your signed-in devices stay in the `deskroom-config` volume. It needs no backup: without it, Deskroom makes a new password and key on the next start.

## Run it without Docker

You need Node.js 22 or newer and Python 3. ffmpeg is optional: with it, big pictures and videos get small previews.

```sh
git clone https://github.com/machuthram/deskroom && cd deskroom
node server.js
```

The first start makes a password and a two-factor key and tells you where it saved them (`~/.config/deskroom/password` and `~/.config/deskroom/2fa`, readable only by you). Add the key to your authenticator app, open `http://127.0.0.1:8080` and sign in. Deskroom shows the folder `~/Deskroom`, in safe mode: `DESKROOM_MODE=standard node server.js` lets you change files and opens a terminal.

## Settings

Set them as environment variables:

| Variable | Default | What it does |
|---|---|---|
| `DESKROOM_MODE` | `safe` | `safe`, `standard` or `admin`: what Deskroom may do. See [Modes](#modes). The four settings after the password change one part of a mode each. |
| `DESKROOM_DRIVES` | `C:Files:~/Deskroom` | The folders shown as drives, as `letter:label:path`, separated by commas. Add `:ro` to make one read-only. Example: `C:Documents:/home/me/Documents,D:Photos:/srv/photos:ro`. Without it, Deskroom makes the folder `~/Deskroom` and shows only that. |
| `DESKROOM_PASSWORD` | made on first start | Your password, at least 12 characters. Leave it unset to use the saved one. |
| `DESKROOM_READONLY` | from the mode | `1` makes every drive read-only: nothing can be changed, moved or deleted. `0` lets you change files in safe mode. |
| `DESKROOM_TERMINAL` | from the mode | `on` or `off`. Off removes the terminal: the app, its menu items and the server side of it. |
| `DESKROOM_MAX_TERMINALS` | from the mode | How many terminals can be open at once |
| `DESKROOM_DOCKER` | from the mode | `read`: see containers, their settings, logs and stats, but change nothing; the values of their environment variables stay hidden. `full`: also start, stop and restart, see those values, and open shells in containers (where the `docker` command is installed). `off`: no Docker app. |
| `DESKROOM_2FA` | on | Asks for a 6-digit code from an authenticator app as well as the password. `0` turns it off. See [Two-factor sign-in](#two-factor-sign-in). |
| `DESKROOM_ALLOW` | private networks | The only addresses that may connect, as IPs or ranges separated by commas, or `any`. The default lets in this machine and private networks: `127.0.0.0/8`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `100.64.0.0/10` (Tailscale), `169.254.0.0/16`, `::1`, `fc00::/7` (Tailscale too) and `fe80::/10`. Everyone else gets an empty page. |
| `DOCKER_HOST` / `DOCKER_SOCK` | `/var/run/docker.sock` | How Deskroom reaches Docker: `DOCKER_HOST=tcp://docker-proxy:2375` for a socket proxy, or the path of Docker's socket |
| `DESKROOM_DESKTOP` | `/C/Desktop` | The folder the desktop shows |
| `HOST` / `PORT` | `127.0.0.1` / `8080` | Where it listens |

Settings → Sign-in & Security shows which of these are on.

### Modes

| | `safe` (the default) | `standard` | `admin` |
|---|---|---|---|
| Files | look | look and change | look and change |
| Terminal | off | 1 at a time | 4 at a time |
| Docker app | off | off | start, stop, and shells in containers |

Every mode asks for a two-factor code and lets in only private networks, unless you change that with `DESKROOM_2FA` and `DESKROOM_ALLOW`. Start in safe mode and move up when you need to: standard to work on your files, admin to look after the server from Deskroom.

Notes live in `Notes` on drive D: (or on the first drive if there is no D:).

## Reach it from your phone

Deskroom listens only on your own machine by default. Reach it through something private:

- **Tailscale**: `tailscale serve --bg --https=8443 http://127.0.0.1:8080`, then open `https://<your machine>.<your tailnet>.ts.net:8443` on any of your devices.
- **A VPN** such as WireGuard, or **a reverse proxy you already use** (Caddy, nginx) with HTTPS in front of `127.0.0.1:8080`.

On Android, use the app below. On an iPhone, use "Add to Home Screen" in Safari to open it full screen like an app: Apple only allows apps from its App Store.

### The Android app

Each [release](https://github.com/machuthram/deskroom/releases/latest) has the Deskroom app for Android (`Deskroom_<version>_android.apk`). Open it on your phone, and allow installs from your browser when Android asks.

- The first time, it asks for your Deskroom's address: the one you open in a browser, such as `https://<your machine>.<your tailnet>.ts.net:8443`.
- Back closes windows and goes back inside Deskroom. On Deskroom's home screen, it asks whether to close the app or change the address.
- Files you download go to the phone's Downloads folder. Other websites open in your browser.
- It's only a window onto your Deskroom: the server still decides who gets in, and the app keeps nothing but the address. Use an `https://` address if you can: over `http://`, others on the same network can read what you send.
- It doesn't open servers with a self-signed certificate. Tailscale, or a reverse proxy with a certificate from Let's Encrypt, gives one it opens.

`android/build.sh` builds it yourself; the top of the file says what it needs.

## Security

Deskroom is made for one person: you. Whoever signs in can do what the account running Deskroom can do with the drives you gave it and the [mode](#modes) you chose: read files, and in standard or admin mode change and delete them and use a shell. Treat its password like your server's own.

What guards the way in:

- Only this machine and private networks can connect, unless you change `DESKROOM_ALLOW`.
- A sign-in page. The password must be at least 12 characters; the one Deskroom makes has 20 random ones.
- Two-factor sign-in with codes from an authenticator app, unless you turn it off. Turning it on signs out the browsers that signed in without a code.
- Wrong guesses are slowed down. 5 from one address lock that address out for 15 minutes. 30 within 15 minutes, from anywhere, lock every new sign-in for up to 15 minutes. Browsers that signed in before carry a device cookie and aren't locked out by others' guesses: they get 5 wrong tries of their own, then count as strangers again. Devices already signed in keep working, and restarting Deskroom doesn't lift a lock.
- Sessions live in a cookie that scripts can't read (`HttpOnly`, `SameSite=Lax`, and `Secure` over HTTPS). They end after 7 days without use or 30 days in all. The server keeps only a hash of each one, so its sessions file can't be used to sign in.
- **Sign Out Everywhere** (Settings → Sign-in & Security) signs out every browser, closes every open terminal and forgets which browsers signed in before.
- **Activity lines.** Deskroom writes a line of JSON to its log for each sign-in (right or wrong), each change made through it (saving, renaming, moving, deleting, Docker actions, signing out) and each terminal opened, with the time and the address. Read them with `journalctl -u deskroom` or `docker logs deskroom`. Opening and reading files isn't logged.
- The file manager never opens Deskroom's own settings folder (`~/.config/deskroom`, with the password, the two-factor key and the sign-ins), and won't move, copy or delete a folder that holds it. So someone who got hold of a signed-in browser can't take the password or the key from there, and Sign Out Everywhere still shuts them out. (A shell can still read them: turn the terminal off if that matters.)
- Pages run only Deskroom's own scripts (a strict Content Security Policy), can't be shown inside other sites, and refuse requests made by other sites.

The risks, and what to do about each:

**The internet.** Keep Deskroom off it if you can: use Tailscale or a VPN. Deskroom turns away addresses outside private networks unless you set `DESKROOM_ALLOW` to your own addresses, or to `any`. If you must open it, put it behind HTTPS and keep two-factor sign-in on. Deskroom warns at start-up when it listens beyond this machine with `DESKROOM_ALLOW=any` or without two-factor sign-in. Behind a reverse proxy, Deskroom sees the proxy's address instead of the visitor's, so every visitor looks private: filter addresses in the proxy, and know that the per-address lockout then counts everyone together. Anyone who can reach the sign-in page can lock out new browsers by guessing wrong; browsers that signed in before, and devices already signed in, keep working.

**The terminal.** It is a real shell, off in safe mode. Leave it off (`DESKROOM_TERMINAL=off`) if you don't need it. In Docker it is a shell inside the container. The service file below keeps everything started from Deskroom from gaining more rights, so `sudo` doesn't work there. If your user is in the `docker` group, a shell can control Docker whatever `DESKROOM_DOCKER` says. If the server runs out of memory, the programs started from the terminal are stopped first, before Deskroom and your other services.

<a id="docker"></a>**Docker.** Docker's socket gives full control of the host. The Docker app is off unless you turn it on: `DESKROOM_DOCKER=read` to look, or admin mode to start and stop containers. Even a view-only app could be misused through a socket mounted into Deskroom if Deskroom itself were broken into, so put a read-only socket proxy in between:

```yaml
# docker-compose.yml
services:
  deskroom:
    image: ghcr.io/machuthram/deskroom
    user: "1000:1000"   # your `id -u`:`id -g`
    mem_limit: 256m
    cpus: 1
    pids_limit: 256
    ports: ["127.0.0.1:8080:8080"]
    environment:
      DOCKER_HOST: tcp://docker-proxy:2375
      DESKROOM_DOCKER: read
    volumes:
      - deskroom-config:/config
      - /home/me/Deskroom:/data
    restart: unless-stopped
  docker-proxy:         # lets through only the reads Deskroom needs; every change (POST) stays blocked
    image: tecnativa/docker-socket-proxy
    environment: { CONTAINERS: 1, IMAGES: 1, INFO: 1, NETWORKS: 1, SYSTEM: 1 }
    volumes: ["/var/run/docker.sock:/var/run/docker.sock"]
    restart: unless-stopped
volumes:
  deskroom-config:
```

The proxy publishes no port, so only Deskroom can reach it. Container settings can still be read through it, so someone who took over Deskroom could see passwords kept there. Starting and stopping (`DESKROOM_DOCKER=full`) needs `POST: 1` on the proxy (and `EXEC: 1` for shells in containers), which also allows creating containers: as much power as the socket itself.

**Your home folder.** It holds the keys to everything else: SSH keys, saved passwords, and settings that run programs when you log in. Someone who could change those through Deskroom could take over your account even with the terminal off. So Deskroom shows `~/Deskroom` unless you choose folders, and the examples here never give it your whole home.

**Deleting files.** Deleting moves things to a Trash on the same drive. Only emptying the Trash, or deleting inside it, is final. Safe mode changes nothing; in the other modes, make folders you only want to look at read-only drives (`:ro`). Deskroom is not a backup: keep real backups (restic, Borg, or your provider's snapshots) of anything you can't lose.

**A full disk, or a busy server.** Deskroom refuses an upload that would leave less than 1 GB free on its drive, so a big upload can't stop your other services from writing. The service file and the Docker commands here give Deskroom, and everything started from its terminal, one CPU core, 256 processes and threads, and a memory limit, so a runaway program can't take the server down.

**If you think someone else got in.** Use Sign Out Everywhere. Change the password: set a new `DESKROOM_PASSWORD`, or delete `~/.config/deskroom/password` and restart to get a new one. Read the activity lines in the log to see what was changed and from where. Then check what a shell could have left behind, such as `~/.ssh/authorized_keys` and `crontab -l`.

**How sure can you be?** Deskroom is young and written by one person. It is checked by its own tests, by automatic code scanning (CodeQL) and by its author's security review, but nobody independent has audited it. Report problems as described in [SECURITY.md](SECURITY.md).

### A setup to work in

```sh
DESKROOM_MODE=standard \
DESKROOM_DRIVES="C:Documents:/home/me/Documents,D:Photos:/srv/photos:ro" \
DESKROOM_ALLOW="127.0.0.1,100.64.0.0/10" \
node server.js
```

Documents can be changed and photos only looked at, there is one terminal and no Docker app, sign-in needs a two-factor code, and only this machine and Tailscale may connect.

### Two-factor sign-in

It is on unless you start Deskroom with `DESKROOM_2FA=0`. The first start writes a key to `~/.config/deskroom/2fa` (in Docker: `/config/.config/deskroom/2fa`), readable only by you. Its first line is the key to type into an authenticator app (Aegis, 2FAS, Google Authenticator, 1Password and others). Its second line is an `otpauth://` link you can show as a QR code with `qrencode -t ansiutf8 "$(sed -n 2p ~/.config/deskroom/2fa)"`. From then on the sign-in page asks for the 6-digit code too, and each code works once. To start over with a new key, delete the file and restart.

## Memory

Node.js sizes its memory to what it is given. Measured on a 64-bit ARM server with Node 24, opening a folder of 10,000 files 80 times:

- With 1 GB (a small server, or a 1 GB limit): about 60 MB idle, then 123 MB, and no more after the 20th folder.
- With the service file's `MemoryMax=512M`: 92 MB.
- The Docker image with `--memory 256m`: never above 75 MB.
- With no limit on a server with lots of memory, Node.js tidies up less eagerly: about 220 MB.

Big files stream through and are never held in memory: with no limit, uploading and then downloading a 1 GB file took Deskroom from 67 MB to 102 MB. When nobody uses it, Deskroom does nothing in the background, and a search reads only names and stops after about a second.

Each open terminal adds about 15 MB, plus whatever you run in it. At most `DESKROOM_MAX_TERMINALS` terminals can be open at once, and at most 3 previews are made at a time. On a shared server, give Deskroom limits: `--memory 256m --cpus 1 --pids-limit 256` for Docker, as above, or `MemoryMax=`, `CPUQuota=` and `TasksMax=` in the service file, which also cover programs started from its terminal.

## Add your own services

Copy `server-apps.example.json` to `server-apps.json` and list your services:

```json
[
  { "id": "photos", "name": "Photos", "icon": "📷", "url": "https://photos.example.com" },
  { "id": "music", "name": "Music", "icon": "🎵", "url": "https://music.example.com", "tab": true }
]
```

Each one appears in Apps, on the phone home screen and in the Dock (right-click → Keep in Dock). They open in a window. Some sites refuse to be shown inside another page: for those, set `"tab": true` to open them in a browser tab, or use the ↗ button in the window.

You can also drop a web shortcut (`.url` file) on the desktop.

## Run it as a service

Edit the paths and the user in `deskroom.service`. It starts Deskroom in safe mode; remove the `#` before `DESKROOM_MODE=standard` there to work in it. Then:

```sh
sudo cp deskroom.service /etc/systemd/system/
sudo systemctl enable --now deskroom
```

The file caps memory, CPU and processes, and keeps Deskroom, and everything started from its terminal, from gaining more rights. That means `sudo` doesn't work in its terminal: remove `NoNewPrivileges=yes` if you need it.

## Check it

```sh
node test.js
```

The self-test runs the server against throwaway folders, never your real files. It covers the files API, sign-in, lockout, device cookies, two-factor codes, the modes and what a first start does, read-only drives, the Docker and terminal switches, the allow-list and the activity lines. GitHub runs it on every change, together with CodeQL code scanning, and Dependabot proposes updates for the actions that build the image.

## What Deskroom won't do

Some things a bigger product would have, and why Deskroom leaves them out:

- **Accounts for several people, with roles.** Deskroom is for one person. For someone else, run a second Deskroom as their own system user, with their own folders.
- **A separate user or container just for the terminal.** Run Deskroom itself as a user that has only what it needs, or in Docker, where the terminal is already inside the container.
- **A record of what is typed in the terminal.** A shell can always hide what it does, so such a record would promise more than it keeps. If that matters, keep the terminal off.
- **Closing terminals that sit idle.** Long jobs would die with them. Closing the window ends its shell, and Sign Out Everywhere ends them all.
- **Size limits for uploads, and rules for file types.** Deskroom keeps 1 GB free on each drive instead, and the types of your files are yours to choose.
- **Messages when someone signs in.** Deskroom has no way to reach you without an outside service. Its activity lines are in your log, and your log tool can alert on them.
- **Scanning the image for known holes.** The image is rebuilt every week on the latest Node.js and Alpine, so their fixes reach you without waiting for a scan, and CodeQL checks Deskroom's own code on every change.

## Layout

The layout follows the device, not the window size. Phones get the phone layout. Computers and tablets get the desktop. You can choose one yourself in Settings → Appearance → Layout.

## Licence

MIT. The bundled xterm.js is MIT too (see `public/vendor/LICENSE`).
