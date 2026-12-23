"""``/v1/wallet``: my coins and their history (ADR-0042). Packs are sold through
``/v1/billing`` (store purchases, web checkout); spending happens where the coins are used
(groups, games)."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import JSONResponse

from app.core.feature_flags import Flag, gate
from app.core.security.authn import get_principal
from app.core.security.principal import Principal
from app.modules.wallet.schemas import CoinEntryPage, WalletOut
from app.modules.wallet.service import WalletService

router = APIRouter(prefix="/v1/wallet", tags=["wallet"], dependencies=gate(Flag.COINS))

CurrentPrincipal = Annotated[Principal, Depends(get_principal)]
NO_STORE = {"Cache-Control": "no-store"}


def _service(request: Request) -> WalletService:
    service: WalletService = request.app.state.wallet_service
    return service


@router.get("", response_model=WalletOut)
async def get_wallet(request: Request, principal: CurrentPrincipal) -> JSONResponse:
    """My balance and what things cost in coins."""
    out = await _service(request).wallet(principal.user_id)
    return JSONResponse(out.model_dump(mode="json"), headers=NO_STORE)


@router.get("/entries", response_model=CoinEntryPage)
async def list_coin_entries(
    request: Request,
    principal: CurrentPrincipal,
    cursor: Annotated[str | None, Query(max_length=2048)] = None,
    limit: Annotated[int | None, Query(ge=1, le=100)] = None,
) -> JSONResponse:
    """My coin history, newest first: packs bought, rewards, prizes and group costs."""
    page = await _service(request).entries(principal.user_id, cursor=cursor, limit=limit)
    return JSONResponse(page.model_dump(mode="json"), headers=NO_STORE)
