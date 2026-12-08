Web Blender as an iPhone and iPad app: Blender 5.3 (alpha) with the whole site inside the app, so nothing is downloaded when it starts.

**Needs iOS 26 or later** (Blender draws with WebGPU) and a recent device with plenty of memory.

`WebBlender.ipa` is **not signed**: iOS only installs an app signed for the device. Sign it while installing, with one of:

- **Sideloadly** (Windows or Mac): drag the .ipa in, sign in with your Apple ID, plug in the phone, Start. With a free Apple ID the app works for 7 days, then install it again.
- **AltStore**: same idea; it renews the app for you every 7 days.
- **A paid Apple Developer account**: the app lasts a year.

Then on the device: Settings → General → VPN & Device Management → trust your Apple ID, and turn on Developer Mode if asked.

Saving a file (File → Save) asks where to put it in the Files app.
