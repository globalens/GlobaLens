"""Synthetic titles only. No downloads, model calls or publisher requests in these tests."""

from datetime import date, timedelta

import pytest

from apps.jobs.translation.gloss import (
    Assessment,
    OutletPolicy,
    allowed,
    review_key,
    valid_output,
)

TODAY = date(2026, 12, 3)


def test_eligibility_requires_recent_exact_outlet_policy():
    policies = {
        "a.example": OutletPolicy(False, TODAY),
        "b.example": OutletPolicy(True, TODAY),
        "old.example": OutletPolicy(False, TODAY - timedelta(days=8)),
    }
    assert allowed("a.example", policies, TODAY)
    for outlet in ("sub.a.example", "b.example", "missing.example", "old.example"):
        assert not allowed(outlet, policies, TODAY)


@pytest.mark.parametrize(
    ("adequate", "rough"), [(139, None), (140, True), (179, True), (180, False)]
)
def test_quality_is_specific_to_the_reviewed_model(adequate: int, rough: bool | None):
    study = Assessment("model-a", 200, adequate, 40)
    assert study.rough_for("model-a") is rough
    assert study.rough_for("model-b") is None
    assert Assessment("model-a", 200, 198, 0).rough_for("model-a") is None


@pytest.mark.parametrize(
    "candidate",
    [
        "",
        "El parque abre",
        "Open <script>x</script>",
        "Closed\u202epark",
        "https://fake.example/x",
        "a a a a a a a a",
    ],
)
def test_invalid_output_is_withheld(candidate: str):
    assert not valid_output("El parque abre", candidate)


def test_a_changed_model_input_or_output_requires_new_review():
    args = ("es", "model-a", "El parque abre", "The park opens")
    key = review_key(*args)
    for index in range(4):
        changed: list[str] = list(args)
        changed[index] += "!"
        assert review_key(*changed) != key


def test_output_length_uses_source_writing_system_and_preserves_unicode_digits():
    assert valid_output("বইমেলায় ২৩টি বই", "There are 23 books at the book fair")
    assert not valid_output("বইমেলায় ২৩টি বই", "There are 32 books at the book fair")
    assert valid_output("图书馆将延长开放时间", "The public library will extend its opening hours")
    assert not valid_output(
        "图书馆将延长开放时间", "The public library will extend its opening hours " * 5
    )
