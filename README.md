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

Whoever signs in can work with your files, and gets a shell unless you turn it off. Read [Security](#security) before you make it reachable from other devices.

## Run it with Docker

```sh
docker run -d --name deskroom --restart unless-stopped \
  --user "$(id -u):$(id -g)" --memory 256m \
  -p 127.0.0.1:8080:8080 \
  -v deskroom-config:/config \
  -v "$HOME":/data \
  ghcr.io/machuthram/deskroom
docker exec deskroom cat /config/.config/deskroom/password
```

Open `http://127.0.0.1:8080` and sign in with that password.

- `-v "$HOME":/data` is the folder you see. Mount any folder you like there. `--user` makes Deskroom open and save files as you. To only look, mount it with `:ro` and add `-e DESKROOM_READONLY=1`.
- More drives: mount more folders and list them, for example `-e DESKROOM_DRIVES="C:Home:/data,D:Media:/media:ro" -v /srv/media:/media:ro`.
- **The terminal is a shell inside the container**, not on your server. For a shell on the server itself, run Deskroom without Docker (below). `-e DESKROOM_TERMINAL=off` removes it.
- The Docker app needs to reach Docker. Give it [a read-only socket proxy](#docker) rather than Docker's socket itself.
- Your own links: `-v /path/to/server-apps.json:/app/server-apps.json:ro`.
- The image is small and has no ffmpeg, so big pictures show without previews.

Update with `docker pull ghcr.io/machuthram/deskroom`, then remove and start the container again. The image is rebuilt every week, so security fixes in its base reach you without waiting for a new Deskroom version. Your password, your two-factor key and your signed-in devices stay in the `deskroom-config` volume.

## Run it without Docker

You need Node.js 22 or newer and Python 3. ffmpeg is optional: with it, big pictures and videos get small previews.

```sh
git clone https://github.com/machuthram/deskroom && cd deskroom
node server.js
```

The first start makes a password and tells you where it saved it (`~/.config/deskroom/password`, readable only by you). Open `http://127.0.0.1:8080` and sign in with that password.

## Settings

Set them as environment variables:

| Variable | Default | What it does |
|---|---|---|
| `DESKROOM_DRIVES` | `C:System:<your home folder>` | The folders shown as drives, as `letter:label:path`, separated by commas. Add `:ro` to make one read-only. Example: `C:Home:/home/me,D:Photos:/srv/photos:ro` |
| `DESKROOM_READONLY` | off | `1` makes every drive read-only: nothing can be changed, moved or deleted |
| `DESKROOM_PASSWORD` | made on first start | Your password, at least 12 characters. Leave it unset to use the saved one. |
| `DESKROOM_2FA` | off | `1` asks for a 6-digit code from an authenticator app too. See [Two-factor sign-in](#two-factor-sign-in). |
| `DESKROOM_TERMINAL` | on | `off` removes the terminal: the app, its menu items and the server side of it |
| `DESKROOM_MAX_TERMINALS` | `4` | How many terminals can be open at once |
| `DESKROOM_DOCKER` | `read` | `read`: see containers, their settings, logs and stats, but change nothing; the values of their environment variables stay hidden. `full`: also start, stop and restart, see those values, and open shells in containers (where the `docker` command is installed). `off`: no Docker app. |
| `DOCKER_HOST` / `DOCKER_SOCK` | `/var/run/docker.sock` | How Deskroom reaches Docker: `DOCKER_HOST=tcp://docker-proxy:2375` for a socket proxy, or the path of Docker's socket |
| `DESKROOM_ALLOW` | anyone | The only addresses that may connect, as IPs or ranges separated by commas. Example: `127.0.0.1,100.64.0.0/10` |
| `DESKROOM_DESKTOP` | `/C/Desktop` | The folder the desktop shows |
| `HOST` / `PORT` | `127.0.0.1` / `8080` | Where it listens |

Settings → Sign-in & Security shows which of these are on.

Notes live in `Notes` on drive D: (or on the first drive if there is no D:).

## Reach it from your phone

Deskroom listens only on your own machine by default. Reach it through something private:

- **Tailscale**: `tailscale serve --bg --https=8443 http://127.0.0.1:8080`, then open `https://<your machine>.<your tailnet>.ts.net:8443` on any of your devices.
- **A VPN** such as WireGuard, or **a reverse proxy you already use** (Caddy, nginx) with HTTPS in front of `127.0.0.1:8080`.

On a phone, use "Add to Home Screen" to open it full screen like an app.

## Security

Deskroom is made for one person: you. Whoever signs in can do what the account running Deskroom can do with the drives you gave it: read, change and delete files, and use a shell if the terminal is on. Treat its password like your server's own.

What guards the way in:

- A sign-in page. The password must be at least 12 characters; the one Deskroom makes has 20 random ones.
- Wrong guesses are slowed down. 5 from one address lock that address out for 15 minutes. 30 within 15 minutes, from anywhere, lock every new sign-in for up to 15 minutes, while devices already signed in keep working. Restarting Deskroom doesn't lift a lock.
- Optional two-factor sign-in with codes from an authenticator app.
- Sessions live in a cookie that scripts can't read (`HttpOnly`, `SameSite=Lax`, and `Secure` over HTTPS). They end after 7 days without use or 30 days in all. The server keeps only a hash of each one, so its sessions file can't be used to sign in.
- **Sign Out Everywhere** (Settings → Sign-in & Security) signs out every browser and closes every open terminal.
- The file manager never opens Deskroom's own settings folder (`~/.config/deskroom`, with the password, the two-factor key and the sign-ins), and won't move, copy or delete a folder that holds it. So someone who got hold of a signed-in browser can't take the password or the key from there, and Sign Out Everywhere still shuts them out. (A shell can still read them: turn the terminal off if that matters.)
- Pages run only Deskroom's own scripts (a strict Content Security Policy), can't be shown inside other sites, and refuse requests made by other sites.

The risks, and what to do about each:

**The internet.** Keep Deskroom off it if you can: use Tailscale or a VPN. If you must open it, put it behind HTTPS, turn on two-factor sign-in, and limit who can connect with `DESKROOM_ALLOW`. Deskroom warns at start-up when it listens beyond this machine without an allow-list or two-factor sign-in. Behind a reverse proxy, Deskroom sees the proxy's address instead of the visitor's: filter addresses in the proxy, and know that the per-address lockout then counts everyone together. Anyone who can reach the sign-in page can keep new sign-ins locked by guessing wrong; devices already signed in keep working.

**The terminal.** It is a real shell. Turn it off with `DESKROOM_TERMINAL=off` if you don't need it. In Docker it is a shell inside the container. The service file below keeps everything started from Deskroom from gaining more rights, so `sudo` doesn't work there. If your user is in the `docker` group, a shell can control Docker whatever `DESKROOM_DOCKER` says. If the server runs out of memory, the programs started from the terminal are stopped first, before Deskroom and your other services.

<a id="docker"></a>**Docker.** Docker's socket gives full control of the host. The Docker app is view-only by default, and `DESKROOM_DOCKER=off` removes it. But a socket mounted into Deskroom could still be misused if Deskroom itself were broken into, so put a read-only socket proxy in between:

```yaml
# docker-compose.yml
services:
  deskroom:
    image: ghcr.io/machuthram/deskroom
    user: "1000:1000"   # your `id -u`:`id -g`
    mem_limit: 256m
    ports: ["127.0.0.1:8080:8080"]
    environment:
      DOCKER_HOST: tcp://docker-proxy:2375
    volumes:
      - deskroom-config:/config
      - /home/me:/data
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

**Deleting files.** Deleting moves things to a Trash on the same drive. Only emptying the Trash, or deleting inside it, is final. Make folders you only want to look at read-only drives (`:ro`), or set `DESKROOM_READONLY=1` for all of them. Deskroom is not a backup: keep real backups (restic, Borg, or your provider's snapshots) of anything you can't lose.

**A full disk.** Deskroom refuses an upload that would leave less than 1 GB free on its drive, so a big upload can't stop your other services from writing.

**If you think someone else got in.** Use Sign Out Everywhere. Change the password: set a new `DESKROOM_PASSWORD`, or delete `~/.config/deskroom/password` and restart to get a new one. Then check what a shell could have left behind, such as `~/.ssh/authorized_keys` and `crontab -l`.

**How sure can you be?** Deskroom is young and written by one person. It is checked by its own tests, by automatic code scanning (CodeQL) and by its author's security review, but nobody independent has audited it. Report problems as described in [SECURITY.md](SECURITY.md).

### A locked-down setup

```sh
DESKROOM_2FA=1 \
DESKROOM_TERMINAL=off \
DESKROOM_DOCKER=off \
DESKROOM_DRIVES="C:Documents:/home/me/Documents,D:Photos:/srv/photos:ro" \
DESKROOM_ALLOW="127.0.0.1,100.64.0.0/10" \
node server.js
```

### Two-factor sign-in

Start Deskroom with `DESKROOM_2FA=1`. The first start writes a key to `~/.config/deskroom/2fa` (in Docker: `/config/.config/deskroom/2fa`), readable only by you. Its first line is the key to type into an authenticator app (Aegis, 2FAS, Google Authenticator, 1Password and others). Its second line is an `otpauth://` link you can show as a QR code with `qrencode -t ansiutf8 "$(sed -n 2p ~/.config/deskroom/2fa)"`. From then on the sign-in page asks for the 6-digit code too, and each code works once. To start over with a new key, delete the file and restart.

## Memory

Node.js sizes its memory to what it is given. Measured on a 64-bit ARM server with Node 24, opening a folder of 10,000 files 80 times:

- With 1 GB (a small server, or a 1 GB limit): about 60 MB idle, then 123 MB, and no more after the 20th folder.
- With the service file's `MemoryMax=512M`: 92 MB.
- The Docker image with `--memory 256m`: never above 75 MB.
- With no limit on a server with lots of memory, Node.js tidies up less eagerly: about 220 MB.

Big files stream through and are never held in memory: with no limit, uploading and then downloading a 1 GB file took Deskroom from 67 MB to 102 MB. When nobody uses it, Deskroom does nothing in the background, and a search reads only names and stops after about a second.

Each open terminal adds about 15 MB, plus whatever you run in it. At most `DESKROOM_MAX_TERMINALS` terminals can be open at once, and at most 3 previews are made at a time. On a shared server, give Deskroom a limit: `--memory 256m` for Docker, or `MemoryMax=` in the service file, which also covers programs started from its terminal.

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

Edit the paths and the user in `deskroom.service`, then:

```sh
sudo cp deskroom.service /etc/systemd/system/
sudo systemctl enable --now deskroom
```

The file caps memory and keeps Deskroom, and everything started from its terminal, from gaining more rights. That means `sudo` doesn't work in its terminal: remove `NoNewPrivileges=yes` if you need it.

## Check it

```sh
node test.js
```

The self-test runs the server against throwaway folders, never your real files. It covers the files API, sign-in, lockout, two-factor codes, read-only drives, the Docker and terminal switches and the allow-list. GitHub runs it on every change, together with CodeQL code scanning, and Dependabot proposes updates for the actions that build the image.

## Layout

The layout follows the device, not the window size. Phones get the phone layout. Computers and tablets get the desktop. You can choose one yourself in Settings → Appearance → Layout.

## Licence

MIT. The bundled xterm.js is MIT too (see `public/vendor/LICENSE`).
