<div align="center">

<img src="docs/icon.svg" width="104" alt="">

# Glowdesk

**All the lights around your desk, in one Windows app.**

Philips Hue bulbs, Bluetooth LED strips and the RGB inside your PC.<br>
No Hue Bridge, no account, no cloud.

[![Download for Windows](https://img.shields.io/badge/Download_for_Windows-ff9d4d?style=for-the-badge)](../../releases/latest)

![Windows 11](https://img.shields.io/badge/Windows-11-4cc9f0) ![Free](https://img.shields.io/badge/price-free-4fd6a0) ![License PolyForm Noncommercial](https://img.shields.io/badge/license-noncommercial-b18cff)

<img src="docs/hero.webp" alt="Glowdesk playing a rainbow on a PC case, with its small menu open next to the clock">

</div>

A bulb usually wants its phone app, a strip has another one, and the lights in the PC need a third program. Glowdesk puts them side by side. You click a light, pick a color, and it changes.

## Get started

1. [Download GlowdeskSetup.exe](../../releases/latest) and run it. You do not need administrator rights.
2. Click the plus button. Glowdesk looks for lights nearby and tells you what to do next. Supported lights in your computer show up by themselves.
3. Pick a scene, a color or an effect.

Windows may warn you about an unknown publisher, because the file is not signed. Choose More info, then Run anyway. The code is all here if you want to check it first.

## What you can do with it

### Watch an effect before you play it

There are 60 ready-made effects, from slow candlelight to rainbows, meteors and fire that run along your LEDs. Point at one and the preview shows it moving. Your light stays as it is until you click.

<img src="docs/effects.webp" alt="Pointing at effects shows each one moving in the preview, and a click plays it">

### Set the mood of the whole room

Pick any color or shade of white, or use one of 12 scenes such as Relax, Savanna sunset and Tokyo. Every light can have its own saved looks, and so can the whole room. The window takes on the colors your lights have right now.

<img src="docs/color.webp" alt="A color wheel for an LED strip, with the window glowing in the same purple">

### Make your own effects

Line up some colors, add movement such as Breathe, Flicker or Lightning, and watch your light follow every change. If you like to code, a few lines can do it too. A finished effect fits in a link, so you can send it to a friend.

<img src="docs/editor.webp" alt="The effect editor with a row of colors, a list of movements and a live preview">

### Let the lights follow your music or your screen

A light can move to whatever your computer plays, without a microphone. It can also take on the colors of a game or a film. Every light has its own settings, so the strip behind the monitor can show the picture while the bulb follows the bass. Sound and picture never leave your computer.

<img src="docs/music.webp" alt="The Music tab with a live spectrum along the LEDs, four styles and a row of color palettes">

### Set it once and forget about it

Wake up to a light that brightens over half an hour, and wind down with a dim one at night. The lights can go off when you lock the computer and come back when you return, or change when a game starts.

<img src="docs/automations.webp" alt="Automations for a morning light, a dim evening and stepping away from the computer">

### Clap to switch the lights

Two claps can turn everything off, and three can start your favorite scene. You choose what each number of claps does. Your computer does the listening itself, and Glowdesk never records or sends the sound.

<img src="docs/claps.webp" alt="Settings for what one to four claps do, with a bar that shows the microphone">

### And the small things

- A menu next to the clock has your lights and scenes, so you rarely need the window.
- A sleep timer turns everything off after 15 minutes to 2 hours.
- It can start with Windows and bring back a scene by itself.
- It has light, dark and black themes, and the window works at any size.
- Right-click a light, a scene or an effect for more actions.

<img src="docs/light.webp" alt="Glowdesk in its light theme">

## Will it work with my lights?

| You have | What to know |
| --- | --- |
| A Philips Hue bulb with Bluetooth | Works without a Hue Bridge. You pair it once. |
| A Bluetooth LED strip | Works with many popular ones, such as those that use the duoCo Strip, Lotus Lantern or Happy Lighting apps. |
| A Gigabyte or ASUS motherboard | Colors the case lights plugged into it, on boards with RGB Fusion 2 or Aura over USB. |
| SteelSeries gear | Works while SteelSeries GG is running. |
| A device with Windows Dynamic Lighting | Works, for example many newer keyboards and mice. |
| MSI, ASRock, memory or graphics cards | Works through the free program [OpenRGB](https://openrgb.org). |
| A strip with only an infrared remote | Does not work, because it has no Bluetooth. A new control box fixes that and the strip can stay. |

Not every model has been tested on real hardware, so [tell us](../../issues) if yours misbehaves.

## Questions

<details>
<summary><b>Do I need the internet?</b></summary>

No. Glowdesk talks to your lights directly. It goes online only to ask GitHub once a day whether there is a newer version, and you can turn that off under Settings, Updates.

</details>

<details>
<summary><b>How do I pair a Philips Hue bulb?</b></summary>

In the Philips Hue phone app, open Settings, Voice assistants, then Amazon Alexa or Google Home, and tap Make discoverable. Then click Pair now in Glowdesk right away, because the bulb stops accepting new devices after a short time. You do this once.

</details>

<details>
<summary><b>Glowdesk does not find my strip</b></summary>

Close the strip's phone app first. A strip talks to one device at a time, so it hides from the computer while the phone holds it. Check that it has power and is close to the computer.

If it is still missing, open Not listed? under the scan results and try it by hand.

</details>

<details>
<summary><b>My light says Retrying</b></summary>

The light did not answer. Glowdesk shows a countdown and tries again every 5 seconds. After the computer wakes up, a Hue bulb can take about 20 seconds. It asks for pairing only when the bulb refuses this computer.

</details>

<details>
<summary><b>Do the lights stay on when I close the window?</b></summary>

Yes. The close button hides Glowdesk next to the clock, so effects and the sleep timer keep running. To exit, right-click the icon there and choose Quit. Settings, General can make the close button quit instead.

</details>

<details>
<summary><b>Why does my light dim for a second the first time?</b></summary>

Glowdesk measures how fast the light takes changes, so that effects look smooth on it. It happens once.

</details>

<details>
<summary><b>How do I remove Glowdesk?</b></summary>

Use Installed apps in the Windows settings.

</details>

## For the curious

<details>
<summary><b>Lights in your computer, in detail</b></summary>

Glowdesk lists these under This computer when it starts. It leaves them alone until you change one. They take colors, whites, custom effects and scenes like any other light.

- Gigabyte motherboards with RGB Fusion 2 over USB: the IT5711, IT8297, IT8950 and IT5702 chips. Effects run along the single LEDs on the ARGB connectors. 12 V RGB connectors, and the LEDs built into older boards, show the first color.
- ASUS motherboards with Aura over USB. Effects run along the ARGB connectors and the LEDs on the board. 12 V RGB connectors are not supported.
- Anything with Windows Dynamic Lighting, such as newer motherboards, keyboards and mice. Effects run over the single lamps if the device allows it.
- SteelSeries gear, through the SteelSeries GG app, which has to be running. Effects run over its zones. All of it shares one entry.
- Everything that [OpenRGB](https://openrgb.org) controls, such as MSI and ASRock motherboards, memory, graphics cards and keyboards. Start OpenRGB, turn on its SDK server, then click the search button next to This computer.

Set the number of LEDs on the ARGB connectors, or of zones on SteelSeries gear, under Settings, Lights. Not every board and device has been tested on real hardware, so please open an issue if yours misbehaves.

If you remove an entry, its own effect comes back. The search button next to This computer finds it again. Close the maker's app first, such as RGB Fusion in GIGABYTE Control Center, because both would change the lights at once.

Some keyboards and mice can only save a color to their permanent memory, which wears out. Glowdesk leaves those alone.

</details>

<details>
<summary><b>Supported strips</b></summary>

Glowdesk recognizes a controller by the start of its Bluetooth name.

| Name | Phone app or type | Built-in modes |
| --- | --- | --- |
| `MELK-` | duoCo Strip | 212 on MELK-OA21, none on others |
| `ELK-` | duoCo Strip, Lotus Lantern | 22 |
| `LEDBLE`, `LED-`, `JACKYLED`, `XROCKER` | Various | 22 |
| `Triones`, `LEDBlue`, `Dream` | Happy Lighting | 20 |
| `BJ_LED` | MohuanLED | 22 |
| `SP110E` | Addressable (ARGB) strips | 120 |
| `SP602E`, `SP608E` | Addressable (ARGB) strips | 24 |
| `Govee_`, `ihoment_` | Govee | None |
| `DMRRBA` | Lamps | 9 |

Not every controller has been tested on real hardware, so please open an issue if yours misbehaves. Newer Govee models encrypt their commands and do not work.

If your strip is not recognized, open "Not listed?" under the scan results and try it by hand.

A strip that only has an infrared remote has no Bluetooth, so Glowdesk cannot reach it. You can keep the strip and replace its control box with a Bluetooth one of the same voltage and connector.

</details>

<details>
<summary><b>How effects work</b></summary>

Open a light, then Custom, Make an effect. Point at a ready-made effect to see it without changing the light. Its pencil opens a copy you can change. If the light is on, it shows every change right away. There are three ways to build one:

- Visual: up to 24 colors, each with its own time, hold and transition, plus 9 kinds of movement such as Breathe, Flicker and Lightning.
- Code: a few lines that calculate the color for every moment.
- Sequence: the light's built-in modes one after another, each with its own time and speed. On MELK strips with 212 modes, Mix from colors fills it from a movement, a direction and up to 7 colors.

```
# A slow blue breath
x = wave(6)
hue = 200 + 30 * x
bright = 20 + 70 * x
```

The question mark in the title bar explains every setting and function. Code can only calculate colors, so effects from other people are safe to try. Copy in the editor and Paste an effect in the Custom tab move effects between computers as text.

Glowdesk sends custom effects moment by moment. They keep playing when you close the window to the tray and stop when you quit. Brightness never flashes more than 3 times a second.

#### Colors along a strip

Bluetooth strips take one color at a time from an app, so visual and code effects color the whole strip at once. A sequence can show several colors along the strip, because it uses the built-in modes.

#### The first check

The first time a light is on, Glowdesk measures how fast it takes changes and whether it fades by itself. This takes about a second, and a bulb dims while it runs. The light shows that it is being checked, and the result is saved. You can repeat it at the bottom of the Custom tab.

Custom effects use the result. A Hue bulb that fades by itself gets a new color 5 times a second and blends them on its own. A strip gets about 20 colors a second, in step with the Bluetooth radio so that none arrives late.

</details>

<details>
<summary><b>Scenes and claps, in detail</b></summary>

A scene changes the light you have open. Each light has its own saved scenes. With All lights open you save and use scenes for the whole room: a ready-made scene changes the lights that are on, and one you saved also brings back which lights were on or off.

You can delete the ready-made scenes too. A button under the list brings them back.

Right-click a light, a scene or a custom effect for more actions.

Turn on Listen for claps under Settings, Claps. Pick a ready set, or choose an action and a light for one to four claps and save it as your own set. Claps can switch lights, change brightness, and start a color, scene or effect. You can also limit listening to certain hours. A bar shows how loud the microphone hears you. If it does not move when you clap, choose another microphone there. Claps are recognized on your computer, and Glowdesk never records or sends the sound. It tells claps from typing and from knocks on the desk by their sound. It does not understand words.

</details>

<details>
<summary><b>Limits</b></summary>

- Windows only, because pairing uses the Windows Bluetooth API.
- Strips never report their state. If you change one with its remote or phone app, Glowdesk does not see it.
- Not every supported model has been tested on real hardware.

</details>

## Build it

<details>
<summary><b>Build and test Glowdesk from the source</b></summary>

You need Node.js, Rust 1.95 or newer, and the [Tauri prerequisites for Windows](https://tauri.app/start/prerequisites/).

```powershell
npm install
npm run tauri dev
```

This builds the installer, `release/GlowdeskSetup.exe`:

```powershell
npm run build:installer
```

A copy you build yourself does not look for updates. Copies built by GitHub Actions look in the repository that built them, so forks get their own updates. [CONTRIBUTING.md](CONTRIBUTING.md) explains how to publish a version.

#### Tests

```powershell
npm test
cargo test --manifest-path src-tauri/Cargo.toml
```

Five extra tests use a real paired bulb, the lights in this computer, the microphone and GitHub. Close Glowdesk first. The lights change for a few seconds and then go back:

```powershell
cargo test --manifest-path src-tauri/Cargo.toml -- --ignored --nocapture
```

</details>

Glowdesk is written in Rust, React, TypeScript and Tailwind, on top of [Tauri](https://tauri.app). Bug reports, new controllers and fixes are welcome, and [CONTRIBUTING.md](CONTRIBUTING.md) says how to start.

## Credits

The strip commands come from [elkbledom](https://github.com/dave-code-ruiz/elkbledom), the [MELK-OA21 notes by clienthax](https://gist.github.com/clienthax/5b3cc5fa68f7c4c943f2252eaa21d804), bj_led, ble-led-protocols, sp110e, [uniled](https://github.com/monty68/uniled) and govee_ble_lights. The Hue effect numbers come from [HueBLE](https://pypi.org/project/HueBLE/). The Gigabyte and ASUS commands come from [OpenRGB](https://gitlab.com/CalcProgrammer1/OpenRGB). SteelSeries gear uses the official [GameSense SDK](https://github.com/SteelSeries/gamesense-sdk).

Glowdesk is not made by or affiliated with Philips, Signify, Gigabyte, ASUS, SteelSeries or any strip maker.

## License

Glowdesk is free for any noncommercial use. You can use it, change it and share it, as long as you do not make money with it. The full terms are in the [PolyForm Noncommercial License 1.0.0](LICENSE).

If you want to use it commercially, [open an issue](../../issues) and ask.
