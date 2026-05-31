import json
import uuid
import logging
from typing import Any

from pyspark.sql import SparkSession, DataFrame
from pyspark.sql import functions as F
from pyspark.sql.types import StringType, BinaryType
from pyspark.storagelevel import StorageLevel

from app.config import DATABASE_URL, TOPIC_PROCESSING_RESULTS

logger = logging.getLogger(__name__)


def load_dataset_from_postgis(spark: SparkSession, dataset_id: str, geom_column: str = "geom") -> DataFrame:
    jdbc_url = DATABASE_URL.replace("postgresql://", "jdbc:postgresql://").replace(
        "postgresql+asyncpg://", "jdbc:postgresql://"
    )
    user_pass = jdbc_url.split("//")[1].split("@")[0]
    user, password = user_pass.split(":")
    host_db = jdbc_url.split("@")[1]
    jdbc_url_full = f"jdbc:postgresql://{host_db}"

    df = (
        spark.read.format("jdbc")
        .option("url", jdbc_url_full)
        .option("dbtable", f"(SELECT id, dataset_id, properties, ST_AsWKB(geom_wgs84) as wkb_geom FROM etl.features WHERE dataset_id = '{dataset_id}') AS subq")
        .option("user", user)
        .option("password", password)
        .option("fetchsize", "50000")
        .option("partitionColumn", "id")
        .option("lowerBound", 0)
        .option("upperBound", 1000000)
        .option("numPartitions", 12)
        .load()
    )
    return df


def _parse_geometries(sedona: SparkSession, df: DataFrame, geom_out_col: str = "geom") -> DataFrame:
    return df.withColumn(geom_out_col, F.expr("ST_GeomFromWKB(wkb_geom)")) \
             .withColumn("bbox", F.expr("ST_Envelope(geom)")) \
             .drop("wkb_geom")


def _spatial_partition(df: DataFrame, num_partitions: int = 12,
                      partition_type: str = "KDBTREE") -> DataFrame:
    df.createOrReplaceTempView("spatial_df")
    return df.sparkSession.sql(f"""
        SELECT /*+ COALESCE({num_partitions}) */
               id, properties, geom
        FROM (
            SELECT id, properties, geom,
                   ST_SpatialPartition(geom, '{partition_type}', {num_partitions}) as partition_id
            FROM spatial_df
        ) t
        CLUSTER BY partition_id
    """)


def _build_spatial_index(df: DataFrame, index_type: str = "RTREE") -> DataFrame:
    df.createOrReplaceTempView("indexed_df")
    return df.sparkSession.sql(f"""
        SELECT id, properties, geom,
               ST_BuildIndex(collect_list(geom), '{index_type}') over (partition by 1) as spatial_index
        FROM indexed_df
    """)


def _broadcast_join(sedona: SparkSession,
                     small_df: DataFrame,
                     large_df: DataFrame,
                     join_predicate: str,
                     join_type: str = "inner") -> DataFrame:
    from sedona.spark import SedonaContext

    small_df.persist(StorageLevel.MEMORY_ONLY_SER())
    small_count = small_df.count()

    if small_count < 100000:
        logger.info("Using broadcast join (small table: %d records)", small_count)
        small_broadcast = F.broadcast(small_df)
        return large_df.crossJoin(small_broadcast).where(join_predicate)

    return None


def spatial_join(
    spark: SparkSession,
    left_dataset_id: str,
    right_dataset_id: str,
    join_type: str = "within",
    output_table: str | None = None,
    num_partitions: int = 12,
    partition_strategy: str = "KDBTREE",
) -> dict[str, Any]:
    from sedona.spark import SedonaContext

    job_id = str(uuid.uuid4())
    logger.info("Starting spatial join job %s: %s JOIN %s, type=%s",
                job_id, left_dataset_id, right_dataset_id, join_type)

    sedona = SedonaContext.create(spark)

    join_predicate_map = {
        "within": "ST_Within(l_geom, r_geom)",
        "intersects": "ST_Intersects(l_geom, r_geom)",
        "contains": "ST_Contains(l_geom, r_geom)",
        "touches": "ST_Touches(l_geom, r_geom)",
        "within_distance": "ST_Distance(l_geom, r_geom) < 1000",
    }
    join_predicate = join_predicate_map.get(join_type, "ST_Intersects(l_geom, r_geom)")

    left_raw = load_dataset_from_postgis(sedona, left_dataset_id)
    right_raw = load_dataset_from_postgis(sedona, right_dataset_id)

    left_df = _parse_geometries(sedona, left_raw, "l_geom")
    right_df = _parse_geometries(sedona, right_raw, "r_geom")

    left_df.createOrReplaceTempView("left_features")
    right_df.createOrReplaceTempView("right_features")

    left_count = left_df.count()
    right_count = right_df.count()
    logger.info("Loaded geometries: left=%d, right=%d", left_count, right_count)

    if left_count == 0 or right_count == 0:
        result = {
            "job_id": job_id,
            "job_type": "spatial_join",
            "left_dataset_id": left_dataset_id,
            "right_dataset_id": right_dataset_id,
            "join_type": join_type,
            "result_count": 0,
            "error": "One or both datasets are empty",
        }
        return result

    if join_type in ("within", "contains"):
        if left_count > right_count and join_type == "within":
            logger.info("Optimizing ST_Within: swapping left/right for partitioning")
            left_df, right_df = right_df, left_df
            left_dataset_id, right_dataset_id = right_dataset_id, left_dataset_id
            join_predicate = join_predicate_map["contains"]
        elif left_count < right_count and join_type == "contains":
            logger.info("Optimizing ST_Contains: swapping left/right for partitioning")
            left_df, right_df = right_df, left_df
            left_dataset_id, right_dataset_id = right_dataset_id, left_dataset_id
            join_predicate = join_predicate_map["within"]

    if min(left_count, right_count) < 100000:
        logger.info("Using small-table broadcast strategy")
        small_df = left_df if left_count <= right_count else right_df
        large_df = right_df if left_count <= right_count else left_df

        small_df = small_df.withColumnRenamed("id", "small_id") \
                         .withColumnRenamed("properties", "small_props")
        large_df = large_df.withColumnRenamed("id", "large_id") \
                         .withColumnRenamed("properties", "large_props")

        broadcast_result = _broadcast_join(sedona, small_df, large_df, join_predicate)

        if broadcast_result is not None:
            result_df = broadcast_result.select(
                F.col("large_id").alias("left_id"),
                F.col("small_id").alias("right_id"),
                F.col("large_props").alias("left_props"),
                F.col("small_props").alias("right_props"),
                F.col("l_geom"),
                F.col("r_geom"),
            )
            return _finish_spatial_join(result_df, job_id, left_dataset_id, right_dataset_id,
                                         join_type, output_table)

    logger.info("Using Sedona spatial partition strategy: %s, partitions=%d",
                partition_strategy, num_partitions)

    sedona.sql("""
        CREATE OR REPLACE TEMPORARY VIEW left_spatial AS
        SELECT id as l_id, properties as l_props, l_geom as geom
        FROM left_features
    """)

    sedona.sql("""
        CREATE OR REPLACE TEMPORARY VIEW right_spatial AS
        SELECT id as r_id, properties as r_props, r_geom as geom
        FROM right_features
    """)

    sedona.sql(f"""
        CREATE OR REPLACE TEMPORARY VIEW left_partitioned AS
        SELECT l_id, l_props, geom,
               ST_SpatialPartition(geom, '{partition_strategy}', {num_partitions}) as sp_partition
        FROM left_spatial
    """)

    sedona.sql(f"""
        CREATE OR REPLACE TEMPORARY VIEW right_partitioned AS
        SELECT r_id, r_props, geom,
               ST_SpatialPartition(geom, '{partition_strategy}', {num_partitions}) as sp_partition
        FROM right_spatial
    """)

    sedona.sql(f"""
        CACHE TABLE left_partitioned
    """)
    sedona.sql(f"""
        CACHE TABLE right_partitioned
    """)

    result_df = sedona.sql(f"""
        SELECT /*+ REPARTITION(sp_partition) */
               l.l_id as left_id,
               r.r_id as right_id,
               l.l_props as left_props,
               r.r_props as right_props,
               l.geom as left_geom,
               r.geom as right_geom
        FROM left_partitioned l
        INNER JOIN right_partitioned r
          ON l.sp_partition = r.sp_partition
         AND {join_predicate.replace('l_geom', 'l.geom').replace('r_geom', 'r.geom')}
    """)

    return _finish_spatial_join(result_df, job_id, left_dataset_id, right_dataset_id,
                                 join_type, output_table)


def _finish_spatial_join(result_df: DataFrame, job_id: str,
                         left_dataset_id: str, right_dataset_id: str,
                         join_type: str, output_table: str | None) -> dict[str, Any]:
    result_df.persist()
    count = result_df.count()
    logger.info("Spatial join complete: %d matches found", count)

    if output_table and count > 0:
        jdbc_url = DATABASE_URL.replace("postgresql://", "jdbc:postgresql://")
        result_df.select(
            F.col("left_id"),
            F.col("right_id"),
            F.col("left_props").alias("left_properties"),
            F.col("right_props").alias("right_properties"),
            F.expr("ST_AsWKT(left_geom)").alias("left_geom_wkt"),
            F.expr("ST_AsWKT(right_geom)").alias("right_geom_wkt"),
        ).write.format("jdbc") \
            .option("url", jdbc_url) \
            .option("dbtable", f"etl.{output_table}") \
            .option("mode", "overwrite") \
            .option("batchsize", "10000") \
            .save()
        logger.info("Results saved to etl.%s", output_table)

    result_df.unpersist()

    return {
        "job_id": job_id,
        "job_type": "spatial_join",
        "left_dataset_id": left_dataset_id,
        "right_dataset_id": right_dataset_id,
        "join_type": join_type,
        "result_count": count,
        "output_table": output_table,
    }


def spatial_aggregate(
    spark: SparkSession,
    dataset_id: str,
    aggregate_type: str = "count",
    group_by_field: str | None = None,
    bbox: list[float] | None = None,
) -> dict[str, Any]:
    from sedona.spark import SedonaContext

    sedona = SedonaContext.create(spark)
    job_id = str(uuid.uuid4())

    df_raw = load_dataset_from_postgis(sedona, dataset_id)
    df = _parse_geometries(sedona, df_raw)
    df.repartition(12)
    df.createOrReplaceTempView("features")

    if aggregate_type == "count":
        if group_by_field:
            result = sedona.sql(f"""
                SELECT properties['{group_by_field}'] as group_val, COUNT(*) as count
                FROM features
                GROUP BY properties['{group_by_field}']
                ORDER BY count DESC
            """)
        else:
            result = sedona.sql("SELECT COUNT(*) as total_count FROM features")

    elif aggregate_type == "bbox":
        if bbox and len(bbox) == 4:
            result = sedona.sql(f"""
                SELECT COUNT(*) as count_in_bbox
                FROM features
                WHERE ST_Within(geom, ST_MakeEnvelope({bbox[0]}, {bbox[1]}, {bbox[2]}, {bbox[3]}, 4326))
            """)
        else:
            result = sedona.sql("SELECT ST_Envelope_Aggr(geom) as bbox FROM features")

    elif aggregate_type == "convex_hull":
        result = sedona.sql("SELECT ST_ConvexHull(ST_Union_Aggr(geom)) as convex_hull FROM features")

    elif aggregate_type == "buffer_aggregate":
        buffer_distance = 0.01
        result = sedona.sql(f"""
            SELECT ST_Union_Aggr(ST_Buffer(geom, {buffer_distance})) as buffered_geom
            FROM features
        """)
    else:
        return {"job_id": job_id, "error": f"Unknown aggregate type: {aggregate_type}"}

    rows = result.collect()
    result_data = [row.asDict() for row in rows]

    return {
        "job_id": job_id,
        "job_type": "spatial_aggregate",
        "dataset_id": dataset_id,
        "aggregate_type": aggregate_type,
        "group_by_field": group_by_field,
        "result": result_data,
    }


def clip_by_geometry(
    spark: SparkSession,
    dataset_id: str,
    clip_wkt: str,
    output_table: str | None = None,
) -> dict[str, Any]:
    from sedona.spark import SedonaContext

    sedona = SedonaContext.create(spark)
    job_id = str(uuid.uuid4())

    df_raw = load_dataset_from_postgis(sedona, dataset_id)
    df = _parse_geometries(sedona, df_raw)
    df.repartition(8)

    df.createOrReplaceTempView("features")

    result_df = sedona.sql(f"""
        SELECT id, properties,
               ST_Intersection(geom, ST_GeomFromWKT('{clip_wkt}')) as clipped_geom
        FROM features
        WHERE ST_Intersects(geom, ST_GeomFromWKT('{clip_wkt}'))
    """)

    count = result_df.count()

    return {
        "job_id": job_id,
        "job_type": "clip",
        "dataset_id": dataset_id,
        "result_count": count,
        "output_table": output_table,
    }
