# Security

## Report a problem privately

Please don't open a public issue for a security problem. On GitHub, open this repository's **Security** tab and choose **Report a vulnerability**. Say what you found, how to make it happen, and what someone could do with it. If that button is missing, open an issue that only asks for a private way to send a report, with no details in it.

Deskroom is looked after by one person in their spare time, so an answer can take a few days.

## Versions that get fixes

Only the newest release and the `latest` image. The image is rebuilt every week, so fixes in its base (Alpine Linux and Node.js) reach it without a new Deskroom version.

## What counts as a security problem

Whoever signs in can do what the account running Deskroom can do (see [Security in the README](README.md#security)). So these are **not** security problems:

- A signed-in user reading, changing or deleting files on the drives Deskroom was given.
- A signed-in user using the terminal, or controlling Docker when `DESKROOM_DOCKER=full`.

These **are**, and reports are welcome:

- Signing in without the password, or without the code when two-factor sign-in is on, or staying signed in after Sign Out Everywhere.
- Getting past `DESKROOM_ALLOW`.
- Reading or changing files outside the drives, or changing anything on a read-only drive.
- Getting a shell while the terminal is off, or changing containers or seeing their environment values while the Docker app is view-only or off.
- Attacks through another website or through a file's contents: cross-site request forgery, cross-site scripting, clickjacking.
- Crashing or hanging Deskroom without signing in.
