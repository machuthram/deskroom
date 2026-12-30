# Changes

## 0.3.2 (2026-12-31)

Fixed:

- **Windows can be resized with the pointer**: pull any edge or corner. The styles for this were missing.
- The three buttons of a window have their colours, and show their signs when you point at them.
- Settings → Wallpaper shows a picture of each wallpaper.
- `node test.js` passes on computers whose login shell is zsh.

## 0.3.1 (2026-12-21)

Deskroom has an app for Android.

New:

- **The Deskroom app for Android**, added to each release from now on as `Deskroom_<version>_android.apk`. It opens your Deskroom full screen, and the phone's Back key closes windows and goes back inside it. The first time, it asks for your Deskroom's address; it keeps nothing else. See [The Android app](README.md#the-android-app).

Deskroom itself is unchanged: the 0.3.1 Docker image runs the same Deskroom as 0.3.0.

## 0.3.0 (2026-12-21)

Deskroom now starts locked down, and you open up what you need. Answers a third review, which asked for safe defaults.

Changes you need to know about:

- **It starts in safe mode.** Files can be looked at but not changed, and there is no terminal and no Docker app. `DESKROOM_MODE=standard` lets you change files and gives you one terminal. `DESKROOM_MODE=admin` gives four terminals and a Docker app that starts and stops containers. `DESKROOM_READONLY`, `DESKROOM_TERMINAL`, `DESKROOM_MAX_TERMINALS` and `DESKROOM_DOCKER` still work, and each changes one part of a mode.
- **Two-factor sign-in is on.** The first start writes a key to `~/.config/deskroom/2fa` (in Docker: `/config/.config/deskroom/2fa`): add it to your authenticator app. Browsers that signed in without a code are signed out. `DESKROOM_2FA=0` turns it off.
- **Only this machine and private networks can connect**: your home or office network, Docker's networks and Tailscale. Everyone else gets an empty page. Set `DESKROOM_ALLOW` to your own list, or to `any`.
- **Without `DESKROOM_DRIVES`, Deskroom shows the folder `~/Deskroom`**, which it makes, instead of your whole home. The service file no longer makes your home a drive, and the Docker examples mount `~/Deskroom`.

To get 0.2's behaviour back, set `DESKROOM_MODE=admin DESKROOM_DOCKER=read DESKROOM_2FA=0 DESKROOM_ALLOW=any`, and `DESKROOM_DRIVES=C:Home:$HOME` when you run it without Docker.

New:

- Browsers that signed in before can't be locked out by others' wrong guesses: each gets 5 wrong tries of its own. Sign Out Everywhere forgets them.
- Activity lines in Deskroom's log for each sign-in, each change made through it, each terminal and each Docker action.
- The Docker image has a health check.
- The service file and the Docker examples also limit CPU and the number of processes.
- Settings → Sign-in & Security shows the mode and who can connect, and the sign-in page says where the two-factor key is.

Fixed:

- Deskroom didn't start when every drive was read-only (`DESKROOM_READONLY=1`) and one of them was also marked `:ro`.

## 0.2.2 (2026-12-21)

Answers a second review of Deskroom's risks.

Fixed:

- When Deskroom's settings folder lies inside one of its drives, as with the service file, the file manager could open it. Someone who got hold of a signed-in browser could read the password and the two-factor key there, and stay in after Sign Out Everywhere. The folder is now out of the file manager's reach, and so is moving, copying or deleting a folder that holds it. The Docker image keeps its settings outside the drives and wasn't affected.

Changed:

- Restarting Deskroom no longer lifts a lockout after wrong guesses: it's kept in a file.
- An upload that would leave less than 1 GB free on its drive is refused.
- If the server runs out of memory, programs started from the terminal are stopped first.
- The start-up warning about listening beyond this machine also asks for two-factor sign-in.

## 0.2.1 (2026-12-21)

Small fixes, found by the new code scanning.

Fixed:

- Files and folders with a line break in their name couldn't be opened, changed or deleted.
- Unexpected errors are logged on one line, so a file name in one can't add fake lines to the log.
- The Notes app reads each note through the file it checked, so a note swapped for a link at that moment can't show a file from outside your drives.

## 0.2.0 (2026-12-21)

A security release. It answers a review of Deskroom's risks; [Security in the README](README.md#security) says what each change protects against.

Changes you need to know about:

- **Signing in works differently.** Deskroom has its own sign-in page instead of the browser's password box, and asks for the password only, without a user name. Scripts that used Basic auth must now POST `{"password": "…"}` as JSON to `/api/login` with the header `X-Deskroom: 1`, and keep the cookie it returns.
- **The Docker app is view-only by default.** Set `DESKROOM_DOCKER=full` to start and stop containers from it again.
- **Passwords must be at least 12 characters.** Deskroom doesn't start with a shorter `DESKROOM_PASSWORD`. Passwords it made itself are long enough.

New:

- A sign-in page with lockout after wrong guesses; sessions that end after 7 days without use (30 days at most); Sign Out; and Sign Out Everywhere, which also closes every open terminal.
- Two-factor sign-in with an authenticator app (`DESKROOM_2FA=1`).
- `DESKROOM_TERMINAL=off` and `DESKROOM_MAX_TERMINALS`.
- `DESKROOM_DOCKER=off|read|full`, and `DOCKER_HOST=tcp://…` to reach Docker through a socket proxy.
- Read-only drives (`:ro` in `DESKROOM_DRIVES`) and `DESKROOM_READONLY=1`.
- `DESKROOM_ALLOW`, and a warning at start-up when Deskroom listens beyond your machine without it.
- A strict Content Security Policy and other security headers.
- Settings → Sign-in & Security.
- Weekly image rebuilds, CodeQL code scanning, Dependabot and a security policy ([SECURITY.md](SECURITY.md)).

Changed:

- Opening big folders leaves Deskroom using much less memory: about 150 MB instead of 245 MB after 20 folders of 10,000 files on a server with no memory limit, and 92 MB with the service file's limit.
- The image is built on Node.js 24.

Fixed:

- Opening a terminal on a server without Python 3 crashed Deskroom.
- A terminal closed moments after it opened, or Deskroom stopping at that moment, could leave its shell running.

## 0.1.0

The first public version.
