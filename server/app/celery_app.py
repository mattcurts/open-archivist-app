import os

from celery import Celery

# No result backend: nothing reads task results, the outcome of an assembly is
# recorded on the collection row in Postgres.
celery_app = Celery(
    "open_archivist",
    broker=os.environ.get("CELERY_BROKER_URL", "redis://localhost:6379/0"),
    include=["app.tasks"],
)

celery_app.conf.update(
    task_serializer="json",
    accept_content=["json"],
    # The soft limit raises inside the task, so the collection is marked failed;
    # the hard limit is the backstop that kills a truly stuck process.
    task_soft_time_limit=60 * 29,
    task_time_limit=60 * 30,
)
