# Your radio

RR73 sends and receives audio through the device's audio input and output, and keys the radio by VOX, or by CAT when rig control is on.

## iPhone and VOX

1. Connect the phone's headset audio to the radio's audio in and out, through the headset jack or a USB-C or Lightning headset adapter.
2. Set the radio to USB with VOX on.
3. Set the radio's dial to the one Change band shows.

Then go through the Before you transmit checklist in Settings › Radio and audio. Its Keying check passes when receive audio drops while the start chime or Tune plays, which shows the radio keyed.

## Receive audio

| Setting | Effect |
| --- | --- |
| Input | The audio input. System default uses the system's active device, and on iPhone and iPad RR73 switches to a microphone that connects while audio runs |
| Input in use | The input the browser opened, shown while audio runs. If it shows the phone's built-in microphone, RR73 isn't receiving audio from the radio |
| Level | Keep band noise inside −30 to −14 dBFS, with the radio's AGC on |
| Waterfall contrast | Low, Normal or High |

## Transmit audio

| Setting | Effect |
| --- | --- |
| Output | Where transmit audio goes, in Chrome and Edge. Safari plays to the system output |
| Monitor | Plays transmit audio on a second output too |
| Start chime | A tone when audio starts. It keys the radio by VOX |

## Setting levels with Tune

1. Tap Tune for 10 s, in Settings › Radio and audio or in Operate's •••. It plays a tone at your Tx frequency.
2. While it plays, set Output level by the radio's ALC meter: 4 to 5 bars on a KX2, within the ALC zone on an IC-705 or FT-991A, and barely moving on an FT-891.

## Rig control in Chrome or Edge

![Settings › Rig control with the IC-705 chosen](img/rig-control.webp)

1. Rig control.
2. The radio: an IC-705, FT-991A or FT-891 on its USB cable, or a KX2 through a Digirig or a KX2 cable.
3. Baud rate. Match the KX2's MENU › RS232 or the Yaesu's CAT RATE, which are 4800 by default. The IC-705 answers at any rate.
4. Connect radio, then choose the port: IC-705 Serial Port A (CI-V), the Yaesu's Enhanced COM port, the Digirig's CP210x port or the KX2 cable's port.
5. Key the radio with CAT. With it off, VOX keys the radio.
6. Test keying, which transmits for 1 s with no audio. Use low power into a dummy load.

Once the radio is connected, Change band sets its dial and data mode. Radio settings, lower on the same screen, shows what RR73 read from the radio and what to change there.

## FT-991A and FT-891

1. On Windows, install the USB driver from the radio's page on yaesu.com before you plug in the cable.
2. Set these menu items on the radio:

| Menu item | FT-991A | FT-891 | Set to |
| --- | --- | --- | --- |
| CAT RATE | 031 | 05-06 | The same as Baud rate in RR73 |
| DATA MODE | 062 | 08-01 | OTHERS |
| OTHER DISP | 064 | 08-03 | 1500 Hz |
| OTHER SHIFT | 065 | 08-04 | 1500 Hz |
| DATA LCUT FREQ | 066 | 08-05 | OFF, to receive signals below 300 Hz at full strength |
| DATA IN SELECT | 070 | 08-09 | REAR |
| DATA PTT SELECT | 071 | 08-10 | DAKY |
| DATA PORT SELECT | 072 | None | USB |
| DATA BFO | None | 08-12 | USB |
| SSB PTT SELECT | 108 | 11-08 | DAKY |
| TX TOT | 036 | 05-14 | 5 min, which ends a stuck transmission |

The cable gives the computer 2 serial ports, and only the Enhanced one answers RR73. Windows names it Enhanced COM Port. On macOS and Linux the names don't say, so if the radio doesn't reply on one port, tap Connect radio and choose the other. In Chrome and Edge on those systems, RR73 asks you to choose the port again after a reload.

On the wrong port, the radio transmits for about 2 s if either PTT item is at RTS, so set both to DAKY before you connect. PC KEYING (060, or 07-12 on the FT-891) at RTS does the same in CW and RTTY.

The FT-991A's cable also carries audio, usually listed as USB Audio CODEC. The FT-891's carries none, so connect an audio interface to its RTTY/DATA jack. Choose that device as Input and Output in Settings › Radio and audio.

To key either radio by VOX, turn VOX on and set VOX SELECT (142, or 16-16 on the FT-891) to DATA.

## Keying by CAT

With CAT keying, choose the radio's own audio device as Output in Settings › Radio and audio. Left on System default, nothing transmits.

On the IC-705, Keep Tx audio centred moves the dial in 500 Hz steps whenever the Tx frequency is outside 1500 to 2000 Hz, so the signal stays in the middle of the radio's transmit passband.

| Status line | Action |
| --- | --- |
| `No Tx output chosen` | Choose the radio's audio device as Output |
| `Set USB SEND to OFF` | Set the IC-705's USB SEND to OFF |
| `No reply from radio · Tx off` | Check the cable. Tx was turned off |
| `PTT off not confirmed · unkey radio` | Unkey the radio manually |

The KX2 has no built-in transmit time-out.

## The desktop app

The desktop app gives you rig control on Windows, macOS and Linux and checks the clock against [a time server](timing.md#the-desktop-app-s-time-server). Download the installer for your system from a GitHub release. The installers aren't signed, so each system warns you the first time.

| System | File | First start |
| --- | --- | --- |
| Windows | `.exe` or `.msi` | At Windows protected your PC, select More info, then Run anyway |
| macOS | `.dmg` | Drag RR73 to Applications and open it once. Then select Open Anyway in System Settings › Privacy & Security |
| Linux | `.AppImage` or `.deb` | For rig control, add your user to the `dialout` group (`uucp` on Arch Linux) and log in again |

## Desktop app updates

The desktop app checks GitHub for a newer release on startup and once a day after that. When it finds one, a notice shows the new version once, and Settings › About shows Open release page until you update. The app never installs updates itself:

1. Tap the notice or Open release page to open the release in your browser.
2. Download the installer for your system.
3. Install it the same way as before.

If a check fails, nothing is shown. To disable update checks, turn off Check for new versions in Settings › About.
