"""Concurrent latency benchmark for recommender HTTP endpoints (< 100 ms target)."""

from __future__ import annotations

import argparse
import asyncio
import math
import os
import random
import statistics
import time
from urllib.parse import urlparse


def _percentile(sorted_values: list[float], pct: float) -> float:
    if not sorted_values:
        return 0.0
    idx = min(len(sorted_values) - 1, max(0, math.ceil((pct / 100.0) * len(sorted_values)) - 1))
    return sorted_values[idx]


async def _read_http_response(reader: asyncio.StreamReader) -> int:
    status_line = await reader.readline()
    if not status_line:
        raise EOFError("Connection closed")
    parts = status_line.split(b" ", 2)
    status_code = int(parts[1])
    content_length = 0
    while True:
        line = await reader.readline()
        if line in (b"\r\n", b"\n", b""):
            break
        lower = line.lower()
        if lower.startswith(b"content-length:"):
            content_length = int(lower.split(b":", 1)[1].strip())
    if content_length > 0:
        await reader.readexactly(content_length)
    return status_code


async def run_benchmark(
    *,
    base_url: str,
    total_requests: int,
    concurrency: int,
    user_ids: list[str],
    movie_ids: list[str],
) -> tuple[dict[str, float], int]:
    parsed = urlparse(base_url)
    host = parsed.hostname or "127.0.0.1"
    port = parsed.port or (443 if parsed.scheme == "https" else 80)

    latencies_ms: list[float] = []
    errors = 0
    counter = 0

    async def worker() -> None:
        nonlocal counter, errors
        reader, writer = await asyncio.open_connection(host, port)
        try:
            while True:
                idx = counter
                if idx >= total_requests:
                    break
                counter += 1
                if idx % 2 == 0:
                    path = f"/recommendations/{random.choice(user_ids)}?limit=10"
                else:
                    path = f"/similar/{random.choice(movie_ids)}?limit=10"
                req = (
                    f"GET {path} HTTP/1.1\r\n"
                    f"Host: {host}:{port}\r\n"
                    "Connection: keep-alive\r\n\r\n"
                ).encode("ascii")
                t0 = time.perf_counter()
                try:
                    writer.write(req)
                    await writer.drain()
                    status = await _read_http_response(reader)
                    elapsed_ms = (time.perf_counter() - t0) * 1000.0
                    if status != 200:
                        errors += 1
                    else:
                        latencies_ms.append(elapsed_ms)
                except Exception:
                    errors += 1
                    break
        finally:
            writer.close()
            await writer.wait_closed()

    await asyncio.gather(*(worker() for _ in range(concurrency)))

    latencies_ms.sort()
    summary = {
        "count": float(len(latencies_ms)),
        "avg_ms": statistics.fmean(latencies_ms) if latencies_ms else 0.0,
        "p50_ms": _percentile(latencies_ms, 50),
        "p95_ms": _percentile(latencies_ms, 95),
        "p99_ms": _percentile(latencies_ms, 99),
        "max_ms": latencies_ms[-1] if latencies_ms else 0.0,
    }
    return summary, errors


def main() -> None:
    parser = argparse.ArgumentParser(description="Benchmark DCIC-Flix26 recommender latency")
    parser.add_argument("--base-url", default=os.getenv("RECOMMENDER_URL", "http://127.0.0.1:8000"))
    parser.add_argument("--requests", type=int, default=600)
    parser.add_argument("--concurrency", type=int, default=50)
    parser.add_argument(
        "--movie-ids",
        nargs="+",
        default=[
            "573a1399f29313caabceeb20",
            "573a13a4f29313caabd10527",
            "573a13cff29313caabd88e6c",
        ],
    )
    args = parser.parse_args()

    user_ids = [f"usr_{i:04d}" for i in range(1, 2001)]
    summary, errors = asyncio.run(
        run_benchmark(
            base_url=args.base_url,
            total_requests=args.requests,
            concurrency=args.concurrency,
            user_ids=user_ids,
            movie_ids=args.movie_ids,
        )
    )
    print(
        f"requests={int(summary['count'])} errors={errors} "
        f"avg={summary['avg_ms']:.2f}ms p50={summary['p50_ms']:.2f}ms "
        f"p95={summary['p95_ms']:.2f}ms p99={summary['p99_ms']:.2f}ms "
        f"max={summary['max_ms']:.2f}ms"
    )
    if errors > 0 or summary["p95_ms"] >= 100.0 or summary["avg_ms"] >= 100.0:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
