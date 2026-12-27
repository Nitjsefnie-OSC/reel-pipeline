import copy
import json
from typing import Any

import pytest
from test_plan import plan, shot  # pytest puts tests/ on sys.path

from studio_api.plan_ops import PlanConflict, PlanOpError, apply_ops, plan_hash


def base() -> dict[str, Any]:
    p = plan(shots=[shot("s1"), shot("s2"), shot("s3")])
    p["shots"][0]["layers"] = [{"block": "legacy.stat", "params": {"value": "48 h"}, "asset": "clip-1"}]
    return p


def run(p: dict[str, Any], *ops: dict[str, Any]) -> dict[str, Any]:
    return apply_ops(p, list(ops), plan_hash(p))


def test_set_changes_a_shot_field() -> None:
    out = run(base(), {"op": "set", "shot": "s2", "field": "say", "value": "Still going."})
    assert out["shots"][1]["say"] == "Still going."


def test_set_switches_between_seconds_and_beats() -> None:
    p = base()
    p["music"] = {"bpm": 120}
    out = run(p, {"op": "set", "shot": "s1", "field": "durBeats", "value": 4})
    assert out["shots"][0]["durBeats"] == 4 and "durSec" not in out["shots"][0]


def test_layer_operations() -> None:
    out = run(
        base(),
        {"op": "setParam", "shot": "s1", "layer": 0, "key": "value", "value": "2 days"},
        {"op": "setParam", "shot": "s1", "layer": 0, "key": "unit", "value": None},  # absent: no-op
        {"op": "swapAsset", "shot": "s1", "layer": 0, "asset": "clip-2"},
        {"op": "setBlock", "shot": "s1", "layer": 0, "block": "legacy.end-card"},
    )
    assert out["shots"][0]["layers"][0] == {
        "block": "legacy.end-card",
        "params": {"value": "2 days"},
        "asset": "clip-2",
    }
    removed = run(out, {"op": "setParam", "shot": "s1", "layer": 0, "key": "value", "value": None})
    assert removed["shots"][0]["layers"][0]["params"] == {}


def test_move_insert_remove() -> None:
    out = run(
        base(),
        {"op": "move", "shot": "s3", "to": 0},
        {"op": "insert", "at": 1, "shot": shot("s4")},
        {"op": "remove", "shot": "s2"},
    )
    assert [s["id"] for s in out["shots"]] == ["s3", "s4", "s1"]


def test_removing_an_absent_param_changes_nothing() -> None:
    p = base()
    p["shots"][1]["layers"] = [{"block": "legacy.stat"}]  # no params key
    out = run(p, {"op": "setParam", "shot": "s2", "layer": 0, "key": "k", "value": None})
    assert plan_hash(out) == plan_hash(p)


def test_an_invalid_input_plan_is_an_op_error() -> None:
    p = base()
    del p["shots"][0]["layers"]
    with pytest.raises(PlanOpError, match="before any edit"):
        run(p, {"op": "remove", "shot": "s2"})


def test_a_short_total_is_advice_but_no_shots_is_refused() -> None:
    out = run(base(), {"op": "remove", "shot": "s1"}, {"op": "remove", "shot": "s2"})  # 2 s of a 6 s target
    assert [s["id"] for s in out["shots"]] == ["s3"]
    with pytest.raises(PlanOpError, match="no shots"):
        run(out, {"op": "remove", "shot": "s3"})


def test_a_problem_already_in_the_plan_does_not_block_other_edits() -> None:
    p = base()
    p["shots"][1]["durSec"] = 0.3  # already too short
    out = run(p, {"op": "set", "shot": "s1", "field": "say", "value": "fine"})
    assert out["shots"][0]["say"] == "fine"


def test_improving_a_problem_shot_is_allowed_but_breaking_another_is_not() -> None:
    p = base()
    p["shots"][1]["durSec"] = 0.3
    out = run(p, {"op": "set", "shot": "s2", "field": "durSec", "value": 0.4})  # better, not yet fixed
    assert out["shots"][1]["durSec"] == 0.4
    with pytest.raises(PlanOpError, match=r"s1: 0\.20 s is shorter"):
        run(p, {"op": "set", "shot": "s1", "field": "durSec", "value": 0.2})  # a new shot with the problem


def test_a_second_copy_of_an_existing_problem_is_refused() -> None:
    p = base()
    p["shots"][0]["layers"].append({"block": "legacy.missing"})  # s1: one unknown block already
    with pytest.raises(PlanOpError, match="unknown block"):
        run(p, {"op": "setBlock", "shot": "s1", "layer": 0, "block": "legacy.missing"})


def test_a_shot_id_with_a_colon_does_not_hide_a_new_problem() -> None:
    p = base()
    p["shots"][0] = shot("part: 1", layers=[])
    with pytest.raises(PlanOpError, match="no layers"):
        run(
            p,
            {"op": "remove", "shot": "part: 1"},
            {"op": "insert", "at": 0, "shot": shot("part: 2", layers=[])},
        )


def test_a_snake_case_shot_can_change_its_length() -> None:
    p = base()
    p["shots"][1] = {"id": "s2", "layers": [{"block": "legacy.stat"}], "dur_sec": 2}
    out = run(p, {"op": "set", "shot": "s2", "field": "durSec", "value": 3})
    assert out["shots"][1] == {"id": "s2", "layers": [{"block": "legacy.stat"}], "durSec": 3}


@pytest.mark.parametrize("value", [float("nan"), {"deep": [float("inf")]}])
def test_non_finite_op_values_are_refused(value: Any) -> None:
    with pytest.raises(PlanOpError):
        run(base(), {"op": "setParam", "shot": "s1", "layer": 0, "key": "k", "value": value})


def test_a_loosely_typed_input_is_reported_as_the_plans_fault() -> None:
    p = base()
    p["format"]["fps"] = "30"
    with pytest.raises(PlanOpError, match="before any edit"):
        run(p, {"op": "set", "shot": "s1", "field": "say", "value": "x"})


def test_an_inserted_shot_is_stored_in_file_form() -> None:
    out = run(
        base(),
        {"op": "insert", "at": 0, "shot": {"id": "s9", "layers": [{"block": "legacy.stat"}], "dur_sec": 2}},
    )
    assert out["shots"][0] == {"id": "s9", "layers": [{"block": "legacy.stat"}], "durSec": 2}


def test_removing_the_last_shot_is_refused_even_with_a_bad_target() -> None:
    p = base()
    p["story"] = {**p["story"], "targetSec": 0}  # a copy: plan() shares STORY between tests
    with pytest.raises(PlanOpError, match="no shots"):
        run(p, {"op": "remove", "shot": "s1"}, {"op": "remove", "shot": "s2"}, {"op": "remove", "shot": "s3"})


def test_the_input_plan_is_never_changed() -> None:
    p = base()
    before = copy.deepcopy(p)
    run(p, {"op": "set", "shot": "s1", "field": "say", "value": "x"}, {"op": "remove", "shot": "s2"})
    assert p == before


def test_a_stale_hash_is_a_conflict() -> None:
    p = base()
    stale = plan_hash(p)
    p["shots"][0]["say"] = "someone else's edit"
    with pytest.raises(PlanConflict):
        apply_ops(p, [{"op": "remove", "shot": "s2"}], stale)


@pytest.mark.parametrize(
    "bad",
    [
        {"op": "set", "shot": "nope", "field": "say", "value": "x"},  # unknown shot
        {"op": "setParam", "shot": "s1", "layer": 5, "key": "k", "value": 1},  # no such layer
        {"op": "set", "shot": "s1", "field": "durSec", "value": -1},  # fails the schema
        {"op": "insert", "at": 0, "shot": shot("s2")},  # duplicate id
        {"op": "explode", "shot": "s1"},  # unknown op
        {"op": "set", "shot": "s1", "field": "durSec", "value": "3"},  # a string, not a number
        {"op": "set", "shot": "s1", "field": "durSec", "value": True},
        {"op": "move", "shot": "s1", "to": -1},
        {"op": "move", "shot": "s1", "to": 3},
        {"op": "insert", "at": -1, "shot": shot("s9")},
        {"op": "insert", "at": 4, "shot": shot("s9")},
        {"op": "insert", "at": 0, "shot": shot("s9", layers=[])},  # unrenderable: no layers
        {"op": "insert", "at": 0, "shot": {"layers": []}},  # no id
        {"op": "insert", "at": 0, "shot": {"id": "s9", "layers": ["not a layer"]}},
        {"op": "set", "shot": "s1", "field": "durSec", "value": None},  # no length left
        {"op": "set", "shot": "s1", "field": "durBeats", "value": 4},  # beats without music.bpm
        {"op": "move", "shot": "s1", "to": True},  # strict: true is not an index
        {"op": "setParam", "shot": "s1", "layer": 0.0, "key": "k", "value": 1},
    ],
)
def test_a_bad_op_changes_nothing(bad: dict[str, Any]) -> None:
    p = base()
    good = {"op": "set", "shot": "s1", "field": "say", "value": "applied first"}
    with pytest.raises(PlanOpError):
        apply_ops(p, [good, bad], plan_hash(p))
    assert p == base()


def test_the_published_ops_schema_accepts_every_op_and_refuses_unknown_ones() -> None:
    import jsonschema

    from studio_api.models import json_schemas

    schema = json_schemas()["plan_ops.v1.json"]
    text = json.dumps(schema)
    assert ('"gt"' not in text and '"discriminator"' not in text) or '"oneOf"' in text  # standard keywords
    ops = [
        {"op": "set", "shot": "s1", "field": "say", "value": "x"},
        {"op": "setParam", "shot": "s1", "layer": 0, "key": "k", "value": None},
        {"op": "setBlock", "shot": "s1", "layer": 0, "block": "legacy.stat"},
        {"op": "swapAsset", "shot": "s1", "layer": 0, "asset": "a"},
        {"op": "move", "shot": "s1", "to": 0},
        {"op": "insert", "at": 0, "shot": shot("s9")},
        {"op": "remove", "shot": "s1"},
    ]
    jsonschema.validate(ops, schema)
    with pytest.raises(jsonschema.ValidationError):
        jsonschema.validate([{"op": "explode", "shot": "s1"}], schema)
