import pytest


@pytest.fixture(autouse=True)
def _images_available(monkeypatch: pytest.MonkeyPatch) -> None:
    """The fixtures ask for generated images: test as if ComfyUI were installed, whatever this machine has."""
    monkeypatch.setenv("STUDIO_IMAGES", "1")
