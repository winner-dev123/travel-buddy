"""Typed, validated application settings (12-factor; read from environment / .env).

Boot fails fast on invalid configuration. Development-only adapters are rejected outside
development/test environments (threat T-AUTH-08).
"""

from __future__ import annotations

from enum import StrEnum
from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field, SecretStr, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

_DEV_CURSOR_KEY = "dev-only-cursor-signing-key-change-me"
_MIN_SECRET_LENGTH = 32
# The `livekit-server --dev` credentials (ADR-0039): refused outside development/test.
_DEV_LIVEKIT_KEY = "devkey"
_DEV_LIVEKIT_SECRET = "secret"  # noqa: S105 - the public dev value we refuse
# Sample address: the domain belongs to someone else, so production must set SUPPORT_EMAIL.
_SAMPLE_SUPPORT_EMAIL = "support@travelbuddy.app"


class AppEnv(StrEnum):
    DEVELOPMENT = "development"
    TEST = "test"
    STAGING = "staging"
    PRODUCTION = "production"

    @property
    def allows_dev_adapters(self) -> bool:
        return self in (AppEnv.DEVELOPMENT, AppEnv.TEST)


class Settings(BaseSettings):
    """Process-wide settings. Module-specific settings live in their own module."""

    model_config = SettingsConfigDict(env_file=".env", extra="ignore", frozen=True)

    app_env: AppEnv = AppEnv.DEVELOPMENT
    service_name: str = "travelbuddy-api"
    service_version: str = "0.1.0"

    database_url: str = "postgresql+asyncpg://travelbuddy:travelbuddy@localhost:5432/travelbuddy"
    database_pool_size: int = Field(default=10, ge=1, le=200)
    database_max_overflow: int = Field(default=10, ge=0, le=200)
    database_pool_recycle_seconds: int = Field(default=600, ge=30, le=86400)
    # True when DATABASE_URL points at a transaction-mode pooler (Supabase Supavisor :6543,
    # PgBouncer transaction mode): disables asyncpg prepared-statement caching (ADR-0018).
    database_transaction_pooler: bool = False
    # Cloud SQL for PostgreSQL in the Firebase project (ADR-0028): the instance connection name,
    # "project:region:instance". When set, connections go through the Cloud SQL Python Connector
    # (needs the `gcp` extra) and DATABASE_URL supplies only the user, password and database name.
    database_cloud_sql_instance: str = Field(
        default="", pattern=r"^([a-z0-9.:-]+:[a-z0-9-]+:[a-z0-9-]+)?$"
    )
    # Google service account key (the JSON file's contents) for Cloud SQL and Firebase Admin calls
    # (ADR-0028). Unset = Application Default Credentials.
    google_service_account_json: SecretStr | None = None
    # Empty = Redis not configured (no feature depends on it yet); readiness then skips it.
    redis_url: str = "redis://localhost:6379/0"
    readiness_timeout_seconds: float = Field(default=1.0, gt=0, le=10)

    log_level: str = "INFO"
    log_json: bool = True

    error_type_base_url: str = "https://errors.travelbuddy.app/"
    cors_allowed_origins: list[str] = Field(default_factory=list)

    cursor_signing_key: SecretStr = SecretStr(_DEV_CURSOR_KEY)
    cursor_ttl_seconds: int = Field(default=3600, ge=60, le=86400)

    # Platform access tokens (architecture section 8). Ed25519 private key in PEM (PKCS#8).
    # Outside development/test it is required; in development/test a deterministic,
    # clearly-labelled development key is derived when it is absent.
    platform_jwt_private_key: SecretStr | None = None
    platform_jwt_key_id: str = Field(default="platform-1", min_length=1, max_length=64)
    access_token_ttl_seconds: int = Field(default=900, ge=60, le=3600)

    # Client bootstrap (GET /v1/client-config).
    public_site_url: str = Field(default="http://localhost:3000", pattern=r"^https?://[^\s/]+")
    # This API's own public address, e.g. https://travel-buddy-api-production.vercel.app. Lets
    # destinations without an editorial cover use a Commons photo through the photo proxy.
    public_api_url: str | None = Field(default=None, pattern=r"^https?://[^\s/]+/?$")
    min_supported_app_version: str = Field(default="0.1.0", pattern=r"^\d+\.\d+\.\d+$")
    latest_app_version: str = Field(default="0.1.0", pattern=r"^\d+\.\d+\.\d+$")
    # A mailbox the operator reads: shown in the apps' Help screen, the store listings (App
    # Store 1.5) and personal-data exports.
    support_email: str = Field(default=_SAMPLE_SUPPORT_EMAIL, pattern=r"^[^@\s]+@[^@\s]+$")
    # Public help page; unset until it is published, so no client links to a missing page.
    support_url: str = Field(default="", pattern=r"^(https://[^\s]+)?$")
    # Social sign-in providers enabled in the IdP (Supabase Auth), as a JSON list in env, e.g.
    # AUTH_SOCIAL_PROVIDERS='["apple", "google"]'. The apps show a button per listed provider
    # (AUTH-002, AUTH-003); list one only after configuring it in Supabase.
    auth_social_providers: list[Literal["apple", "google"]] = Field(default_factory=list)

    # JSON object in env, e.g. FEATURE_FLAGS='{"traveler_discovery": true}'.
    # Unknown flag names are rejected at boot by FeatureFlags.
    feature_flags: dict[str, bool] = Field(default_factory=dict)

    # DB-IP "IP to City Lite" database (MMDB) behind the Companions map's approximate starting
    # point (LOC-010, ADR-0030). The container image sets it; unset, the endpoint answers
    # location_unresolvable and the app asks the traveller to choose a city.
    ip_geolocation_db: Path | None = None

    # Durable jobs and the outbox relay (BL-1.09, ADR-0004).
    # Shared secret for /internal/jobs/tick; Vercel Cron sends "Authorization: Bearer
    # $CRON_SECRET". Unset = endpoint disabled (404).
    cron_secret: SecretStr | None = None
    # Serverless deployments have no worker: after a response that recorded outbox events, run a
    # short bounded tick (best effort; cron ticks and workers are the safety net).
    jobs_inline_after_response: bool = False
    jobs_inline_budget_seconds: float = Field(default=2.0, gt=0, le=10)
    jobs_tick_budget_seconds: float = Field(default=8.0, gt=0, le=55)

    # Rate limiting (BL-1.15, docs/05 §5). "auto": off in test, in-memory in development, Redis
    # when REDIS_URL is set, otherwise PostgreSQL (serverless deployments without Redis).
    rate_limit_store: Literal["auto", "memory", "redis", "postgres", "disabled"] = "auto"
    # JSON: bucket → "count/seconds[, count/seconds]", e.g. RATE_LIMITS='{"write": "200/60"}'.
    rate_limits: dict[str, str] = Field(default_factory=dict)
    # Use the edge's X-Real-IP / X-Forwarded-For as the client IP. Defaults to true on Vercel, which
    # sets and overwrites both headers.
    trust_proxy_headers: bool | None = None
    running_on_vercel: bool = Field(default=False, validation_alias="VERCEL")
    # Shared with the web BFF, which forwards the browser's IP in X-TB-Client-IP together with this
    # secret in X-TB-Forwarding-Secret (otherwise every web user shares the BFF's egress IP).
    client_ip_forwarding_secret: SecretStr | None = None

    # Realtime gateway (BL-3.04, docs/06, ADR-0023, ADR-0033). "auto": in-process in development
    # and test; elsewhere Redis fanout when REDIS_URL is set, otherwise PostgreSQL LISTEN/NOTIFY
    # (in-process behind a transaction pooler, which can't LISTEN).
    realtime_bus: Literal["auto", "memory", "redis", "postgres"] = "auto"
    # False where sockets can be opened but events can't reach them: serverless hosts (Vercel)
    # with the in-process bus run each socket in its own instance. The gateway then closes every
    # connection with 4012 so clients stop trying and keep polling (docs/06 §9).
    realtime_gateway_enabled: bool = True
    realtime_auth_timeout_seconds: float = Field(default=5.0, gt=0, le=30)
    realtime_idle_timeout_seconds: float = Field(default=60.0, gt=0, le=600)

    # Push (BL-3.06). "auto": record pushes in memory in development and test (nothing leaves
    # the process), the Expo push service elsewhere. EXPO_ACCESS_TOKEN is optional (enhanced
    # push security in the Expo dashboard).
    push_provider: Literal["auto", "expo", "log", "disabled"] = "auto"
    expo_access_token: SecretStr | None = None
    # Web Push (BL-3.16, NOTIF-005): VAPID private key (base64url scalar or PEM) and the contact
    # for push services (unset: SUPPORT_EMAIL).
    web_push_vapid_private_key: SecretStr | None = None
    web_push_vapid_subject: str | None = None

    # Stripe for web purchases (BL-3.14, ADR-0012). Unset: checkout, portal and webhooks give 503.
    # App Store signed data (BL-6.01): the app's bundle id and the pinned SHA-256 fingerprint(s)
    # of Apple Root CA - G3 (comma-separated hex). Both are needed to verify StoreKit 2
    # transactions and App Store Server Notifications; without them Apple answers 503.
    apple_bundle_id: str | None = None
    apple_root_ca_sha256: str | None = None
    # Google Play (BL-6.01): the app's package name and a service account JSON key with access
    # to the Play Developer API verify purchases; RTDN pushes also need the push subscription's
    # OIDC audience (this API's webhook URL) and its service account email. Unset: 503.
    google_play_package_name: str | None = None
    google_play_service_account_json: SecretStr | None = None
    google_pubsub_audience: str | None = None
    google_pubsub_service_account: str | None = None
    # Stripe (ADR-0012, ADR-0031). Production takes a live key (sk_live_/rk_live_, ideally a
    # restricted key) and every other environment a test key; the webhook then accepts only
    # events of the same mode. The API version pins the shape of everything we read.
    stripe_secret_key: SecretStr | None = None
    stripe_webhook_secret: SecretStr | None = None
    stripe_api_base: str = "https://api.stripe.com"
    stripe_api_version: str = Field(
        default="2025-02-24.acacia", pattern=r"^\d{4}-\d{2}-\d{2}(\.[a-z]+)?$"
    )
    # Customer Portal configuration for portal sessions; unset uses the account's default
    # (stripe_setup reports an id to put here when the account has no default yet).
    stripe_portal_configuration: str | None = Field(default=None, pattern=r"^bpc_[A-Za-z0-9]+$")
    # A partial refund keeps what was bought unless this is on; a full one always revokes it.
    stripe_partial_refund_revokes: bool = False
    # A second web subscription to the same plan is cancelled; refund its first payment too.
    stripe_refund_duplicates: bool = True

    # Place photos from Wikimedia Commons (DEST-007). Wikimedia asks API clients to give a contact
    # (https://w.wiki/4wJS): the operator's website or address goes here. Unset: no place photos.
    wikimedia_contact: str | None = Field(default=None, min_length=6, max_length=200)

    # Group voice rooms (ADR-0039): a LiveKit project (LiveKit Cloud or self-hosted). The URL is
    # what apps connect to (wss://…); key and secret sign their join tokens and verify LiveKit's
    # webhooks. Unset: voice rooms answer 503 voice_unavailable.
    livekit_url: str | None = Field(default=None, pattern=r"^wss?://[^\s/]+(/[^\s]*)?$")
    livekit_api_key: str | None = Field(default=None, min_length=3, max_length=100)
    livekit_api_secret: SecretStr | None = None

    # AI orchestration (BL-4.02, ADR-0024). "auto": Claude when ANTHROPIC_API_KEY is set, the
    # deterministic fake in development and test, otherwise disabled (503 ai_unavailable).
    ai_provider: Literal["auto", "anthropic", "fake", "disabled"] = "auto"
    anthropic_api_key: SecretStr | None = None
    anthropic_base_url: str | None = None
    ai_itinerary_model: str = "claude-opus-5-5"
    ai_itinerary_effort: Literal["low", "medium", "high", "xhigh", "max"] = "medium"
    ai_itinerary_max_tokens: int = Field(default=16000, ge=1024, le=64000)
    ai_timeout_seconds: float = Field(default=180.0, gt=0, le=600)
    ai_translation_model: str = "claude-opus-5-5"
    ai_translation_effort: Literal["low", "medium", "high", "xhigh", "max"] = "low"
    ai_judge_model: str = "claude-opus-5-5"
    ai_judge_effort: Literal["low", "medium", "high", "xhigh", "max"] = "low"
    # Assistant chat (AI-006): short conversational turns; low effort keeps replies quick.
    ai_assistant_model: str = "claude-opus-5-5"
    ai_assistant_effort: Literal["low", "medium", "high", "xhigh", "max"] = "low"
    # Server-side refusal fallback (`fallbacks: "default"`, Claude API only; off for proxies).
    ai_refusal_fallback: bool = True
    # Global spend circuit breaker (AI-009): new generations stop once today's spend (UTC) reaches
    # this; 0 stops them all. Provider breaker: that many failures in a row open it (cooldown).
    ai_daily_budget_usd: float = Field(default=25.0, ge=0)
    ai_breaker_failures: int = Field(default=5, ge=1, le=100)
    ai_breaker_cooldown_seconds: float = Field(default=120.0, gt=0, le=3600)

    # Offline packages (BL-4.08): Ed25519 PEM that signs manifests; clients get the public key from
    # GET /v1/client-config. Unset outside development/test: licensing and manifests answer 503.
    offline_manifest_private_key: SecretStr | None = None
    offline_manifest_key_id: str = "offline-1"
    # Offline map regions (ADR-0041), read by the packaging command only: the Protomaps daily
    # build ({date} = YYYYMMDD, tried from today back a week), the font server of the style's
    # glyphs, the highest zoom packed (the build stops at 15) and the most tiles one pack holds
    # (larger areas lose zoom levels from the top, down to 12).
    protomaps_build_url: str = Field(
        default="https://build.protomaps.com/{date}.pmtiles", pattern=r"^https://[^\s]+$"
    )
    map_glyphs_url: str = Field(
        default="https://protomaps.github.io/basemaps-assets/fonts/{fontstack}/{range}.pbf",
        pattern=r"^https://[^\s]*\{fontstack\}[^\s]*\{range\}[^\s]*$",
    )
    map_pack_max_zoom: int = Field(default=15, ge=10, le=15)
    map_pack_max_tiles: int = Field(default=6000, ge=100, le=100_000)

    # Walking route previews (GUIDE-003, ADR-0041): OpenRouteService's foot-walking profile with
    # the operator's key, which never reaches a device. Unset: 503 routing_unavailable, and
    # client-config tells the apps to hide route previews.
    ors_api_key: SecretStr | None = None
    ors_base_url: str = Field(
        default="https://api.openrouteservice.org", pattern=r"^https://[^\s]+[^/\s]$"
    )

    # Development-only adapters (never allowed in staging/production).
    dev_idp_enabled: bool = False
    dev_billing_enabled: bool = False

    @property
    def is_production_like(self) -> bool:
        return not self.app_env.allows_dev_adapters

    @property
    def trusts_proxy_headers(self) -> bool:
        if self.trust_proxy_headers is not None:
            return self.trust_proxy_headers
        return self.running_on_vercel

    @property
    def resolved_rate_limit_store(self) -> str:
        if self.rate_limit_store != "auto":
            return self.rate_limit_store
        if self.app_env is AppEnv.TEST:
            return "disabled"
        if self.app_env is AppEnv.DEVELOPMENT:
            return "memory"
        return "redis" if self.redis_url else "postgres"

    @property
    def resolved_realtime_bus(self) -> str:
        if self.realtime_bus != "auto":
            return self.realtime_bus
        if self.app_env in (AppEnv.TEST, AppEnv.DEVELOPMENT):
            return "memory"
        if self.redis_url:
            return "redis"
        return "memory" if self.database_transaction_pooler else "postgres"

    @property
    def resolved_push_provider(self) -> str:
        if self.push_provider != "auto":
            return self.push_provider
        return "log" if self.app_env in (AppEnv.TEST, AppEnv.DEVELOPMENT) else "expo"

    @property
    def resolved_ai_provider(self) -> str:
        if self.ai_provider != "auto":
            return self.ai_provider
        if self.anthropic_api_key is not None:
            return "anthropic"
        return "fake" if self.app_env in (AppEnv.TEST, AppEnv.DEVELOPMENT) else "disabled"

    @property
    def expose_api_docs(self) -> bool:
        return self.app_env.allows_dev_adapters

    @model_validator(mode="after")
    def _guard_production(self) -> Settings:
        if self.app_env.allows_dev_adapters:
            return self
        problems: list[str] = []
        if self.dev_idp_enabled:
            problems.append("DEV_IDP_ENABLED must be false outside development/test")
        if self.dev_billing_enabled:
            problems.append("DEV_BILLING_ENABLED must be false outside development/test")
        if self.ai_provider == "fake":
            problems.append("AI_PROVIDER=fake is only allowed in development/test")
        if self.ai_provider == "anthropic" and self.anthropic_api_key is None:
            problems.append("AI_PROVIDER=anthropic needs ANTHROPIC_API_KEY")
        key = self.cursor_signing_key.get_secret_value()
        if key == _DEV_CURSOR_KEY or len(key) < _MIN_SECRET_LENGTH:
            problems.append(
                f"CURSOR_SIGNING_KEY must be a non-default secret of >= {_MIN_SECRET_LENGTH} chars"
            )
        if self.cron_secret is not None and len(self.cron_secret.get_secret_value()) < (
            _MIN_SECRET_LENGTH
        ):
            problems.append(f"CRON_SECRET must be >= {_MIN_SECRET_LENGTH} chars when set")
        if self.resolved_rate_limit_store in ("memory", "disabled"):
            problems.append(
                "RATE_LIMIT_STORE must be redis or postgres outside development/test (SAFE-005)"
            )
        secret = self.client_ip_forwarding_secret
        if secret is not None and len(secret.get_secret_value()) < _MIN_SECRET_LENGTH:
            problems.append(
                f"CLIENT_IP_FORWARDING_SECRET must be >= {_MIN_SECRET_LENGTH} chars when set"
            )
        if self.platform_jwt_private_key is None:
            problems.append(
                "PLATFORM_JWT_PRIVATE_KEY (Ed25519 PEM) is required outside development/test"
            )
        # The LiveKit secret signs voice-room join tokens and verifies LiveKit's webhooks: the
        # local `livekit-server --dev` pair (devkey/secret) would let anyone mint them.
        if self.livekit_api_secret is not None:
            lk_secret = self.livekit_api_secret.get_secret_value()
            if lk_secret == _DEV_LIVEKIT_SECRET or len(lk_secret) < _MIN_SECRET_LENGTH:
                problems.append(
                    f"LIVEKIT_API_SECRET must be a non-default secret of >= {_MIN_SECRET_LENGTH}"
                    " chars outside development/test"
                )
        if self.livekit_api_key == _DEV_LIVEKIT_KEY:
            problems.append(
                "LIVEKIT_API_KEY must not be the development key outside development/test"
            )
        if self.app_env is AppEnv.PRODUCTION and self.support_email == _SAMPLE_SUPPORT_EMAIL:
            problems.append("SUPPORT_EMAIL must be a mailbox you read, not the sample address")
        if problems:
            raise ValueError("; ".join(problems))
        return self

    @model_validator(mode="after")
    def _separate_stripe_modes(self) -> Settings:
        """Test and live money never mix (BILL-012): a live key only in production."""
        if self.stripe_secret_key is None:
            return self
        key = self.stripe_secret_key.get_secret_value()
        live = key.startswith(("sk_live_", "rk_live_"))
        test = key.startswith(("sk_test_", "rk_test_"))
        if not (live or test):
            raise ValueError("STRIPE_SECRET_KEY must be a Stripe secret or restricted key")
        if self.app_env is AppEnv.PRODUCTION and not live:
            raise ValueError("STRIPE_SECRET_KEY must be a live key in production")
        if self.app_env is not AppEnv.PRODUCTION and live:
            raise ValueError("STRIPE_SECRET_KEY must be a test key outside production")
        return self

    @model_validator(mode="after")
    def _validate_rate_limits(self) -> Settings:
        from app.core.ratelimit.policy import RatePolicy

        RatePolicy.build(self.rate_limits)  # unknown buckets or malformed limits fail at boot
        return self


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
