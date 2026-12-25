from datetime import UTC, datetime

from scripts.source_health import row_to_source, stale_sources

NOW = datetime(2026, 11, 14, 12, 0, tzinfo=UTC)


def test_flags_old_and_failing_sources_only() -> None:
    sources = [
        {"id": "fresh", "healthy": True, "last_success_at": "2026-11-14T10:30:00.123456Z"},
        {"id": "overnight_ok", "healthy": True, "last_success_at": "2026-11-14T05:00:00Z"},
        {"id": "old", "healthy": True, "last_success_at": "2026-11-14T01:59:00Z"},
        {
            "id": "failing",
            "healthy": False,
            "last_success_at": "2026-11-14T11:00:00Z",
            "last_error": "HTTP 503",
        },
        {"id": "new", "healthy": True, "last_success_at": None},
    ]
    bad = stale_sources(sources, NOW)
    assert [b.split("\t")[0] for b in bad] == ["old", "failing"]
    assert "HTTP 503" in bad[1]


def test_row_to_source_maps_failures_and_timestamps() -> None:
    ok_row = {
        "id": "cs_cmu",
        "last_success_at": datetime(2026, 12, 25, 10, 0, tzinfo=UTC),
        "consecutive_failures": 2,
        "last_error": "temporary timeout",
    }
    assert row_to_source(ok_row) == {
        "id": "cs_cmu",
        "last_success_at": "2026-12-25T10:00:00+00:00",
        "healthy": True,
        "last_error": "temporary timeout",
    }

    broken_row = {
        "id": "eng_cmu",
        "last_success_at": None,
        "consecutive_failures": 3,
        "last_error": "HTTP 500",
    }
    assert row_to_source(broken_row) == {
        "id": "eng_cmu",
        "last_success_at": None,
        "healthy": False,
        "last_error": "HTTP 500",
    }

    clean_row = {
        "id": "sci_cmu",
        "last_success_at": datetime(2026, 12, 25, 11, 0, tzinfo=UTC),
        "consecutive_failures": 0,
        "last_error": "stale old error",
    }
    assert row_to_source(clean_row)["healthy"] is True
    assert row_to_source(clean_row)["last_error"] is None
