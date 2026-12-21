# ADR-0040: Voice messages in chats

- **Status:** Accepted
- **Date:** 2026-12-20
- **Deciders:** Product owner (asked for voice messages in the chat), backend, mobile
- **Requirements:** DM-017
- **Related:** [ADR-0033](0033-mobile-realtime-and-offline-chat.md) (mobile chat), [ADR-0039](0039-group-voice-rooms-on-livekit.md) (live voice rooms)

## Context

Chats carry text, photos and gifts (DM-002, DM-016). The owner asked for voice messages: record a short clip and send it in a direct or group chat.

Photos are safe to pass on because the server decodes and re-encodes every image. This drops EXIF/GPS and anything hidden in the file (POST-004, T-MED-01/02). The server has no audio codec: Pillow handles images only, and video still waits for a transcoding service. Adding ffmpeg to the API image just for voice clips would be a large native dependency with its own patching burden.

Both phones record AAC in an MP4/M4A container natively: Android's `MediaRecorder` and iOS's `AVAudioRecorder`, used by `expo-audio`.

## Decision

* **A message kind `voice`.** A voice message carries exactly one attachment, a `message` media asset of type `audio/mp4`, and no text. Voice clips are refused in other kinds, and photos in voice messages. Like gifts, voice messages can be deleted but not edited. They are tombstoned with deleted accounts like other user content. The new-message notification says "sent you a voice message".
* **Uploads through the same pipeline as photos.** The flow is presign, PUT to quarantine, finalize, scan, then private storage with signed URLs. Voice clips are accepted for `purpose = message` only, up to 10 MB.
* **Checked, not re-encoded.** Instead of transcoding, the media job walks the MP4 box tree:
  * The file must start with `ftyp` and have exactly one `moov` and an `mdat`.
  * Every track's media handler must be `soun`. A file with a video, subtitle or other track is refused as `type_mismatch`.
  * The length is read from the movie header (`mvhd`), not taken from the phone. Over 3 minutes (plus a second of slack) is refused as `too_large`. That length is stored as the asset's `duration_ms`, which the apps show.
  * The boxes that carry metadata (`udta`, `meta`, `uuid`) are renamed to `free` and their contents zeroed. Players skip `free` boxes, and because the sizes don't change, every chunk offset in the file stays valid. Recorder metadata such as a location or a device name doesn't reach the listener: it isn't in the stored file at all.
  * Android labels audio-only recordings with a generic MP4 brand (`isom`, `mp42`), so the type check accepts any MP4 brand for a declared `audio/mp4` and relies on the track check.
* **The apps record mono AAC at 64 kbit/s.** That is about 1.4 MB for 3 minutes. Recording stops itself at 3 minutes. A recording can be thrown away before it is sent.

## Consequences

* The audio samples themselves are passed through as recorded. A malformed AAC stream could still reach a listener's decoder; the platform decoders (MediaCodec, AudioToolbox) are the boundary, as they are for any audio the phone plays. The malware scanner (SAFE-004) sees every clip before it is stored.
* No transcoding means no normalisation of loudness or format: a clip plays as it was recorded.
* `expo-audio` is a native module: voice messages need a new app build. Builds without it show voice messages that can't be played and offer no recording.
* Adding ffmpeg later (for video) would allow re-encoding voice clips too. The message kind and the API don't change if that happens.
