"""Voice room rules (ADR-0039): limits, seats, who may speak and who may end a room."""

from __future__ import annotations

import uuid
from collections.abc import Collection, Sequence
from datetime import timedelta
from typing import Final

STATUSES: Final = ("live", "ended")
# Group roles (groups module) that may end anyone's room.
_ENDING_ROLES: Final = frozenset({"owner", "admin", "moderator"})
END_REASONS: Final = ("ended_by_member", "empty", "finished", "member_access")
TITLE_MAX: Final = 60
MAX_LIVE_ROOMS_PER_GROUP: Final = 3
MAX_PARTICIPANTS: Final = 25
# Seats are for talking; everyone else in the room listens in the waiting queue and takes the
# first seat that frees up, in the order they came in.
SEATS: Final = 8
# A live room nobody is in ends after this long (nobody joined, or the last one left).
EMPTY_GRACE: Final = timedelta(minutes=10)
# How often a group's room list checks a live room against LiveKit: someone whose leaving never
# reached the API (a lost webhook, an app that was killed) stops showing within about a minute.
LIST_RECHECK: Final = timedelta(minutes=1)
# LiveKit closes an empty room after this many seconds, and drops a vanished participant after
# the departure timeout.
LIVEKIT_EMPTY_TIMEOUT_S: Final = 300
LIVEKIT_DEPARTURE_TIMEOUT_S: Final = 20
# A join token only has to be valid when the app connects; LiveKit renews it while connected.
JOIN_TOKEN_TTL: Final = timedelta(minutes=10)
# Rooms and who was in them are deleted this long after the room ended (owner decision, docs/15
# activity 18). Reports can't point at a room, so no room is held for a review.
RECORD_RETENTION: Final = timedelta(days=90)

_ROOM_PREFIX: Final = "tb-voice-"


def livekit_room(room_id: uuid.UUID) -> str:
    return f"{_ROOM_PREFIX}{room_id}"


def room_id_from_livekit(name: str) -> uuid.UUID | None:
    if not name.startswith(_ROOM_PREFIX):
        return None
    try:
        return uuid.UUID(name.removeprefix(_ROOM_PREFIX))
    except ValueError:
        return None


def can_end(role: str, *, is_creator: bool) -> bool:
    """Whoever started the room, or a moderator and up."""
    return is_creator or role in _ENDING_ROLES


def can_speak(*, restricted: bool) -> bool:
    """A restricted member may listen but not talk, as they may read but not write in the chat."""
    return not restricted


def seating(
    present: Sequence[uuid.UUID], *, listen_only: Collection[uuid.UUID]
) -> tuple[list[uuid.UUID], list[uuid.UUID]]:
    """(seated, waiting) from the people in a room in the order they came in. The first SEATS who
    may talk get the seats; everyone else waits in order. Listen-only (restricted) members never
    take a seat."""
    seated: list[uuid.UUID] = []
    waiting: list[uuid.UUID] = []
    for user_id in present:
        if len(seated) < SEATS and user_id not in listen_only:
            seated.append(user_id)
        else:
            waiting.append(user_id)
    return seated, waiting
