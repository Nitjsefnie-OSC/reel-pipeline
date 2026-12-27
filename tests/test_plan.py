import json
import subprocess
import sys
from pathlib import Path
from typing import Any

import pytest
from pydantic import ValidationError

import studio_api.plan as plan_module
from studio_api.plan import PLAN_VERSION, PlanVersionError, load_plan, plan_problems

FINDINGS = {
    "oneLiner": "A phone that lasts the weekend.",
    "audience": "people on the move",
    "problem": "phones die by Saturday",
    "features": [{"name": "Battery", "detail": "48 h", "proofShot": "a weekend", "sources": ["U1"]}],
    "proofPoints": [{"claim": "Two days on one charge.", "sources": ["U1"]}],
    "tone": "calm",
}
STORY = {
    "message": "Two days, one charge.",
    "hook": "We didn't pack a charger.",
    "arc": ["hook", "proof", "close"],
    "cta": "Meet Arden One.",
    "format": "launch",
    "targetSec": 6,
    "styleNotes": "",
}


def shot(i: str, sec: float | None = 2.0, beats: float | None = None, layers: Any = None) -> dict[str, Any]:
    s: dict[str, Any] = {"id": i, "layers": layers if layers is not None else [{"block": "legacy.end-card"}]}
    if sec is not None:
        s["durSec"] = sec
    if beats is not None:
        s["durBeats"] = beats
    return s


def plan(**over: Any) -> dict[str, Any]:
    p: dict[str, Any] = {
        "project": "demo",
        "format": {"aspect": "9:16", "fps": 30},
        "findings": FINDINGS,
        "story": STORY,
        "shots": [shot("s1"), shot("s2"), shot("s3")],
    }
    p.update(over)
    return p


def test_a_valid_plan_loads_with_no_problems() -> None:
    p = load_plan(plan())
    assert p.schema_version == PLAN_VERSION
    assert plan_problems(p) == []


def test_unknown_keys_are_rejected() -> None:
    with pytest.raises(ValidationError):
        load_plan(plan(extra="nope"))


def test_a_plan_without_a_version_is_read_as_v1() -> None:
    assert load_plan(plan()).schema_version == 1


def test_a_newer_version_than_the_code_knows_is_refused() -> None:
    with pytest.raises(PlanVersionError, match="newer"):
        load_plan(plan(schemaVersion=PLAN_VERSION + 1))


@pytest.mark.parametrize("bad", [True, None, 0, -1, 1.5, "1"])
def test_a_version_that_is_not_a_whole_number_from_1_is_refused(bad: Any) -> None:
    with pytest.raises(PlanVersionError, match="whole number"):
        load_plan(plan(schemaVersion=bad))


@pytest.mark.parametrize(
    "field", [{"durSec": -1}, {"durBeats": -4}, {"durSec": float("inf")}, {"durSec": float("nan")}]
)
def test_negative_lengths_are_refused(field: dict[str, Any]) -> None:
    with pytest.raises(ValidationError):
        load_plan(plan(shots=[{"id": "s1", "layers": [{"block": "x"}], **field}], music={"bpm": 120}))
    with pytest.raises(ValidationError):
        load_plan(plan(music={"bpm": -120}))


def test_the_schema_uses_standard_keywords() -> None:
    from studio_api.models import json_schemas

    text = json.dumps(json_schemas()["plan.v1.json"])
    assert '"gt"' not in text and "exclusiveMinimum" in text


def test_older_versions_migrate_step_by_step(monkeypatch: pytest.MonkeyPatch) -> None:
    class Echo:  # stands in for the v2 model so only the migration loop is tested
        @staticmethod
        def model_validate(d: dict[str, Any]) -> dict[str, Any]:
            return d

    monkeypatch.setattr(plan_module, "PLAN_VERSION", 2)
    monkeypatch.setattr(plan_module, "MIGRATIONS", {1: lambda d: {**d, "brand": "migrated"}})
    monkeypatch.setattr(plan_module, "Plan", Echo)
    out: Any = plan_module.load_plan(plan())
    assert out["schemaVersion"] == 2 and out["brand"] == "migrated"


def test_layout_problems_are_reported() -> None:
    p = load_plan(
        plan(
            shots=[
                shot("s1", sec=3),
                shot("s1", sec=0.3),  # duplicate id, too short
                shot("s3", sec=None),  # no length
                shot("s4", sec=2, beats=4),  # both lengths
                shot("s5", layers=[]),  # no layers
            ]
        )
    )
    text = "\n".join(plan_problems(p))
    assert 'duplicate shot id "s1"' in text
    assert "shorter than 0.6 s" in text
    assert "s3: give exactly one of durSec or durBeats" in text
    assert "s4: give exactly one of durSec or durBeats" in text
    assert "s5: no layers" in text


def test_total_length_must_be_near_the_target() -> None:
    long = load_plan(plan(shots=[shot("s1", sec=5), shot("s2", sec=5)]))  # 10 s for a 6 s target
    assert any("total 10.0 s is outside 85-115% of 6 s" in x for x in plan_problems(long))


def test_exactly_115_percent_passes_despite_float_rounding() -> None:
    edge = load_plan(plan(shots=[shot("s1", sec=3.45), shot("s2", sec=3.45)]))  # 6.9 s = 115% of 6 s
    assert plan_problems(edge) == []


def test_target_and_fps_must_be_positive() -> None:
    for bad in (0, float("inf")):
        p = load_plan(plan(story={**STORY, "targetSec": bad}, shots=[]))
        assert any("targetSec must be above 0" in x for x in plan_problems(p))
    with pytest.raises(ValidationError):
        load_plan(plan(format={"aspect": "9:16", "fps": 0}))


def test_feed_ratio_and_fractional_fps_load() -> None:
    p = load_plan(plan(format={"aspect": "4:5", "fps": 29.97}))
    assert p.format.aspect == "4:5" and p.format.fps == 29.97


def test_beats_need_a_tempo_and_count_toward_the_total() -> None:
    no_tempo = load_plan(plan(shots=[shot("s1", sec=None, beats=12)]))
    assert any("durBeats needs music.bpm" in x for x in plan_problems(no_tempo))
    timed = load_plan(plan(shots=[shot("s1", sec=None, beats=12)], music={"bpm": 120}))  # 12 beats = 6 s
    assert plan_problems(timed) == []


def test_check_command_exits_non_zero_on_problems(tmp_path: Path) -> None:
    good, bad = tmp_path / "good.json", tmp_path / "bad.json"
    good.write_text(json.dumps(plan()), "utf8")
    bad.write_text(json.dumps(plan(shots=[shot("s1", layers=[])])), "utf8")
    usage = subprocess.run([sys.executable, "-m", "studio_api.plan"], capture_output=True, text=True)
    assert usage.returncode == 2 and "check <plan.json>" in usage.stdout
    run = [sys.executable, "-m", "studio_api.plan", "check"]
    assert subprocess.run([*run, str(good)], capture_output=True).returncode == 0
    out = subprocess.run([*run, str(bad)], capture_output=True, text=True)
    assert out.returncode == 1
    assert "no layers" in out.stdout
    for broken in ("{not json", "[]", "null", json.dumps(plan(schemaVersion=99)), json.dumps(plan(extra=1))):
        bad.write_text(broken, "utf8")
        out = subprocess.run([*run, str(bad)], capture_output=True, text=True)
        assert out.returncode == 2 and "cannot read" in out.stdout and "Traceback" not in out.stderr
    bad.write_bytes(b"\xff\xfe{")  # not UTF-8
    assert subprocess.run([*run, str(bad)], capture_output=True).returncode == 2
    assert subprocess.run([*run, str(tmp_path / "missing.json")], capture_output=True).returncode == 2
