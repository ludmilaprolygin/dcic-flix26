from __future__ import annotations

from collections import Counter
from typing import Any

from pymongo.collection import Collection

_AUDIT_BATCH_SIZE = 500


class AuditRecorder:
    def __init__(
        self,
        collection: Collection[dict[str, Any]],
        run_id: str,
    ) -> None:
        self._collection = collection
        self._run_id = run_id
        self._pending: list[dict[str, Any]] = []
        self.metrics: Counter[str] = Counter()

    def record(
        self,
        *,
        rule_id: str,
        entity: str,
        entity_id: str,
        field: str,
        before: Any,
        after: Any,
        reason: str,
        source: str = "rule",
    ) -> None:
        self.metrics[rule_id] += 1
        self._pending.append(
            {
                "runId": self._run_id,
                "ruleId": rule_id,
                "entity": entity,
                "entityId": entity_id,
                "field": field,
                "before": before,
                "after": after,
                "reason": reason,
                "source": source,
            }
        )
        if len(self._pending) >= _AUDIT_BATCH_SIZE:
            self.flush()

    def flush(self) -> None:
        if not self._pending:
            return
        batch = list(self._pending)
        self._collection.insert_many(batch, ordered=True)
        self._pending.clear()
