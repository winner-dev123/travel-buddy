# ADR-0039: Group voice rooms on LiveKit

- **Status:** Accepted
- **Date:** 2026-12-19
- **Deciders:** Product owner (asked for group voice chat rooms and chose LiveKit Cloud), backend, mobile
- **Requirements:** VOICE-001..006
- **Related:** [ADR-0033](0033-mobile-realtime-and-offline-chat.md) (realtime on mobile)

## Context

The owner asked for live voice rooms inside travel groups: a member starts a room, the others hear about it and drop in, and everyone talks. Group chat (GCHAT) is text over the API's WebSocket gateway. Voice needs media servers that relay audio between phones on any network (WebRTC with TURN). Running those is a separate service with its own scaling and network needs.

The options were a hosted WebRTC platform, or running an open-source media server ourselves. The owner chose LiveKit Cloud: LiveKit is open source, so the same API works with a self-hosted `livekit-server` later, and it has React Native SDKs.

## Decision

* **The API owns the rooms; LiveKit carries the audio.** A `voice_rooms` row belongs to a group (title, host, `live` or `ended`). The LiveKit room is named `tb-voice-<room id>` and created by LiveKit when the first person connects.
* **Join tokens are minted per person, per room.** `POST /v1/voice-rooms/{id}/join` checks membership and returns a LiveKit access token (HS256, signed with the project's API secret) that lasts 10 minutes, long enough to connect. Its grant allows only this room, subscribing, and publishing the microphone. There is no camera, screen sharing or data channel. Restricted members get a listen-only token. The token is never stored.
* **Presence comes from LiveKit.** LiveKit's webhook (`POST /v1/voice-rooms/webhooks/livekit`) reports `participant_joined`, `participant_left` and `room_finished`. Each request is verified before it is parsed: the `Authorization` JWT must be signed by the project's secret and issued by its key, and its `sha256` claim must match the raw body. A join by someone who is no longer a member, or into an ended room, is undone by removing them through LiveKit's room service. Webhooks can be lost (or, on a developer's machine, can't reach the API at all), so the list is also checked against LiveKit's `ListParticipants`. This happens whenever a room is loaded (`GET /v1/voice-rooms/{id}`, which the room screen reloads when someone comes or goes) and before a room is ended as empty. Members LiveKit has are added, people it doesn't have are marked gone, and non-members are removed. If LiveKit can't be reached, nothing changes.
* **Rooms end** when the host or a group owner, admin or moderator ends them (LiveKit then disconnects everyone), when LiveKit closes them, or when nobody has been in them for 10 minutes. The last is checked whenever the group's rooms are read or a room is started or joined, so a missed webhook can't leave a room live forever. LiveKit is asked first, so a missed webhook can't end a room people are talking in either.
* **Seats and the waiting queue (VOICE-007, added 2026-12-19 at the product owner's request):** eight people talk at a time; the apps show the seats in two rows of four. Everyone else in the room listens in a waiting queue, shown as small icons below the seats, and takes the first seat that frees up, in the order they came in. Seats aren't stored: they follow from who is present, by when they joined, skipping restricted members (who only listen). LiveKit enforces them. The join token allows publishing only if a seat is free, and after every arrival or departure the API compares LiveKit's permissions (`ListParticipants`, whose JSON uses protobuf field names such as `can_publish`) with the seats and calls `UpdateParticipant` where they differ. That is how the first in the queue gets the microphone, and how the later of two people who took the last seat at once goes back to the queue. The app listens for `ParticipantPermissionsChanged` to give or take back the mute button. A seat starts muted, whether taken on arrival or from the queue. The microphone goes live only when the member taps it, so nobody sends the sound around them just by walking in. Each seat shows a mic-off badge until that person's microphone is on. It reloads the room only when its own permission really changed, and the API doesn't announce seat syncs, so a disagreement with LiveKit can't make the screens reload in a loop.
* **The room's chat is the group chat (VOICE-008):** under the seats, the room screen shows the group's conversation and writes to it, with the room rules first. There is no second message store: the same membership checks, restrictions, moderation and reports apply, and the messages stay in the group chat after the room ends. LiveKit's data channel stays off.
* **Talking is animated (VOICE-009):** LiveKit's active-speaker events put a pulsing gold ring around the speaker's seat; with reduced motion it is a still ring.
* **Limits:** three live rooms per group, 25 people per room (8 seated, the rest waiting), titles of up to 60 characters. Starting a room is serialized per group with a transaction-level advisory lock.
* **Telling people:** starting a room notifies the other members (`voice_room_started`, through the outbox and the usual preferences). Every change sends a small `voice_room.updated` frame (`group_id`, `room_id`) to the group's members over the realtime gateway, and the apps refetch the list. Leaving or being removed from the group takes the person out of its rooms (`group.member_left` and `group.member_removed` jobs).
* **Configuration:** `LIVEKIT_URL` (`wss://…`), `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET`. Without them the feature answers `503 voice_unavailable` and lists no rooms. In LiveKit Cloud, the project's webhook points at `https://<api>/v1/voice-rooms/webhooks/livekit`. The `voice_rooms` flag gates the member endpoints. The webhook stays open whatever the flag says, so rooms that are open still end.
* **Mobile** uses `@livekit/react-native` with its WebRTC module. Those are native modules: voice works in development and store builds, not in Expo Go, where the room screen says so.

## Consequences

* Audio never passes through the API, and LiveKit Cloud's usage is billed by participant minutes. Moving to a self-hosted LiveKit server later only changes the three settings.
* LiveKit sees who talks to whom and when (user ids and display names), but nothing is recorded. The records of processing (docs/15) list LiveKit as a processor once the feature is enabled in production.
* The apps need a native build to use voice. Expo Go keeps working for everything else.

## Alternatives considered

* **Self-hosted LiveKit or another SFU from the start:** no vendor, but the team would run media servers and TURN before knowing the feature is used.
* **Agora or Twilio:** closed source, with their own SDK and pricing; moving off them later means rewriting the clients.
* **Peer-to-peer WebRTC over our gateway:** works for two or three people, not for a room of 25 on mobile networks, and still needs TURN servers.
