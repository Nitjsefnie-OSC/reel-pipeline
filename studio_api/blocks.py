"""The block registry: every block id a plan layer may name.

For now: the studio's catalog scenes as `legacy.<scene>` blocks (plus `legacy.new`, a scene still to be
built), so an imported storyboard is a valid plan. New blocks join this registry as they are built.
"""

from __future__ import annotations

import json
from pathlib import Path

CATALOG = Path(__file__).parents[1] / "scripts" / "studio" / "scene-catalog.json"


_SCENES = json.loads(CATALOG.read_text("utf8"))["scenes"]
BLOCKS: frozenset[str] = frozenset({f"legacy.{s['id']}" for s in _SCENES} | {"legacy.new"})
SCENE_MIN_SEC = 3.0  # as scripts/studio/copy.mjs: a scene's shortest render when the catalog gives none
MIN_SEC: dict[str, float] = {s["id"]: s["minSec"] for s in _SCENES if "minSec" in s}
SCENES: dict[str, dict[str, object]] = {
    s["id"]: s for s in _SCENES
}  # what each legacy block shows (writer prompts)
