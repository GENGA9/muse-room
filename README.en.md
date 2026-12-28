[한국어](README.md) · [English](README.en.md) · [日本語](README.ja.md)

# Muse Room

Muse Room is an unofficial fan project that turns a Meta Muse Space into a virtual desktop for chatting and playing with Muse.

![Muse sitting on a sofa on the desktop home screen](docs/images/room-desktop.webp)

<table>
  <tr>
    <td align="center" width="33%"><img src="docs/images/room-mobile.webp" width="240" alt="Mobile home screen with Muse and her dialogue"><br>Mobile home</td>
    <td align="center" width="33%"><img src="docs/images/chat-mobile.webp" width="240" alt="Sample conversation with Muse"><br>Sample conversation</td>
    <td align="center" width="33%"><img src="docs/images/roleplay-mobile.webp" width="240" alt="Roleplay scenario card list"><br>Roleplay</td>
  </tr>
</table>

## What you can do

- Open chat, to-dos, and games from the virtual desktop, and switch between seated and lying-down scenes.
- Chat with Muse and listen to replies after setting up voice. View, add, or remove items in the to-do window.
- Pick a roleplay scenario card to start a story or pick up where you left off.
- Take turns drawing and guessing in **Sketch Quiz with Muse**.
- Switch to a character you’ve added from the maid menu.

![Sketch Quiz title screen on desktop](docs/images/sketch-desktop.webp)

## Install

Paste the request below into Muse. The interface and on-screen dialogue are currently in Korean. Spoken lines are in Japanese.

> Please read space/INSTALL.md in https://github.com/GENGA9/muse-room.git and install “Muse Room” in a new Space. Ask me before downloading the voice files (about 1.7 GB). Send me the Space URL when you’re done.

[Installation guide](space/INSTALL.md) · [Storage by installation stage](space/STAGES.md)

At the default stage 3, the Space’s `client/` folder takes about 352 MB. Allow about 181 MB of temporary disk space when replacing media at that stage, plus space for the repository clone and server files. If the voice engine and models aren’t already installed, they require a download of about 1.7 GB.

## Update

For an existing room, ask Muse to follow the [update guide](space/UPDATE.md). Review the dry run and check for local changes that would be lost before applying the update.

## Terms of use

The release gives no separate license for Muse Room’s own code. [NOTICE](space/NOTICE.md) credits the projects used as architectural references. The bundled Yumina engine package is Apache 2.0, and the bundled Zod is MIT. [Engine license](space/server/src/roleplay/vendor/yumina-engine/LICENSE) · [Engine notice](space/server/src/roleplay/vendor/yumina-engine/NOTICE)

The release documents do not specify separate reuse permissions for artwork or voice files. Keep author credits on imported scenario cards and check with the respective rights holders before redistributing or commercially using cards or their artwork. [Scenario card guide](space/CARDS.md)
