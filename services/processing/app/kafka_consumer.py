import json
import logging
import threading

from confluent_kafka import Consumer, Producer

from app.config import (
    KAFKA_BOOTSTRAP_SERVERS,
    TOPIC_INGESTION_VALIDATED,
    TOPIC_PROCESSING_RESULTS,
)
from app.jobs.spatial_ops import spatial_join, spatial_aggregate, clip_by_geometry
from app.spark_session import create_spark_session

logger = logging.getLogger(__name__)

_consumer_thread: threading.Thread | None = None
_running = False


def _handle_message(msg_value: dict):
    from pyspark.sql import SparkSession

    command = msg_value.get("command")
    if not command:
        logger.warning("Message missing 'command' field: %s", msg_value)
        return

    spark = create_spark_session(f"ETL-Job-{msg_value.get('job_id', 'unknown')}")
    result = {}

    try:
        if command == "spatial_join":
            result = spatial_join(
                spark,
                left_dataset_id=msg_value["left_dataset_id"],
                right_dataset_id=msg_value["right_dataset_id"],
                join_type=msg_value.get("join_type", "intersects"),
                output_table=msg_value.get("output_table"),
            )
        elif command == "spatial_aggregate":
            result = spatial_aggregate(
                spark,
                dataset_id=msg_value["dataset_id"],
                aggregate_type=msg_value.get("aggregate_type", "count"),
                group_by_field=msg_value.get("group_by_field"),
                bbox=msg_value.get("bbox"),
            )
        elif command == "clip":
            result = clip_by_geometry(
                spark,
                dataset_id=msg_value["dataset_id"],
                clip_wkt=msg_value["clip_wkt"],
                output_table=msg_value.get("output_table"),
            )
        else:
            logger.warning("Unknown command: %s", command)
            return

        result["status"] = "completed"
        _publish_result(result)

    except Exception as e:
        logger.error("Job failed: %s", e, exc_info=True)
        result["status"] = "failed"
        result["error"] = str(e)
        _publish_result(result)
    finally:
        spark.stop()


def _publish_result(result: dict):
    producer = Producer({
        "bootstrap.servers": KAFKA_BOOTSTRAP_SERVERS,
        "client.id": "processing-service",
    })
    producer.produce(
        TOPIC_PROCESSING_RESULTS,
        key=result.get("job_id", "unknown").encode(),
        value=json.dumps(result, ensure_ascii=False).encode(),
    )
    producer.flush()


def _consumer_loop():
    global _running

    consumer = Consumer({
        "bootstrap.servers": KAFKA_BOOTSTRAP_SERVERS,
        "group.id": "processing-service-group",
        "auto.offset.reset": "earliest",
    })
    consumer.subscribe([TOPIC_INGESTION_VALIDATED, "processing.commands"])

    while _running:
        msg = consumer.poll(1.0)
        if msg is None:
            continue
        if msg.error():
            logger.error("Kafka consumer error: %s", msg.error())
            continue

        try:
            value = json.loads(msg.value().decode("utf-8"))
            logger.info("Received command: %s", value.get("command"))
            _handle_message(value)
        except Exception as e:
            logger.error("Error processing message: %s", e, exc_info=True)

    consumer.close()


def start_consumer():
    global _consumer_thread, _running
    _running = True
    _consumer_thread = threading.Thread(target=_consumer_loop, daemon=True)
    _consumer_thread.start()
    logger.info("Processing consumer started")


def stop_consumer():
    global _running
    _running = False
    if _consumer_thread:
        _consumer_thread.join(timeout=10)
    logger.info("Processing consumer stopped")
