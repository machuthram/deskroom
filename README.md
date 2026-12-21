# Deskroom

Your server as a desktop in the browser. On a computer you get windows, a menu bar and a Dock. On a phone you get a home screen with full-screen apps. The files you see are the real files on your server.

- **Files**: browse, open, rename, copy, move, upload by drag and drop, and delete to a Trash you can restore from. A folder with 10,000 files opens in under half a second.
- **Search**: finds files by name across all your drives.
- **Terminal**: your login shell. On a phone it adds a row of extra keys: Esc, Tab, Ctrl, Alt, Shift, arrows, Home/End and Page Up/Down.
- **Notes**: Markdown notes and to-dos, saved as plain `.md` files, with drawings.
- **Text Editor** and **Viewer** for text, pictures, video, audio and PDF.
- **Docker**: see, start, stop and read the logs of your containers (if your server runs Docker).
- **Your own services**: list them in `server-apps.json` and they show up as apps.

No build step and no dependencies. Just Node.js and Python, which most servers already have.

## Run it with Docker

```sh
docker run -d --name deskroom --restart unless-stopped \
  --user "$(id -u):$(id -g)" \
  -p 127.0.0.1:8080:8080 \
  -v deskroom-config:/config \
  -v "$HOME":/data \
  ghcr.io/machuthram/deskroom
docker exec deskroom cat /config/.config/deskroom/password
```

Open `http://127.0.0.1:8080` and sign in with any user name and that password.

- `-v "$HOME":/data` is the folder you see. Mount any folder you like there. `--user` makes Deskroom open and save files as you.
- More drives: mount more folders and list them, for example `-e DESKROOM_DRIVES="C:Home:/data,D:Media:/media" -v /srv/media:/media`.
- **The terminal is a shell inside the container**, not on your server. For a shell on the server itself, run Deskroom without Docker (below).
- The Docker app needs Docker's socket: add `-v /var/run/docker.sock:/var/run/docker.sock --group-add "$(stat -c %g /var/run/docker.sock)"`. This lets Deskroom start and stop your containers, so only do it if you want that.
- Your own links: `-v /path/to/server-apps.json:/app/server-apps.json:ro`.
- The image is small and has no ffmpeg, so big pictures show without previews.

Update with `docker pull ghcr.io/machuthram/deskroom`, then remove and start the container again. Your password stays in the `deskroom-config` volume.

## Run it without Docker

You need Node.js 22 or newer and Python 3. ffmpeg is optional: with it, big pictures and videos get small previews.

```sh
git clone https://github.com/machuthram/deskroom && cd deskroom
node server.js
```

The first start makes a password and tells you where it saved it (`~/.config/deskroom/password`, readable only by you). Open `http://127.0.0.1:8080` and sign in with any user name and that password.

## Settings

Set them as environment variables:

| Variable | Default | What it does |
|---|---|---|
| `DESKROOM_DRIVES` | `C:System:<your home folder>` | The folders shown as drives, as `letter:label:path`, separated by commas. Example: `C:Home:/home/me,D:Data:/srv/data` |
| `DESKROOM_PASSWORD` | made on first start | Your password. Leave it unset to use the saved one. |
| `DESKROOM_DESKTOP` | `/C/Desktop` | The folder the desktop shows |
| `HOST` / `PORT` | `127.0.0.1` / `8080` | Where it listens |
| `DOCKER_SOCK` | `/var/run/docker.sock` | Docker's socket. The user running Deskroom must be in the `docker` group. |

Notes live in `Notes` on drive D: (or on the first drive if there is no D:).

## Reach it from your phone

Deskroom listens only on your own machine by default. **It gives a full shell on your server, so never put it on the open internet without HTTPS and a strong password.** Easy ways to reach it:

- **Tailscale**: `tailscale serve --bg --https=8443 http://127.0.0.1:8080`, then open `https://<your machine>.<your tailnet>.ts.net:8443` on any of your devices.
- **A reverse proxy you already use** (Caddy, nginx) with HTTPS in front of `127.0.0.1:8080`.

On a phone, use "Add to Home Screen" to open it full screen like an app.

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

## Check it

```sh
node test.js
```

The self-test runs the server against a throwaway folder, never your real files.

## Layout

The layout follows the device, not the window size. Phones get the phone layout. Computers and tablets get the desktop. You can choose one yourself in Settings → Appearance → Layout.

## Licence

MIT. The bundled xterm.js is MIT too (see `public/vendor/LICENSE`).
