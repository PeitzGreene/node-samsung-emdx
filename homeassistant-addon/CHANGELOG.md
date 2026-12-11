# Changelog

## Unreleased: Apple Calendar (experimental, on the calendar branch)

- **Apple Calendar**: sign in to iCloud with an app-specific password (Settings → Calendar), and a display shows your coming days as an agenda. Choose its calendars and 1 to 14 days in its queue, under Provider → Apple Calendar, with a preview and Send now. Repeating events, moved and cancelled occurrences, all-day and multi-day events and time zones are all handled. Each calendar is drawn in the panel ink nearest its color, and portrait and landscape displays get their own layout
- A scheduled calendar that hasn't changed isn't sent again, which saves the display's battery
- Text on the display uses the bundled Inter font

## 1.4.0

- **Sleep mode → Off** in a display's settings, as in Samsung's app: it stays awake and on the network, and this app stops putting it to sleep (its Sleep button still does). For displays that are plugged in. Switching back to Network standby or Deep turns the display's own sleep timer on again
- A display set to Off in Samsung's app is recognized, and this app stops putting it to sleep too
- `tools/sleep-mode.mjs` reads a display's raw sleep settings, or sets its sleep mode the way Samsung's app does

## 1.3.0

- Transparent PNG, WebP and GIF images keep their transparency instead of turning black, in sends, queues, the library and spans. The background color shows through: choose it in the designer (white to start with), in Settings → Images, or per send
- PNGs are kept lossless, so text and line art stay crisp until they're sent
- **Upside down** in a display's settings, for one hung the other way up. It works while the display is asleep, and sends the current image again that way
- How to raise NGINX's upload limit when sending fails with "HTTP 413"

## 1.2.0

- Settings on the add-on's Configuration tab: the app's port, the artwork folder, and optionally this machine's IP address, time zone, default look, image fit, bar color and clock sync. Ones set there show as locked in the app
- The sidebar uses a port Home Assistant picks, so the app's own port can be changed freely
- Built without build.yaml, which the Supervisor no longer recommends
- A send that fails always says why, instead of "Couldn't send: Couldn't send": an upload that's too large or cut off, Home Assistant not reaching the app, and so on. Every failed send is in the add-on's log too

## 1.1.0

- First release as a Home Assistant add-on, with the web app in the sidebar
- Sends that wait for a display that's asleep, and go out as soon as it can be reached
- Images sized to the panel: fit, fill or stretch, in the designer or by default
- Artwork uploads, groups of displays spanning one image, schedules with several times a day
- Display clocks checked and synced on every send
