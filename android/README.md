# W9 Custom for Android

A small Android shell around the W9 Custom web app. It keeps the Bluetooth link to the scooter in a background
service (with a notification), so the app keeps recording with the screen locked or the app closed.

- Built by `.github/workflows/android.yml` on every change in this folder.
- Download: the `android-latest` release of this repository (`w9-custom.apk`).
- Signing: set the repository secrets `W9_KEYSTORE_B64` (base64 of the keystore) and `W9_KEYSTORE_PASS`, so every
  build is signed with the same key and installs over the previous one.
