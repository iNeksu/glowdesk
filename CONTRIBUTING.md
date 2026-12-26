# Contributing

Bug reports, new controllers and fixes are welcome.

## Report a light that does not work

Open an issue with the name the light shows in Bluetooth, the phone app it came with, and what happens when you change its color in Glowdesk. For lights in a computer, name the motherboard or device and its USB vendor and product id from Device Manager.

## Change the code

1. Install what the README lists under Build it.
2. Run `npm install`, then `npm run tauri dev`.
3. Before you open a pull request, run `npm test` and `cargo test --manifest-path src-tauri/Cargo.toml`.

New Bluetooth controllers go in `src-tauri/src/controllers.rs`. Lights in the computer go in `src-tauri/src/pc.rs`.

Only add commands that you have seen in a public project, in documentation, or in traffic from the maker's own app. Say in the pull request where they come from. Leave out commands that write to a device's permanent memory, because a wrong one can break it.

## Publish a version

```powershell
npm version minor
```

This raises the version in `package.json`, commits it and adds a tag. Push the tag with `git push --follow-tags`. GitHub Actions then tests the code, builds the installer and publishes the release.

By sending a change you agree to share it under the license of Glowdesk, PolyForm Noncommercial 1.0.0.
