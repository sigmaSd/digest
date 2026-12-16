# digest on the phone, served by the PC

The digest lives on the PC: the archive, the day pages, the agents that write them. To read it on the phone,
the desktop app shows its own window there too, in the phone's browser, over Tailscale, as helix-top does: no
Android app, nothing to sync. Proposed on 2026-12-10, built on 2026-12-16 (src/devices.ts, tests/devices.test.ts):
the setting is a Devices button in the header (an icon only on a phone). Not yet checked on the Redmi itself:
the layout was looked at at 375 px in a browser, and the listener tried from this PC over its own tailnet name.

**Needs first:** `@sigmasd/tailnet` ([helix-top's plan](../../../helix-top/docs/plans/tailnet-package.md)).

**The setting.** "Open from your other devices" (off by default), with a fixed port (8731, next to `serve`'s
8730) and the address to open (`http://fedora-2:8731/`, with a QR code). The app server (src/app-server.ts)
gets the package's second listener on the tailnet addresses; src/site.ts's rules for it are the package's
(your own devices only, the Host one of the tailnet names, writes from the same origin) instead of the token
cookie.

**What the phone may do.** Everything the window does, except: the update bar (restarting the app is the
desktop's), and changing the daily timer. Making a day and Sync stay allowed (they spend the user's own
subscription, from the user's own device). The chat stays allowed: its agent has only the three read-only
archive tools (src/chat-setup.ts), no files, no shell.

**Plain HTTP is enough.** digest has no microphone, and WireGuard already encrypts. Without HTTPS the phone can't
install it as an app; Add to Home screen makes a shortcut. HTTPS comes with the package when an app needs it.

**The page on a phone.** The day page and the chat at 360-400 px wide (cards one column, the chat full screen
instead of beside), checked on the Redmi over adb (the node-ts-stack skill's way).

**Tests:** the tailnet listener refuses another user's device and a wrong Host; the timer and update routes say
no over the tailnet; the token is never needed there and never accepted in place of the owner check.
