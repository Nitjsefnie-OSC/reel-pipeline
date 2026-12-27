import json
from pathlib import Path
from typing import Any

import pytest

from studio_api.plan import load_plan, plan_problems
from studio_api.sequences import SEQUENCES
from studio_api.write import STEP_MODELS, next_step

PROMISE = "Yawning cools your brain"
OUTLINE = {
    "core_promise": PROMISE,
    "audience": "curious people",
    "problem": "everyone yawns and nobody knows why",
    "hook": "Why do we yawn?",
    "tone": "playful",
    "cta": "Follow for more why-questions",
    "target_sec": 30,
    "beats": [
        {"role": "hook", "idea": "ask the question"},
        {"role": "proof", "idea": "the cooling idea"},
        {"role": "close", "idea": "repeat the promise"},
    ],
}
SCRIPT = {
    "lines": [
        "Why do we yawn? Not because we are bored.",
        "A big breath of cool air chills the blood that flows to your head.",
        f"So next time you yawn, remember: {PROMISE}.",
    ]
}


def brief(tmp: Path, text: str = "a 30-second doodle-style explainer: why do we yawn?") -> Path:
    d = tmp / "yawn" / "write"
    d.mkdir(parents=True)
    (d / "brief.json").write_text(
        json.dumps({"brief": text, "aspect": "9:16", "seconds": 30, "seed": "s1", "model": "stub"}), "utf8"
    )
    return d


def answer(req: dict[str, Any]) -> Any:
    """A stub model: valid output for each step's schema."""
    step = req["step"]
    if step == "outline":
        return OUTLINE
    if step == "script":
        return SCRIPT
    if step == "choose":
        return {k: v["enum"][0] for k, v in req["schema"]["properties"].items()}
    return {k: {"shows": f"doodle for {k.split('.')[1]}"} for k in req["schema"]["properties"]}  # slots


def run(d: Path, model: Any = answer, limit: int = 12) -> tuple[dict[str, Any], list[str]]:
    steps = []
    for _ in range(limit):
        req = next_step(d)
        if "step" not in req:
            return req, steps
        steps.append(req["step"])
        (d / req["file"]).write_text(json.dumps(model(req)), "utf8")
    raise AssertionError(f"no end after {steps}")


def test_brief_to_valid_plan(tmp_path: Path) -> None:
    d = brief(tmp_path)
    done, steps = run(d)
    assert steps == ["outline", "script", "choose", "slots"]
    assert done["done"] and done["problems"] == []
    plan = load_plan(json.loads((d.parent / "plan.json").read_text("utf8")))
    assert plan_problems(plan) == []
    assert plan.story.core_promise == PROMISE and plan.drafted_by == "stub"
    assert [s.id for s in plan.shots] == [str(i + 1) for i in range(len(plan.shots))]
    assert [s.say for s in plan.shots if s.say] == SCRIPT["lines"]
    assert {s.beat for s in plan.shots} == {"hook", "proof", "close"}
    assert all(s.layers[0].params["shows"].startswith("doodle for") for s in plan.shots)


def test_schemas_come_from_models_and_constrain_choices(tmp_path: Path) -> None:
    d = brief(tmp_path)
    req = next_step(d)
    assert req["schema"]["properties"]["beats"]["maxItems"] == 6
    assert "$ref" not in json.dumps(req["schema"])  # inlined: Ollama's grammar gets one plain schema
    assert set(STEP_MODELS) >= {"outline", "script"}
    (d / "outline.json").write_text(json.dumps(OUTLINE), "utf8")
    assert next_step(d)["schema"]["properties"]["lines"]["minItems"] == 3
    (d / "script.json").write_text(json.dumps(SCRIPT), "utf8")
    choose = next_step(d)["schema"]["properties"]
    for key, role in zip(choose, ["hook", "proof", "close"], strict=True):
        assert choose[key]["enum"] and all(role in SEQUENCES[s].fits for s in choose[key]["enum"])


def test_resume_skips_finished_steps_and_bad_output_is_kept_and_retried(tmp_path: Path) -> None:
    d = brief(tmp_path)
    (d / "outline.json").write_text(json.dumps(OUTLINE), "utf8")
    (d / "script.json").write_text('{"lines": ["too few"]}', "utf8")
    req = next_step(d)
    assert req["step"] == "script" and req["attempt"] == 2 and "3" in req["prompt"]  # the error goes back
    assert (d / "script.bad-1.json").read_text("utf8") == '{"lines": ["too few"]}'
    for _ in (2, 3):
        (d / "script.json").write_text("not json", "utf8")
        req = next_step(d)
    assert "error" in req and (d / "script.bad-3.json").exists()


def test_variants_differ_from_other_projects_recent_plans(tmp_path: Path) -> None:
    run(brief(tmp_path))
    other = tmp_path / "yawn2" / "write"
    other.mkdir(parents=True)
    (other / "brief.json").write_text((tmp_path / "yawn" / "write" / "brief.json").read_text("utf8"), "utf8")
    run(other)
    a = {s["sequence"] for s in json.loads((tmp_path / "yawn" / "plan.json").read_text("utf8"))["shots"]}
    b = {s["sequence"] for s in json.loads((tmp_path / "yawn2" / "plan.json").read_text("utf8"))["shots"]}
    assert a.isdisjoint(b)  # same seed, same choices: the history still changes every variant


def test_existing_plan_is_never_overwritten(tmp_path: Path) -> None:
    d = brief(tmp_path)
    (d.parent / "plan.json").write_text("{}", "utf8")
    done, _ = run(d)
    assert (d.parent / "plan.json").read_text("utf8") == "{}"
    assert Path(done["plan"]).name.startswith("plan-") and Path(done["plan"]).exists()


@pytest.mark.parametrize("missing", ["brief.json"])
def test_no_brief_is_an_error(tmp_path: Path, missing: str) -> None:
    (tmp_path / "w").mkdir()
    assert "error" in next_step(tmp_path / "w")


def test_bad_inputs_give_an_error_line_not_a_traceback(tmp_path: Path) -> None:
    d = brief(tmp_path)
    (d / "brief.json").write_text(json.dumps({"brief": "x", "seconds": -5}), "utf8")
    assert "error" in next_step(d)
    (d / "brief.json").write_text(json.dumps({"brief": "x"}), "utf8")
    (d.parent / "research").mkdir()
    (d.parent / "research" / "index.json").write_text('{"sources": [{"kind": "user"}]}', "utf8")
    assert "research" in next_step(d)["error"]
    (tmp_path / "odd").mkdir()
    (tmp_path / "odd" / "plan.json").write_text('{"shots": null}', "utf8")  # a neighbour's odd plan
    (d.parent / "research" / "index.json").write_text('{"sources": []}', "utf8")
    assert run(d)[0]["done"]


def test_empty_slot_text_is_retried_and_a_finished_run_answers_the_same(tmp_path: Path) -> None:
    d = brief(tmp_path)
    tries = {"n": 0}

    def model(req: dict[str, Any]) -> Any:
        if req["step"] == "slots" and not tries["n"]:
            tries["n"] = 1
            return {k: {"shows": ""} for k in req["schema"]["properties"]}
        return answer(req)

    done, steps = run(d, model)
    assert steps.count("slots") == 2 and (d / "slots.bad-1.json").exists()
    assert next_step(d) == done and not list(d.parent.glob("plan-*.json"))
