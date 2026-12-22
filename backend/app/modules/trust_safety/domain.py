"""Pure safety rules (no I/O): the keyword filter for messages from new connections (SAFE-006),
and the spam rules for new accounts and repeated posts (SAFE-005).

Matching is on normalized text: case-folded, accents removed, punctuation and symbols turned
into spaces, so "N.U.D.E.S" does not slip past "nudes" by its dots alone and "Ação" matches
"acao". A term matches whole words (a phrase matches consecutive words), never inside a word:
"class" does not match "classic".
"""

from __future__ import annotations

import hashlib
import re
import unicodedata
from collections.abc import Iterable, Sequence
from datetime import datetime, timedelta

# How long a connection counts as new (days), and the terms filtered until then. Conservative on
# purpose: clear scam and solicitation phrases in the launch languages. Staff extend the list at
# runtime (``/v1/admin/safety/message-filter``).
DEFAULT_NEW_CONNECTION_DAYS = 7
DEFAULT_MESSAGE_FILTER_TERMS: tuple[str, ...] = (
    # Sexual solicitation
    "send nudes",
    "manda nudes",
    "onlyfans",
    "sugar daddy",
    "sugar baby",
    # Money scams
    "western union",
    "moneygram",
    "gift card",
    "crypto investment",
    "bitcoin investment",
    "investment opportunity",
    "guaranteed profit",
    "double your money",
    "cartao presente",
    "tarjeta regalo",
    "carte cadeau",
    "inversion en cripto",
    "investimento em cripto",
    # Account takeover
    "verification code",
    "codigo de verificacao",
    "codigo de verificacion",
    "code de verification",
    "send me your password",
)
MAX_TERMS = 500
MAX_TERM_LENGTH = 60

_SEPARATORS = re.compile(r"[\W_]+")


def normalize(text: str) -> str:
    """Case-folded, accent-free words separated by single spaces. Letters spelled out with
    punctuation inside one token ("n.u.d.e.s") are joined back into a word."""
    decomposed = unicodedata.normalize("NFKD", text.casefold())
    # Accents and invisible format characters (zero-width space, soft hyphen, word joiner) go,
    # so "only\u200bfans" can't slip past "onlyfans".
    stripped = "".join(
        c for c in decomposed if not unicodedata.combining(c) and unicodedata.category(c) != "Cf"
    )
    words: list[str] = []
    for token in stripped.split():
        parts = [part for part in _SEPARATORS.split(token) if part]
        if len(parts) > 1 and all(len(part) == 1 for part in parts):
            words.append("".join(parts))
        else:
            words.extend(parts)
    return " ".join(words)


def clean_terms(terms: Iterable[str]) -> list[str]:
    """Normalized, unique, non-empty terms, sorted (what gets stored)."""
    return sorted({normalized for term in terms if (normalized := normalize(term))})


def matched_term(body: str, terms: Sequence[str]) -> str | None:
    """The first filtered term found in ``body`` (whole words), or None."""
    if not terms:
        return None
    padded = f" {normalize(body)} "
    for term in terms:
        if f" {term} " in padded:
            return term
    return None


# ─────────────────────────────── spam (SAFE-005) ───────────────────────────────

# Accounts younger than this may put at most NEW_ACCOUNT_MAX_LINKS links in one post, comment or
# message (conservative launch values; the PRD sets no number).
NEW_ACCOUNT_AGE = timedelta(days=7)
NEW_ACCOUNT_MAX_LINKS = 1
# The same author may not publish a near-identical post (same normalized text and the same
# photos) again within this window.
DUPLICATE_POST_WINDOW = timedelta(hours=24)

# Links as people type them: with a scheme, starting with "www.", or a bare domain on a common
# top-level domain (with or without a path). Bare words with dots ("e.g.", "3.5") don't match.
_LINK = re.compile(
    r"(?:https?://|www\.)[^\s<>\"]+"
    r"|\b(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+"
    r"(?:com|net|org|info|biz|io|co|me|ly|gl|gg|to|app|dev|link|site|online|store|shop|xyz|top"
    r"|club|live|click|ru|cn|tk|br|pt|es|de|fr|uk|us|in)\b(?:/[^\s<>\"]*)?",
    re.IGNORECASE,
)


def count_links(text: str | None) -> int:
    """How many links ``text`` contains."""
    return len(_LINK.findall(text or ""))


def is_new_account(created_at: datetime | None, now: datetime) -> bool:
    return created_at is not None and now - created_at < NEW_ACCOUNT_AGE


def too_many_links(text: str | None, *, account_created_at: datetime | None, now: datetime) -> bool:
    """Whether a new account's post, comment or message carries more links than allowed."""
    return is_new_account(account_created_at, now) and count_links(text) > NEW_ACCOUNT_MAX_LINKS


def post_fingerprint(body: str | None, media_hashes: Iterable[str]) -> str:
    """Identifies near-identical posts: the normalized text (case, accents, punctuation and
    spacing ignored) and the set of photos by content, whatever their order or upload."""
    material = normalize(body or "") + "\n" + ",".join(sorted(set(media_hashes)))
    return hashlib.sha256(material.encode()).hexdigest()
