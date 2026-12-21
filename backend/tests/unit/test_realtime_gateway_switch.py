"""REALTIME_GATEWAY_ENABLED=false: sockets close with 4012 so clients poll (docs/06 §9)."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from app.main import create_app
from tests.conftest import make_identity_settings, make_settings

PROTOCOL = "travelbuddy.v1"


async def _ok() -> bool:
    return True


@pytest.mark.req("DM-003")
@pytest.mark.parametrize("subprotocols", [[PROTOCOL], []])
def test_a_disabled_gateway_closes_every_socket_with_4012(subprotocols: list[str]) -> None:
    application = create_app(
        make_settings(realtime_gateway_enabled=False),
        identity_settings=make_identity_settings(),
        readiness_checks={"database": _ok, "redis": _ok},
    )
    with (
        TestClient(application) as client,
        client.websocket_connect("/v1/realtime", subprotocols=subprotocols) as ws,
    ):
        with pytest.raises(WebSocketDisconnect) as closed:
            ws.receive_json()
        assert closed.value.code == 4012


def test_the_gateway_is_on_by_default() -> None:
    assert make_settings().realtime_gateway_enabled is True
