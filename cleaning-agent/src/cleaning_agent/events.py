from __future__ import annotations

import json
from datetime import UTC, datetime
from typing import Any
from uuid import uuid4

import aio_pika
from aio_pika import DeliveryMode, Message

EVENT_EXCHANGE = "dcicflix.events"


def build_clean_ready_event(
    *,
    run_id: str,
    dataset_version: str,
    skipped: bool,
) -> dict[str, Any]:
    return {
        "eventId": str(uuid4()),
        "type": "data.clean.ready",
        "version": 1,
        "occurredAt": datetime.now(UTC).isoformat(timespec="milliseconds").replace(
            "+00:00", "Z"
        ),
        "payload": {
            "runId": run_id,
            "datasetVersion": dataset_version,
            "skipped": skipped,
        },
    }


async def publish_clean_ready(
    rabbitmq_url: str,
    *,
    run_id: str,
    dataset_version: str,
    skipped: bool,
) -> dict[str, Any]:
    event = build_clean_ready_event(
        run_id=run_id,
        dataset_version=dataset_version,
        skipped=skipped,
    )
    body = json.dumps(event, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    connection = await aio_pika.connect_robust(rabbitmq_url)
    try:
        channel = await connection.channel(publisher_confirms=True)
        exchange = await channel.get_exchange(EVENT_EXCHANGE, ensure=True)
        await exchange.publish(
            Message(
                body=body,
                content_type="application/json",
                delivery_mode=DeliveryMode.PERSISTENT,
                message_id=event["eventId"],
                type=event["type"],
                timestamp=datetime.now(UTC),
            ),
            routing_key=event["type"],
            mandatory=True,
        )
    finally:
        await connection.close()
    return event
