import logging
import signal
import sys

from app.kafka_consumer import start_consumer, stop_consumer

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger(__name__)


def _signal_handler(sig, frame):
    logger.info("Shutting down processing service...")
    stop_consumer()
    sys.exit(0)


def main():
    signal.signal(signal.SIGINT, _signal_handler)
    signal.signal(signal.SIGTERM, _signal_handler)

    logger.info("Starting Geospatial ETL Processing Service")
    start_consumer()

    import threading
    try:
        threading.Event().wait()
    except KeyboardInterrupt:
        stop_consumer()


if __name__ == "__main__":
    main()
