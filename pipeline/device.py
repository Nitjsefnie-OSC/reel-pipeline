"""The torch device for this computer, in one place for every Python stage.

cuda: NVIDIA, and AMD on a ROCm build of PyTorch (ROCm answers as cuda). mps: Apple Silicon. xpu: Intel Arc.
cpu: everything else. STUDIO_TORCH_DEVICE overrides the choice (for example to force cpu).
"""

from __future__ import annotations

import gc
import os
import sys
from typing import Any

# Apple Silicon: run an op on the processor when Metal lacks it, instead of failing.
os.environ.setdefault("PYTORCH_ENABLE_MPS_FALLBACK", "1")


def _torch(torch_mod: Any | None) -> Any:
    if torch_mod is not None:
        return torch_mod
    import torch

    return torch


def pick_device(torch_mod: Any | None = None) -> str:
    forced = os.environ.get("STUDIO_TORCH_DEVICE", "").strip().lower()
    if forced in ("cuda", "mps", "xpu", "cpu"):
        return forced
    torch = _torch(torch_mod)
    if torch.cuda.is_available():
        return "cuda"
    mps = getattr(getattr(torch, "backends", None), "mps", None)
    if mps is not None and mps.is_available():
        return "mps"
    xpu = getattr(torch, "xpu", None)
    if xpu is not None and xpu.is_available():
        return "xpu"
    return "cpu"


def empty_cache(torch_mod: Any | None = None) -> None:
    """Give the card's memory back before the next model loads (8 GB cards need it between stages)."""
    gc.collect()
    torch = _torch(torch_mod)
    device = pick_device(torch)
    if device == "cuda":
        torch.cuda.empty_cache()
    elif device == "mps":
        torch.mps.empty_cache()
    elif device == "xpu":
        torch.xpu.empty_cache()


def check() -> None:
    class Flag:
        def __init__(self, on: bool) -> None:
            self.on = on
            self.emptied = 0

        def is_available(self) -> bool:
            return self.on

        def empty_cache(self) -> None:
            self.emptied += 1

    class Torch:
        def __init__(self, cuda: bool = False, mps: bool = False, xpu: bool = False) -> None:
            self.cuda, self.mps, self.xpu = Flag(cuda), Flag(mps), Flag(xpu)
            self.backends = type("B", (), {"mps": self.mps})()

    os.environ.pop("STUDIO_TORCH_DEVICE", None)
    assert pick_device(Torch(cuda=True, mps=True)) == "cuda"
    assert pick_device(Torch(mps=True)) == "mps"
    assert pick_device(Torch(xpu=True)) == "xpu"
    assert pick_device(Torch()) == "cpu"
    t = Torch(mps=True)
    empty_cache(t)
    assert t.mps.emptied == 1 and t.cuda.emptied == 0
    empty_cache(Torch())  # cpu: nothing to empty, no error
    os.environ["STUDIO_TORCH_DEVICE"] = "cpu"
    assert pick_device(Torch(cuda=True)) == "cpu", "the override wins"
    os.environ.pop("STUDIO_TORCH_DEVICE")
    print("device self-check ok")


if __name__ == "__main__":
    if sys.argv[1:] == ["--check"]:
        check()
