"""Edit operations on plan.json: the one way reviews, notes and the local writer change a plan.

apply_ops(plan, ops, base_hash) applies a list all-or-nothing and returns a new plan dict; the input is never
changed. base_hash must be the plan's current hash, so an edit made on an older copy is refused as a conflict.
"""

from __future__ import annotations

import copy
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, JsonValue, TypeAdapter, ValidationError

from studio_api.models import Plan, storyboard_hash
from studio_api.plan import load_plan


class PlanOpError(ValueError):
    pass


class PlanConflict(PlanOpError):
    pass


def plan_hash(plan: dict[str, Any]) -> str:
    return storyboard_hash(plan)  # the studio's stable content hash; it works on any JSON object


class _Op(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)


class Set(_Op):
    op: Literal["set"]
    shot: str
    field: Literal["say", "proves", "beat", "durSec", "durBeats"]
    value: JsonValue


class SetParam(_Op):
    op: Literal["setParam"]
    shot: str
    layer: int
    key: str
    value: JsonValue  # null removes the param


class SetBlock(_Op):
    op: Literal["setBlock"]
    shot: str
    layer: int
    block: str


class SwapAsset(_Op):
    op: Literal["swapAsset"]
    shot: str
    layer: int
    asset: str


class Move(_Op):
    op: Literal["move"]
    shot: str
    to: int


class Insert(_Op):
    op: Literal["insert"]
    at: int
    shot: dict[str, JsonValue]


class Remove(_Op):
    op: Literal["remove"]
    shot: str


Op = Annotated[Set | SetParam | SetBlock | SwapAsset | Move | Insert | Remove, Field(discriminator="op")]
OPS: TypeAdapter[list[Op]] = TypeAdapter(list[Op])


def _find(shots: list[dict[str, Any]], sid: str) -> int:
    for i, s in enumerate(shots):
        if s["id"] == sid:
            return i
    raise PlanOpError(f'no shot "{sid}"')


def _layer(shot: dict[str, Any], i: int) -> dict[str, Any]:
    if not 0 <= i < len(shot["layers"]):
        raise PlanOpError(f'shot "{shot["id"]}" has no layer {i}')
    layer: dict[str, Any] = shot["layers"][i]
    return layer


def _apply(shots: list[dict[str, Any]], op: Op) -> None:
    if isinstance(op, Insert):
        if any(s["id"] == op.shot.get("id") for s in shots):
            raise PlanOpError(f'shot id "{op.shot.get("id")}" is taken')
        if not 0 <= op.at <= len(shots):
            raise PlanOpError(f"insert at {op.at}: must be 0-{len(shots)}")
        shots.insert(op.at, dict(op.shot))
        return
    i = _find(shots, op.shot)
    if isinstance(op, Set):
        shots[i][op.field] = op.value
        if op.field in ("durSec", "durBeats"):  # a shot has exactly one length
            shots[i].pop("durBeats" if op.field == "durSec" else "durSec", None)
    elif isinstance(op, SetParam):
        layer = _layer(shots[i], op.layer)
        if op.value is None:
            layer.get("params", {}).pop(op.key, None)  # removing an absent param changes nothing
        else:
            layer.setdefault("params", {})[op.key] = op.value
    elif isinstance(op, SetBlock):
        _layer(shots[i], op.layer)["block"] = op.block
    elif isinstance(op, SwapAsset):
        _layer(shots[i], op.layer)["asset"] = op.asset
    elif isinstance(op, Move):
        if not 0 <= op.to < len(shots):
            raise PlanOpError(f"move to {op.to}: must be 0-{len(shots) - 1}")
        shots.insert(op.to, shots.pop(i))
    else:
        shots.pop(i)


def apply_ops(plan: dict[str, Any], ops: list[dict[str, Any]], base_hash: str) -> dict[str, Any]:
    if plan_hash(plan) != base_hash:
        raise PlanConflict("the plan changed since it was read: reload it and redo the edit")
    try:
        load_plan(plan)
    except ValueError as e:
        raise PlanOpError(f"the plan is invalid before any edit: {e}") from e
    try:
        parsed = OPS.validate_python(ops)
    except ValidationError as e:
        raise PlanOpError(f"bad operation: {e}") from e
    out = copy.deepcopy(plan)
    for op in parsed:
        _apply(out["shots"], op)
    try:
        load_plan(out)  # the result must still be a valid plan, with the types it is saved with:
        Plan.model_validate(out, strict=True)  # strict: "3" is not a number and true is not 1
    except ValueError as e:  # ValidationError and PlanVersionError are ValueErrors
        raise PlanOpError(f"the edit makes an invalid plan: {e}") from e
    return out
