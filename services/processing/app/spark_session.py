import os
from pyspark.sql import SparkSession


def create_spark_session(app_name: str = "GeospatialETL") -> SparkSession:
    executor_memory = os.getenv("SPARK_EXECUTOR_MEMORY", "8g")
    driver_memory = os.getenv("SPARK_DRIVER_MEMORY", "4g")
    max_partition_bytes = os.getenv("SPARK_MAX_PARTITION_BYTES", "134217728")

    return (
        SparkSession.builder \
        .appName(app_name) \
        .master(os.getenv("SPARK_MASTER", "local[*]")) \
        .config("spark.sql.extensions", "org.apache.sedona.sql.SedonaSqlExtensions") \
        .config("spark.serializer", "org.apache.spark.serializer.KryoSerializer") \
        .config("spark.kryo.registrator", "org.apache.sedona.core.SerdeRegistrator") \
        .config("spark.jars.packages",
                "org.apache.sedona:sedona-spark-3.5_2.12:1.5.1,"
                "org.datasyslab:geotools-wrapper:1.5.1-28.2") \
        .config("spark.executor.memory", executor_memory) \
        .config("spark.driver.memory", driver_memory) \
        .config("spark.sql.shuffle.partitions", "12") \
        .config("spark.default.parallelism", "12") \
        .config("spark.sql.files.maxPartitionBytes", max_partition_bytes) \
        .config("spark.sql.adaptive.enabled", "true") \
        .config("spark.sql.adaptive.skewJoin.enabled", "true") \
        .config("spark.sql.adaptive.coalescePartitions.enabled", "true") \
        .config("spark.memory.offHeap.enabled", "true") \
        .config("spark.memory.offHeap.size", "4g") \
        .config("spark.network.timeout", "600s") \
        .config("spark.executor.heartbeatInterval", "60s") \
        .config("spark.sedona.global.index", "true") \
        .config("spark.sedona.join.spatialPartitioning", "true") \
        .config("spark.sedona.join.broadcastThreshold", "100000") \
        .getOrCreate()
    )
