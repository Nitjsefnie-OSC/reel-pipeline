"""Edit operations on plan.json: the one way reviews, notes and the local writer change a plan.

apply_ops(plan, ops, base_hash) applies a list all-or-nothing and returns a new plan dict; the input is never
changed. base_hash must be the plan's current hash, so an edit made on an older copy is refused as a conflict.
"""

from __future__ import annotations

import copy
import re
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, JsonValue, TypeAdapter, ValidationError

from studio_api.models import Plan, Shot, storyboard_hash, to_json
from studio_api.plan import migrate_plan, plan_problems


class PlanOpError(ValueError):
    pass


class PlanConflict(PlanOpError):
    pass


def plan_hash(plan: dict[str, Any]) -> str:
    return storyboard_hash(plan)  # the studio's stable content hash; it works on any JSON object


class _Op(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True, strict=True)  # "2" and true are not indexes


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


def _kind(problem: str) -> str:
    """A problem without its numbers ("s2: 0.40 s is shorter..." -> "s2: # s is shorter..."), so a shot made
    better but not yet fixed is the same problem, not a new one. The shot id before ": " is kept whole."""
    shot, sep, rest = problem.partition(": ")
    return shot + sep + re.sub(r"\d+(\.\d+)?", "#", rest) if sep else problem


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
        try:  # later ops in the list rely on its id and layers
            new = to_json(Shot.model_validate(op.shot, strict=True))  # file form: camelCase, only keys given
        except ValidationError as e:
            raise PlanOpError(f"insert: not a valid shot: {e}") from e
        if any(s["id"] == new["id"] for s in shots):
            raise PlanOpError(f'shot id "{new["id"]}" is taken')
        if not 0 <= op.at <= len(shots):
            raise PlanOpError(f"insert at {op.at}: must be 0-{len(shots)}")
        shots.insert(op.at, new)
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
        out = migrate_plan(copy.deepcopy(plan))  # edits work on the current version of the plan
        before = {_kind(p) for p in plan_problems(Plan.model_validate(out, strict=True), length=False)}
    except ValueError as e:
        raise PlanOpError(f"the plan is invalid before any edit: {e}") from e
    try:
        parsed = OPS.validate_python(ops)
    except ValidationError as e:
        raise PlanOpError(f"bad operation: {e}") from e
    for op in parsed:
        _apply(out["shots"], op)
    try:  # the result must be valid with the types it is saved with ("3" is not a number, true is not 1)
        problems = plan_problems(Plan.model_validate(out, strict=True), length=False)
    except ValueError as e:  # ValidationError is a ValueError
        raise PlanOpError(f"the edit makes an invalid plan: {e}") from e
    new = [p for p in problems if _kind(p) not in before]  # problems already there don't block other edits
    if new:  # unrenderable; the total-length check stays advice while editing
        raise PlanOpError(f"the edit makes an unrenderable plan: {'; '.join(new)}")
    return out
