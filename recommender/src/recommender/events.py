from __future__ import annotations

import asyncio
import json
import logging
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime
from typing import Any, Literal
from uuid import uuid4

import aio_pika
from aio_pika import DeliveryMode, ExchangeType, Message
from aio_pika.abc import AbstractIncomingMessage

logger = logging.getLogger(__name__)

EVENT_EXCHANGE = "dcicflix.events"
CLEAN_READY_QUEUE = "q.recommender.clean-ready"
CLEAN_READY_ROUTING_KEY = "data.clean.ready"
RECOMMENDER_READY_ROUTING_KEY = "recommender.ready"


def build_recommender_ready_event(
    *,
    dataset_version: str,
    source: Literal["trained", "artifacts"],
) -> dict[str, Any]:
    return {
        "eventId": str(uuid4()),
        "type": RECOMMENDER_READY_ROUTING_KEY,
        "version": 1,
        "occurredAt": datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
        "payload": {
            "datasetVersion": dataset_version,
            "source": source,
        },
    }


async def publish_recommender_ready(
    rabbitmq_url: str,
    *,
    dataset_version: str,
    source: Literal["trained", "artifacts"],
) -> dict[str, Any]:
    event = build_recommender_ready_event(dataset_version=dataset_version, source=source)
    body = json.dumps(event, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    connection = await aio_pika.connect_robust(rabbitmq_url)
    try:
        channel = await connection.channel(publisher_confirms=True)
        exchange = await channel.declare_exchange(
            EVENT_EXCHANGE, ExchangeType.TOPIC, durable=True
        )
        await exchange.publish(
            Message(
                body=body,
                content_type="application/json",
                delivery_mode=DeliveryMode.PERSISTENT,
                message_id=event["eventId"],
                type=event["type"],
                timestamp=datetime.now(UTC),
            ),
            routing_key=RECOMMENDER_READY_ROUTING_KEY,
            mandatory=False,
        )
    finally:
        await connection.close()
    logger.info(
        "Published %s (datasetVersion=%s, source=%s)",
        event["type"],
        dataset_version,
        source,
    )
    return event


async def handle_clean_ready_message(
    message: AbstractIncomingMessage,
    on_clean_ready: Callable[[str], Awaitable[None]],
) -> None:
    try:
        payload = json.loads(message.body.decode("utf-8"))
        if not isinstance(payload, dict):
            raise ValueError("Event body must be a JSON object")
        inner = payload.get("payload") if isinstance(payload.get("payload"), dict) else {}
        dataset_version = str(inner.get("datasetVersion") or "unknown")
    except Exception as exc:
        logger.warning("Rejecting malformed data.clean.ready message: %s", exc)
        await message.nack(requeue=False)
        return

    try:
        await on_clean_ready(dataset_version)
    except Exception:
        logger.exception("Failed handling data.clean.ready; requeueing")
        await message.nack(requeue=True)
        return

    await message.ack()


async def consume_clean_ready_loop(
    rabbitmq_url: str,
    *,
    on_clean_ready: Callable[[str], Awaitable[None]],
    stop_event: asyncio.Event,
) -> None:
    delay_seconds = 1.0
    max_delay = 15.0

    while not stop_event.is_set():
        connection = None
        try:
            connection = await aio_pika.connect(rabbitmq_url)
            channel = await connection.channel()
            await channel.set_qos(prefetch_count=1)
            exchange = await channel.declare_exchange(
                EVENT_EXCHANGE, ExchangeType.TOPIC, durable=True
            )
            queue = await channel.declare_queue(
                CLEAN_READY_QUEUE,
                durable=True,
                arguments={"x-queue-type": "quorum"},
            )
            await queue.bind(exchange, routing_key=CLEAN_READY_ROUTING_KEY)

            delay_seconds = 1.0
            logger.info("Listening for %s on queue %s", CLEAN_READY_ROUTING_KEY, CLEAN_READY_QUEUE)

            async with queue.iterator() as queue_iter:
                async for message in queue_iter:
                    if stop_event.is_set():
                        await message.nack(requeue=True)
                        break
                    await handle_clean_ready_message(message, on_clean_ready)
                    if stop_event.is_set():
                        break
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            if stop_event.is_set():
                break
            logger.warning(
                "RabbitMQ consumer disconnected (%s); retrying in %.1fs",
                exc,
                delay_seconds,
            )
            try:
                await asyncio.wait_for(stop_event.wait(), timeout=delay_seconds)
            except TimeoutError:
                pass
            delay_seconds = min(max_delay, delay_seconds * 2)
        finally:
            if connection is not None and not connection.is_closed:
                await connection.close()
