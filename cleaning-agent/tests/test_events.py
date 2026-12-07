from cleaning_agent.events import build_clean_ready_event


def test_clean_ready_event_uses_the_shared_envelope() -> None:
    event = build_clean_ready_event(
        run_id="run-1",
        dataset_version="sha256:abc",
        skipped=True,
    )

    assert set(event) == {"eventId", "type", "version", "occurredAt", "payload"}
    assert event["type"] == "data.clean.ready"
    assert event["version"] == 1
    assert event["payload"] == {
        "runId": "run-1",
        "datasetVersion": "sha256:abc",
        "skipped": True,
    }
